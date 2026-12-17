import { INTERVALO_MIN_S, type Periodo } from '../agenda/intervalo.js';

/**
 * Regras da logística por proximidade (Gabriel, 16/12/2026). Funções PURAS (sem banco nem rede), para testar todas as regras:
 * - só juntam instalação com instalação (serviço terceirizado conta como instalação) ou visita/medição com instalação;
 * - visita + visita e reunião ficam de fora; visita SEMPRE antes da instalação no mesmo dia (sem exceção);
 * - intervalo de 2h30 livres do FIM de um ao INÍCIO do próximo (exceção: dois blocos de período sem hora digitada, ex. Manhã + Tarde);
 * - compromisso só com período vale como bloco inteiro (Manhã 8h-12h, Tarde 13h-18h, Dia todo 8h-18h);
 * - só sugere se a economia na ROTA INTEIRA dos dias envolvidos (base -> compromissos do dia -> base, antes e depois) chegar ao mínimo.
 * O tempo de deslocamento é estimativa (sem trânsito) e NUNCA entra no intervalo de 2h30: o intervalo continua sendo a regra.
 */
export type Tipo = 'MEDICAO' | 'INSTALACAO' | 'REUNIAO' | 'TERCEIRIZADO';
export type Cat = 'VISITA' | 'INSTALACAO' | 'REUNIAO';
export type Ponto = { lat: number; lon: number };
export const CAT_DO_TIPO: Record<Tipo, Cat> = { MEDICAO: 'VISITA', INSTALACAO: 'INSTALACAO', TERCEIRIZADO: 'INSTALACAO', REUNIAO: 'REUNIAO' };
export const NOME_TIPO: Record<Tipo, string> = { MEDICAO: 'Visita/medição', INSTALACAO: 'Instalação', TERCEIRIZADO: 'Serviço terceirizado', REUNIAO: 'Reunião' };
export const INTERVALO_MIN = INTERVALO_MIN_S / 60; // 150 min
/** Janela em que a sugestão procura horário (minutos desde 00:00): 07:00 a 19:00. */
export const JANELA = { de: 7 * 60, ate: 19 * 60 };
export const PASSO = 30;
export const HORARIO_PERIODO: Record<Periodo, { ini: number; fim: number }> = {
  MANHA: { ini: 8 * 60, fim: 12 * 60 }, TARDE: { ini: 13 * 60, fim: 18 * 60 }, DIA_TODO: { ini: 8 * 60, fim: 18 * 60 },
};

export type Item = {
  chave: string; tipo: Tipo; id: string; cat: Cat; responsavelId: string;
  /** Dia (AAAA-MM-DD, fuso de Curitiba) e horário em minutos desde 00:00. */
  dia: string; ini: number; fim: number;
  /** Só período (sem hora digitada): conta como bloco inteiro. */
  bloco: boolean; periodo: Periodo | null;
  ponto: Ponto | null; aproximado: boolean;
  rotulo: string; endereco: string;
  /** Muda quando data, horário ou endereço do compromisso mudam (para a recusa valer só enquanto nada muda). */
  assinatura: string;
};

export const podeAgrupar = (a: Pick<Item, 'cat'>, b: Pick<Item, 'cat'>) =>
  a.cat !== 'REUNIAO' && b.cat !== 'REUNIAO' && !(a.cat === 'VISITA' && b.cat === 'VISITA');

export type Problema = { cod: 'SOBREPOSTO' | 'INTERVALO' | 'VISITA_DEPOIS'; com: string; texto: string };
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Problemas de colocar `mov` entre os outros compromissos do mesmo responsável e do mesmo dia (os de outro dia são ignorados). */
export function problemas(mov: Item, outros: Item[]): Problema[] {
  const lista: Problema[] = [];
  for (const o of outros) {
    if (o.chave === mov.chave || o.dia !== mov.dia) continue;
    const nome = `${NOME_TIPO[o.tipo]} de ${o.rotulo} (${hhmm(o.ini)}-${hhmm(o.fim)})`;
    const sobrepoe = mov.ini < o.fim && o.ini < mov.fim;
    if (sobrepoe) { lista.push({ cod: 'SOBREPOSTO', com: o.chave, texto: `Fica no mesmo horário de ${nome}.` }); continue; }
    if (!(mov.bloco && o.bloco)) {
      const folga = mov.ini >= o.fim ? mov.ini - o.fim : o.ini - mov.fim;
      if (folga < INTERVALO_MIN) lista.push({ cod: 'INTERVALO', com: o.chave, texto: `Menos de 2h30 de intervalo para ${nome}.` });
    }
    if (mov.cat === 'VISITA' && o.cat === 'INSTALACAO' && mov.fim > o.ini) lista.push({ cod: 'VISITA_DEPOIS', com: o.chave, texto: `A visita ficaria depois de ${nome}: a visita vem sempre antes da instalação.` });
    if (mov.cat === 'INSTALACAO' && o.cat === 'VISITA' && o.fim > mov.ini) lista.push({ cod: 'VISITA_DEPOIS', com: o.chave, texto: `A instalação ficaria antes de ${nome}: a visita vem sempre antes da instalação.` });
  }
  return lista;
}

/** Melhor horário para `mov` no dia dos `outros` (o mais perto do horário atual), ou null se não cabe. Bloco de período mantém o período. */
export function proporHorario(mov: Item, dia: string, outros: Item[], agoraMin: number | null = null): { ini: number; fim: number } | null {
  const dur = mov.fim - mov.ini;
  const tenta = (ini: number) => {
    if (agoraMin !== null && ini < agoraMin + 60) return null;
    const m = { ...mov, dia, ini, fim: ini + dur };
    return problemas(m, outros).length ? null : { ini, fim: ini + dur };
  };
  if (mov.bloco) return tenta(mov.ini);
  const candidatos: number[] = [];
  for (let i = JANELA.de; i + dur <= JANELA.ate; i += PASSO) candidatos.push(i);
  candidatos.sort((x, y) => Math.abs(x - mov.ini) - Math.abs(y - mov.ini) || x - y);
  for (const c of candidatos) { const r = tenta(c); if (r) return r; }
  return null;
}

export function haversineKm(a: Ponto, b: Ponto): number {
  const R = 6371, rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export type Trecho = { km: number; min: number };
/** Distância e tempo por rua entre dois pontos; undefined = ainda não se sabe (não está em cache). */
export type Dist = (a: Ponto, b: Ponto) => Trecho | undefined;
export const chavePonto = (p: Ponto) => `${Math.round(p.lat * 1e5)},${Math.round(p.lon * 1e5)}`;

/** Rota do dia na ordem do relógio: base -> compromissos -> base. null se algum trecho ainda é desconhecido. */
export function custoRota(base: Ponto, itens: Item[], dist: Dist): Trecho | null {
  const pts = [...itens].filter((i) => i.ponto).sort((a, b) => a.ini - b.ini).map((i) => i.ponto!);
  if (!pts.length) return { km: 0, min: 0 };
  const seq = [base, ...pts, base];
  let km = 0, min = 0, falta = false;
  for (let i = 0; i + 1 < seq.length; i++) {
    const t = dist(seq[i]!, seq[i + 1]!);
    if (!t) { falta = true; continue; }
    km += t.km; min += t.min;
  }
  return falta ? null : { km, min };
}

export type Config = { raioKm: number; economiaMinKm: number; economiaMinMin: number };
export type Proposta = {
  mover: Item; para: Item;
  /** Novo dia e horário do compromisso movido. */
  dia: string; ini: number; fim: number;
  antes: Trecho; depois: Trecho; economia: Trecho;
  /** Distância por rua entre os dois compromissos. */
  entreKm: number;
  aproximada: boolean;
};
export type Avaliacao = {
  proposta?: Proposta;
  motivo?: 'SEM_HORARIO' | 'POUCA_ECONOMIA' | 'DISTANCIA_DESCONHECIDA' | 'FORA_DO_RAIO' | 'PASSADO' | 'NAO_AGRUPA';
  faltam?: [Ponto, Ponto][];
};

export type Contexto = {
  base: Ponto; cfg: Config; dist: Dist; hoje: string; agoraMin: number;
  /** Compromissos de um dia do mesmo responsável. */
  doDia: (dia: string) => Item[];
};

/** Avalia mover `mover` para o dia de `para` (mesmo responsável, dias diferentes). */
export function avaliarMover(mover: Item, para: Item, c: Contexto): Avaliacao {
  if (!mover.ponto || !para.ponto || !podeAgrupar(mover, para) || mover.dia === para.dia || mover.responsavelId !== para.responsavelId) return { motivo: 'NAO_AGRUPA' };
  if (para.dia < c.hoje) return { motivo: 'PASSADO' };
  const destino = c.doDia(para.dia).filter((i) => i.chave !== mover.chave);
  const h = proporHorario(mover, para.dia, destino, para.dia === c.hoje ? c.agoraMin : null);
  if (!h) return { motivo: 'SEM_HORARIO' };
  const faltam: [Ponto, Ponto][] = [];
  const dist: Dist = (a, b) => { const t = c.dist(a, b); if (!t) faltam.push([a, b]); return t; };
  const entre = dist(mover.ponto, para.ponto);
  if (entre && entre.km > c.cfg.raioKm) return { motivo: 'FORA_DO_RAIO' };
  const movido: Item = { ...mover, dia: para.dia, ini: h.ini, fim: h.fim };
  const origem = c.doDia(mover.dia);
  const antes1 = custoRota(c.base, origem, dist), antes2 = custoRota(c.base, destino, dist);
  const dep1 = custoRota(c.base, origem.filter((i) => i.chave !== mover.chave), dist), dep2 = custoRota(c.base, [...destino, movido], dist);
  if (faltam.length || !entre || !antes1 || !antes2 || !dep1 || !dep2) return { motivo: 'DISTANCIA_DESCONHECIDA', faltam };
  const antes = { km: antes1.km + antes2.km, min: antes1.min + antes2.min }, depois = { km: dep1.km + dep2.km, min: dep1.min + dep2.min };
  const economia = { km: antes.km - depois.km, min: antes.min - depois.min };
  if (economia.km < c.cfg.economiaMinKm && economia.min < c.cfg.economiaMinMin) return { motivo: 'POUCA_ECONOMIA' };
  return { proposta: { mover, para, dia: para.dia, ini: h.ini, fim: h.fim, antes, depois, economia, entreKm: entre.km, aproximada: mover.aproximado || para.aproximado } };
}

/** Das duas direções (A vai para o dia de B, ou B para o de A), a de maior economia. */
export function melhorProposta(a: Item, b: Item, c: Contexto): Avaliacao {
  const r1 = avaliarMover(a, b, c), r2 = avaliarMover(b, a, c);
  // Empate na economia: prefere remarcar a VISITA (a instalação já tem material, equipe e cliente combinados).
  const ok = [r1, r2].filter((r) => r.proposta).sort((x, y) => {
    const d = y.proposta!.economia.km - x.proposta!.economia.km;
    return Math.abs(d) > 0.05 ? d : Number(y.proposta!.mover.cat === 'VISITA') - Number(x.proposta!.mover.cat === 'VISITA');
  });
  if (ok.length) return ok[0]!;
  const falta = [...(r1.faltam ?? []), ...(r2.faltam ?? [])];
  if (falta.length) return { motivo: 'DISTANCIA_DESCONHECIDA', faltam: falta };
  if (r1.motivo === 'FORA_DO_RAIO' || r2.motivo === 'FORA_DO_RAIO') return { motivo: 'FORA_DO_RAIO' };
  if (r1.motivo === 'POUCA_ECONOMIA' || r2.motivo === 'POUCA_ECONOMIA') return { motivo: 'POUCA_ECONOMIA' };
  return r1;
}

export const chavePar = (a: string, b: string) => [a, b].sort().join('|');
