import { sugerirControles, type OpcaoControle } from './configurador.js';

/**
 * Controles remotos da casa toda (Gabriel, 27/11/2026): soma as peças motorizadas do orçamento inteiro
 * (cada canal aciona 1 peça) e lança o menor controle que cubra todas, nos primeiros itens motorizados.
 * Antes vivia só na tela do orçamento; aqui vale igual para a tela e para a integração (robô do WhatsApp).
 */

/** Item do orçamento como a tela e a API guardam (tipo + entrada do motor). */
export interface ItemComControle {
  id: string;
  tipo: string;
  entrada: unknown;
}

type EntradaComControle = {
  acionamento?: string;
  trilhoMotorizado?: string;
  qtdControles?: number;
  numPecas?: number;
  skus?: Record<string, string>;
};

/** Controle padrão quando o item não escolheu nenhum (o mesmo que a tela sempre usou). */
export const CONTROLE_PADRAO_SKU = 'MOT-002';

const entradaDe = (i: ItemComControle) => (i.entrada ?? {}) as EntradaComControle;

/** Peça motorizada: persiana motorizada ou cortina com trilho motorizado (as duas usam controle remoto). */
export function ehItemMotorizado(i: ItemComControle): boolean {
  if (i.tipo === 'PERSIANA') return entradaDe(i).acionamento === 'MOTORIZADO';
  return i.tipo === 'CORTINA' && Boolean(entradaDe(i).trilhoMotorizado);
}

/** Opções de controle do catálogo: produtos com `metadata.canais` > 0. */
export function opcoesDeControle(produtos: Iterable<{ sku: string; metadata?: Record<string, unknown> | null }>): OpcaoControle[] {
  const out: OpcaoControle[] = [];
  for (const p of produtos) {
    const canais = Number(p.metadata?.['canais']);
    if (canais > 0) out.push({ sku: p.sku, canais });
  }
  return out;
}

/**
 * Situação dos controles do orçamento: peças motorizadas, a sugestão da casa toda, o que está lançado
 * e se já bate com a sugestão. `null` quando não há peça motorizada.
 */
export function controlesDaCasa<T extends ItemComControle>(itens: T[], opcoes: OpcaoControle[]) {
  const motorizadas = itens.filter(ehItemMotorizado);
  if (motorizadas.length === 0) return null;
  const pecas = motorizadas.reduce((s, i) => s + (entradaDe(i).numPecas ?? 1), 0);
  const sugestao = sugerirControles(pecas, opcoes);
  const atual = motorizadas.flatMap((i) => {
    const e = entradaDe(i);
    const q = e.qtdControles ?? 1;
    return q > 0 ? [{ sku: e.skus?.['controle'] ?? CONTROLE_PADRAO_SKU, quantidade: q }] : [];
  });
  const chave = (l: { sku: string; quantidade: number }[]) => l.map((x) => `${x.sku}x${x.quantidade}`).sort().join(',');
  return {
    pecas, motorizadas, sugestao, atual,
    igual: chave(atual) === chave(sugestao.map((x) => ({ sku: x.sku, quantidade: x.quantidade }))),
  };
}

/**
 * Põe os controles sugeridos nos primeiros itens motorizados do orçamento; os outros ficam sem controle.
 * Itens não motorizados voltam iguais (mesma referência). Sem peça motorizada: devolve a lista como veio.
 */
export function distribuirControlesCasa<T extends ItemComControle>(itens: T[], opcoes: OpcaoControle[]): T[] {
  const info = controlesDaCasa(itens, opcoes);
  if (!info) return itens;
  const fila = info.sugestao.map((x) => ({ sku: x.sku, quantidade: x.quantidade }));
  const ids = new Set(info.motorizadas.map((m) => m.id));
  let n = 0;
  return itens.map((i) => {
    if (!ids.has(i.id)) return i;
    const e = entradaDe(i);
    const c = fila[n++];
    return { ...i, entrada: { ...e, qtdControles: c?.quantidade ?? 0, skus: { ...e.skus, ...(c ? { controle: c.sku } : {}) } } };
  });
}
