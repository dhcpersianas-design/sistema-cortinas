import { d, dinheiro, type Decimal } from '@sistema/motor-calculo';

/**
 * Regras puras do custo de combustível (sem banco). INTERNO: só o administrador vê.
 *
 * Custo de uma viagem = km total / (km por litro) x preço do litro.
 * Litros e reais arredondados a 2 casas no fim (a conta é feita em decimal exato).
 */

export type Ponto = 'BASE' | 'CLIENTE' | 'FABRICA';
export type TipoViagem = 'MEDICAO' | 'INSTALACAO' | 'VISITA' | 'RETORNO' | 'BUSCA_MATERIAL' | 'OUTRA';

export const TIPOS_VIAGEM: Record<TipoViagem, { nome: string; rota: Ponto[] }> = {
  MEDICAO: { nome: 'Visita de medição', rota: ['BASE', 'CLIENTE', 'BASE'] },
  INSTALACAO: { nome: 'Buscar material na fábrica e instalar', rota: ['BASE', 'FABRICA', 'CLIENTE', 'BASE'] },
  VISITA: { nome: 'Visita extra ao cliente', rota: ['BASE', 'CLIENTE', 'BASE'] },
  RETORNO: { nome: 'Retorno / outro dia de instalação', rota: ['BASE', 'CLIENTE', 'BASE'] },
  BUSCA_MATERIAL: { nome: 'Só buscar material na fábrica', rota: ['BASE', 'FABRICA', 'BASE'] },
  OUTRA: { nome: 'Outra ida (km digitado)', rota: [] },
};

export const NOME_PONTO: Record<Ponto, string> = { BASE: 'Base', CLIENTE: 'Cliente', FABRICA: 'Fábrica' };

export type Trecho = {
  de: Ponto | null; para: Ponto | null;
  deEndereco: string | null; paraEndereco: string | null;
  /** km com 2 casas, em texto; nulo = ainda não calculado. */
  km: string | null;
  fonte: 'MAPA' | 'MANUAL' | null;
};

/** Trechos da rota de cada tipo (pares seguidos de pontos). OUTRA tem um trecho só, digitado. */
export function trechosDaRota(tipo: TipoViagem, enderecos: Record<Ponto, string | null>): Trecho[] {
  const rota = TIPOS_VIAGEM[tipo].rota;
  if (!rota.length) return [{ de: null, para: null, deEndereco: null, paraEndereco: null, km: null, fonte: 'MANUAL' }];
  const t: Trecho[] = [];
  for (let i = 0; i < rota.length - 1; i++) {
    const de = rota[i]!, para = rota[i + 1]!;
    t.push({ de, para, deEndereco: enderecos[de], paraEndereco: enderecos[para], km: null, fonte: null });
  }
  return t;
}

export type Totais = { kmTotal: string | null; litros: string | null; custo: string | null };

/** Soma os trechos. Se algum trecho ainda não tem km, a viagem fica sem total (pendente). */
export function totaisViagem(trechos: Pick<Trecho, 'km'>[], kmPorLitro: string, precoLitro: string): Totais {
  if (!trechos.length || trechos.some((t) => t.km == null)) return { kmTotal: null, litros: null, custo: null };
  const km = trechos.reduce((s, t) => s.plus(d(t.km!)), d(0));
  return { kmTotal: km.toFixed(2), ...custoDoKm(km, kmPorLitro, precoLitro) };
}

export function custoDoKm(km: Decimal, kmPorLitro: string, precoLitro: string): { litros: string; custo: string } {
  const litros = km.div(d(kmPorLitro));
  return { litros: litros.toDecimalPlaces(2).toFixed(2), custo: dinheiro(litros.mul(d(precoLitro))).toFixed(2) };
}

export const DIAS_CICLO = 30;

/** Soma dias a uma data AAAA-MM-DD. */
export function somarDiasData(iso: string, dias: number): string {
  const t = new Date(`${iso}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + dias);
  return t.toISOString().slice(0, 10);
}

export type Ciclo<V> = { inicio: string; fim: string; viagens: V[] };

/**
 * Ciclos de 30 dias de um cliente. O ciclo começa na data da primeira viagem e vai até 29 dias
 * depois (30 dias contando o primeiro). A primeira viagem depois disso abre um ciclo novo, que
 * começa do zero. Ex.: medição 01/12 -> ciclo 01/12 a 30/12; nova medição 05/01 -> ciclo novo.
 */
export function agruparCiclos<V extends { data: string }>(viagens: V[], dias = DIAS_CICLO): Ciclo<V>[] {
  const ordem = [...viagens].sort((a, b) => a.data.localeCompare(b.data));
  const ciclos: Ciclo<V>[] = [];
  for (const v of ordem) {
    const atual = ciclos.at(-1);
    if (atual && v.data <= atual.fim) atual.viagens.push(v);
    else ciclos.push({ inicio: v.data, fim: somarDiasData(v.data, dias - 1), viagens: [v] });
  }
  return ciclos;
}

/** Soma km, litros e custo de várias viagens (as pendentes entram só na contagem). */
export function somarViagens(vs: { kmTotal: string | null; litros: string | null; custo: string | null }[]) {
  let km = d(0), litros = d(0), custo = d(0), pendentes = 0;
  for (const v of vs) {
    if (v.custo == null) { pendentes++; continue; }
    km = km.plus(d(v.kmTotal!)); litros = litros.plus(d(v.litros!)); custo = custo.plus(d(v.custo));
  }
  return { viagens: vs.length, pendentes, km: km.toFixed(2), litros: litros.toFixed(2), custo: custo.toFixed(2) };
}

/** Endereço do cadastro do cliente em uma linha, do jeito que o mapa entende. Nulo se faltar rua ou cidade. */
export function enderecoCliente(c: {
  logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; cep: string | null;
}): string | null {
  const rua = c.logradouro?.trim();
  const cidade = c.cidade?.trim();
  if (!rua || !cidade) return null;
  const partes = [`${rua}${c.numero?.trim() ? `, ${c.numero.trim()}` : ''}`];
  if (c.bairro?.trim()) partes.push(c.bairro.trim());
  partes.push(`${cidade}${c.uf?.trim() ? ` - ${c.uf.trim().toUpperCase()}` : ''}`);
  if (c.cep?.trim()) partes.push(c.cep.trim());
  return partes.join(' - ');
}

/** Chave do cache de distâncias: sem diferença de maiúsculas, acentos e espaços. */
export function chaveEndereco(e: string): string {
  return e.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 300);
}
