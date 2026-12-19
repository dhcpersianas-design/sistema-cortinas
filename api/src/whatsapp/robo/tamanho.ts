import { filtrarSaida } from './filtro.js';

/**
 * Tamanho e formato das mensagens do robô (Gabriel, 19/12/2026, manual v5).
 * Camada de CÓDIGO, depois do Claude e antes do filtro de saída/envio:
 *   1. o Claude abre a resposta com a etiqueta interna do tipo, ex. "[coleta]" (nunca vai ao cliente);
 *   2. o código normaliza espaços, conta os caracteres e compara com o máximo do tipo;
 *   3. passou do máximo (ou tem mais de uma pergunta): UMA chamada curta de reescrita, sem o manual e sem o histórico;
 *   4. a reescrita é validada (medidas, pergunta final, nada novo) e passa pelas mesmas travas do filtro de saída;
 *   5. se falhar em qualquer ponto, vale a original. Nunca trunca, nunca faz 3ª chamada, nunca deixa o cliente sem resposta.
 */
export type TipoMensagem = 'saudacao' | 'coleta' | 'foto' | 'explicacao' | 'fechamento' | 'aviso';
export const TIPOS: TipoMensagem[] = ['saudacao', 'coleta', 'foto', 'explicacao', 'fechamento', 'aviso'];

/** alvo = o que o prompt busca; max = o que dispara a reescrita. */
export const LIMITES: Record<TipoMensagem, { alvo: number; max: number }> = {
  saudacao: { alvo: 160, max: 200 },
  coleta: { alvo: 220, max: 280 },
  foto: { alvo: 240, max: 300 },
  explicacao: { alvo: 300, max: 380 },
  fechamento: { alvo: 240, max: 300 },
  aviso: { alvo: 110, max: 140 },
};
/** Teto absoluto de qualquer mensagem. */
export const TETO_ABSOLUTO = 400;
export const TIPO_PADRAO: TipoMensagem = 'coleta';

const normalizarPalavra = (p: string) => p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Tira a etiqueta interna "[tipo]" do começo (nunca vai ao cliente). Sem etiqueta válida, vale coleta normal. */
export function extrairTipo(texto: string): { tipo: TipoMensagem; texto: string; identificado: boolean } {
  const m = /^\s*\[\s*([a-zA-ZçÇãÃéÉ]+)\s*\]\s*/.exec(texto);
  if (!m) return { tipo: TIPO_PADRAO, texto: texto.trim(), identificado: false };
  const t = normalizarPalavra(m[1]!);
  const tipo = (TIPOS as string[]).includes(t) ? (t as TipoMensagem) : null;
  return { tipo: tipo ?? TIPO_PADRAO, texto: texto.slice(m[0].length).trim(), identificado: !!tipo };
}

/**
 * Espaços repetidos e quebras em excesso somem; o sentido não muda. No máximo uma linha em branco entre blocos e no máximo
 * DOIS blocos (resposta e pergunta): se vierem mais, os primeiros viram um bloco só e a última linha-bloco (a pergunta) fica separada.
 */
export function normalizarEspacos(t: string): string {
  const limpo = t.replace(/\r/g, '').split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const blocos = limpo.split(/\n\n/);
  if (blocos.length <= 2) return limpo;
  return `${blocos.slice(0, -1).join('\n')}\n\n${blocos[blocos.length - 1]}`;
}

/** Caracteres visíveis: emoji conta como um (conta por ponto de código, não por unidade UTF-16). */
export const contarCaracteres = (t: string): number => [...t].length;
export const contarPerguntas = (t: string): number => (t.match(/\?/g) ?? []).length;
const terminaEmPergunta = (t: string) => /\?[\s"')\]]*$/.test(t.trim());

const NUMERO = /\d+(?:[.,]\d+)?/g;
const numerosDe = (t: string): string[] => (t.match(NUMERO) ?? []).map((n) => n.replace(',', '.').replace(/\.0+$/, ''));
/** Termos que a reescrita não pode trazer se a original não tinha (prazo, visita, preço, desconto, local). */
const TERMOS_PROIBIDOS_NOVOS = /(?<![\p{L}\p{N}])(visita|medi[cç][aã]o|prazo|dias?|horas?|semanas?|amanh[ãa]|hoje|desconto|promo[cç][aã]o|bairro|endere[cç]o|rua|avenida|garantia|gr[aá]tis|frete|reais|pix|parcel\p{L}*)(?![\p{L}\p{N}])/giu;

const termosDe = (t: string) => new Set((t.match(TERMOS_PROIBIDOS_NOVOS) ?? []).map(normalizarPalavra));

/** Palavras com inicial maiúscula fora do começo de frase (possíveis nomes de pessoa ou lugar). */
function nomesDe(t: string): Set<string> {
  const r = new Set<string>();
  const re = /(?<![.!?]\s)(?<!\n)(?<!^)(?<![\p{L}])([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]{2,})(?![\p{L}])/gu;
  for (const m of t.matchAll(re)) r.add(normalizarPalavra(m[1]!));
  return r;
}

/** Devolve o motivo do descarte, ou null se a reescrita é segura. */
export function validarReescrita(original: string, reescrita: string): string | null {
  if (!reescrita.trim()) return 'VAZIA';
  const f = filtrarSaida(reescrita);
  if (!f.ok) return `FILTRO_${f.motivos.join('_')}`;
  const orig = new Set(numerosDe(original));
  if (numerosDe(f.texto).some((n) => !orig.has(n))) return 'ALTEROU_NUMERO_OU_MEDIDA';
  if (terminaEmPergunta(original) && !terminaEmPergunta(f.texto)) return 'PERDEU_PERGUNTA';
  if (contarPerguntas(f.texto) > contarPerguntas(original)) return 'ACRESCENTOU_PERGUNTA';
  const termosOriginal = termosDe(original);
  for (const t of termosDe(f.texto)) if (!termosOriginal.has(t)) return 'ACRESCENTOU_TERMO';
  const nomesOriginal = nomesDe(original);
  for (const n of nomesDe(f.texto)) if (!nomesOriginal.has(n)) return 'ACRESCENTOU_NOME';
  if (contarCaracteres(f.texto) >= contarCaracteres(original)) return 'NAO_ENCURTOU';
  return null;
}

export interface ResultadoTamanho {
  texto: string;
  tipo: TipoMensagem;
  tipoIdentificado: boolean;
  antes: number;
  depois: number;
  reescreveu: boolean;
  /** Só quando houve reescrita. */
  aceita: boolean | null;
  motivoDescarte: string | null;
  motivoReescrita: 'TAMANHO' | null;
  acimaDoMaximo: boolean;
  acimaDoTeto: boolean;
  custoBrl: number;
}

export type Reescritor = (p: { original: string; limite: number }) => Promise<{ texto: string; custoBrl?: number } | null>;

/**
 * Aplica o limite do tipo. `reescrever` é chamado no máximo UMA vez e qualquer falha dele vira "usa a original".
 * Quebras de linha ficam: o limite conta tudo que o cliente vê, inclusive espaços e linhas em branco.
 */
export async function aplicarTamanho(bruto: string, reescrever: Reescritor): Promise<ResultadoTamanho> {
  const { tipo, texto: semEtiqueta, identificado } = extrairTipo(bruto);
  const original = normalizarEspacos(semEtiqueta);
  const max = LIMITES[tipo].max;
  const antes = contarCaracteres(original);
  const excesso = antes > max;
  const base = { tipo, tipoIdentificado: identificado, antes, custoBrl: 0 };
  if (!excesso) {
    return { ...base, texto: original, depois: antes, reescreveu: false, aceita: null, motivoDescarte: null, motivoReescrita: null, acimaDoMaximo: false, acimaDoTeto: antes > TETO_ABSOLUTO };
  }
  let custo = 0;
  let nova: string | null = null;
  let descarte: string | null = null;
  try {
    const r = await reescrever({ original, limite: Math.min(LIMITES[tipo].alvo + 20, max) });
    custo = r?.custoBrl ?? 0;
    nova = r ? normalizarEspacos(extrairTipo(r.texto).texto) : null;
    descarte = nova ? validarReescrita(original, nova) : 'FALHOU_OU_VAZIA';
  } catch {
    descarte = 'FALHOU_OU_VAZIA';
  }
  const fim = (texto: string, aceita: boolean, motivo: string | null): ResultadoTamanho => {
    const depois = contarCaracteres(texto);
    return { ...base, custoBrl: custo, texto, depois, reescreveu: true, aceita, motivoDescarte: motivo, motivoReescrita: 'TAMANHO', acimaDoMaximo: depois > max, acimaDoTeto: depois > TETO_ABSOLUTO };
  };
  if (descarte || !nova) return fim(original, false, descarte ?? 'FALHOU_OU_VAZIA');
  // Reescrita válida. Se ainda passar do máximo, vale a mais curta e segura das duas (a original já passou como está; a reescrita foi validada).
  return fim(nova, true, null);
}

/** Instruções da chamada de reescrita: tarefa editorial pequena, sem o manual e sem o histórico. */
export const SISTEMA_REESCRITA = [
  'Você encurta mensagens de WhatsApp de uma loja de cortinas e persianas. Reescreva a mensagem abaixo dentro do limite de caracteres.',
  'Regras:',
  '- Preserve os fatos, o produto, as medidas e a pergunta final. A pergunta fica na última linha, uma só.',
  '- Corte nesta ordem: repetição do que o cliente disse, elogio genérico, ressalva que ninguém perguntou, segundo benefício do mesmo produto, explicação de como a proposta é montada, resumo da ficha, segunda pergunta.',
  '- Nunca invente dado, preço, desconto, prazo, nome, bairro, visita ou promessa. Não altere nenhum número nem medida. Não use travessão.',
  '- No máximo dois blocos curtos. Lista só se já havia lista, até 3 itens.',
  '- Responda SÓ com a mensagem reescrita, sem aspas, sem título, sem comentário.',
].join('\n');

export const montarPedidoReescrita = (original: string, limite: number) =>
  `Limite: ${limite} caracteres (incluindo espaços e quebras de linha).\n\nMensagem original:\n${original}`;
