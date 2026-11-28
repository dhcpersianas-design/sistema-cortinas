import type { Catalogo, Produto } from './tipos.js';
import { Decimal, d, dinheiro, ZERO, type Numerico } from './decimal.js';
import { SKUS_PERSIANA_PADRAO } from './persiana.js';
import { SKUS_CORTINA_PADRAO } from './cortina.js';

/**
 * Regras de instalação (Gabriel, 28/11/2026).
 *
 * Quem decide qual serviço de instalação entra na persiana, do mais forte para o mais fraco:
 *  1. Exceção no próprio produto (metadata.skus.instalacaoManual / instalacaoMotorizada).
 *  2. Regra da linha no Catálogo › Regras de instalação (categoria; vazio = a da categoria de cima).
 *  3. Padrão do sistema: INS-001 (manual) e INS-008 (motorizada).
 * Cortina: pelo tipo (prega/franzida, wave com cordão, trilho motorizado), com exceção no modelo pronto.
 * Sem regra por tamanho (Gabriel, 28/11/2026): acréscimos entram como serviço à parte.
 */
export interface RegraInstalacao {
  /** Código do serviço para a persiana manual (null/ausente = segue o padrão). */
  manual?: string | null;
  /** Código do serviço para a persiana motorizada (null/ausente = segue o padrão). */
  motorizada?: string | null;
}

export const INSTALACAO_PADRAO = {
  manual: SKUS_PERSIANA_PADRAO.instalacaoManual,
  motorizada: SKUS_PERSIANA_PADRAO.instalacaoMotorizada,
  cortinaPrega: SKUS_CORTINA_PADRAO.instalacaoPrega,
  cortinaWave: SKUS_CORTINA_PADRAO.instalacaoWave,
  trilhoMotorizado: SKUS_CORTINA_PADRAO.instalacaoTrilhoMotorizado,
} as const;

/** Exceção gravada no próprio produto (ou vazio). */
export function excecaoInstalacao(meta: Record<string, unknown> | undefined): { manual: string | null; motorizada: string | null } {
  const s = meta?.['skus'];
  const o = s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
  const v = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);
  return { manual: v(o['instalacaoManual']), motorizada: v(o['instalacaoMotorizada']) };
}

/** Grava (ou tira) a exceção de instalação no metadata do produto, sem mexer nos outros códigos. */
export function comExcecaoInstalacao(meta: Record<string, unknown>, exc: RegraInstalacao): Record<string, unknown> {
  const atual = meta['skus'] && typeof meta['skus'] === 'object' ? { ...(meta['skus'] as Record<string, unknown>) } : {};
  delete atual['instalacaoManual'];
  delete atual['instalacaoMotorizada'];
  if (exc.manual) atual['instalacaoManual'] = exc.manual;
  if (exc.motorizada) atual['instalacaoMotorizada'] = exc.motorizada;
  const r = { ...meta };
  if (Object.keys(atual).length) r['skus'] = atual; else delete r['skus'];
  return r;
}

/**
 * Aplica a regra da linha no produto que vai para o cálculo. A exceção do produto vence.
 * Não grava nada: só a cópia usada pelo motor muda.
 */
export function aplicarRegraInstalacao(p: Produto, regra: RegraInstalacao | null | undefined): Produto {
  if (!regra || (!regra.manual && !regra.motorizada)) return p;
  const proprio = excecaoInstalacao(p.metadata);
  const skus = p.metadata?.['skus'] && typeof p.metadata['skus'] === 'object' ? (p.metadata['skus'] as Record<string, unknown>) : {};
  const novo: Record<string, unknown> = { ...skus };
  if (regra.manual && !proprio.manual) novo['instalacaoManual'] = regra.manual;
  if (regra.motorizada && !proprio.motorizada) novo['instalacaoMotorizada'] = regra.motorizada;
  return { ...p, metadata: { ...(p.metadata ?? {}), skus: novo } };
}

// ------------------------------------------------------------------ 2ª peça em diante a preço de custo

/**
 * Serviço de instalação de peça (persiana ou cortina) que entra na regra da 2ª peça.
 * Canaleta, remoção, taxa de retorno e serviços "a combinar" ficam fora (metadata.avulso = true).
 */
export function ehInstalacaoPeca(p: Produto | undefined): boolean {
  return p?.metadata?.['instalacao_peca'] === true && p.metadata?.['avulso'] !== true;
}

/** Marca o produto como instalação de peça e guarda o valor das demais peças (= custo). */
export function marcarInstalacaoPeca(p: Produto, precoDemaisPecas: Numerico | null | undefined): Produto {
  if (p.metadata?.['avulso'] === true) return p;
  return { ...p, metadata: { ...(p.metadata ?? {}), instalacao_peca: true, ...(precoDemaisPecas != null ? { preco_demais_pecas: String(precoDemaisPecas) } : {}) } };
}

export interface ComponenteInstalacao {
  sku: string;
  quantidade: Numerico;
  /** Preço cheio de 1 peça (do catálogo, no momento do cálculo). */
  precoUnitario: Numerico;
  custoUnitario?: Numerico;
  precoTotal: Numerico | string;
  formulaLog?: string | null;
}

const PREFIXO_LOG = /^Instalação: [^·]*· /;

/**
 * Regra do Gabriel (28/11/2026): no orçamento inteiro (todos os ambientes, persianas e cortinas
 * juntas), a peça com a instalação mais cara paga o valor cheio e TODAS as outras peças pagam o
 * preço de custo da instalação delas. Ex.: persiana 100 + cortina 200 = 200 + 50 (custo) = 250.
 *
 * Mexe só no `precoTotal` (e no texto) dos componentes de instalação: o `precoUnitario` continua
 * o cheio, então rodar de novo dá o mesmo resultado. Devolve os itens com os componentes novos.
 */
export function precificarInstalacoes<C extends ComponenteInstalacao, I extends { componentes: C[] }>(itens: I[], catalogo: Catalogo): I[] {
  const info = (sku: string) => { try { return catalogo.obter(sku); } catch { return undefined; } };
  type Ref = { i: number; j: number; q: Decimal; cheio: Decimal; reduzido: Decimal };
  const refs: Ref[] = [];
  itens.forEach((it, i) => it.componentes.forEach((c, j) => {
    const p = info(c.sku);
    if (!ehInstalacaoPeca(p)) return;
    const q = d(c.quantidade);
    if (q.lte(0)) return;
    const cheio = d(c.precoUnitario);
    const meta = p!.metadata?.['preco_demais_pecas'];
    const reduzido = meta != null && String(meta) !== '' ? d(String(meta)) : d(c.custoUnitario ?? p!.custoUnitario);
    refs.push({ i, j, q, cheio, reduzido: Decimal.min(reduzido, cheio) });
  }));
  if (refs.length === 0) return itens;
  // A peça mais cara (empate: a primeira na ordem do orçamento) é a única cobrada cheia.
  const maisCara = refs.reduce((a, b) => (b.cheio.gt(a.cheio) ? b : a));
  const mudou = new Map<string, { total: Decimal; texto: string }>();
  for (const r of refs) {
    const cheias = r === maisCara ? Decimal.min(1, r.q) : ZERO;
    const reduzidas = r.q.minus(cheias);
    const total = dinheiro(r.cheio.mul(cheias).plus(r.reduzido.mul(reduzidas)));
    // Texto sem a palavra "custo": o vendedor sem permissão também vê os componentes.
    const partes = [cheias.gt(0) ? '1 peça cheia (a mais cara do orçamento)' : '', reduzidas.gt(0) ? `${reduzidas.toString()} com valor reduzido (2ª peça em diante)` : ''].filter(Boolean);
    mudou.set(`${r.i}:${r.j}`, { total, texto: `Instalação: ${partes.join(' + ')} · ` });
  }
  return itens.map((it, i) => ({
    ...it,
    componentes: it.componentes.map((c, j) => {
      const m = mudou.get(`${i}:${j}`);
      if (!m) return c;
      const base = String(c.formulaLog ?? '').replace(PREFIXO_LOG, '');
      const precoTotal = typeof c.precoTotal === 'string' ? m.total.toFixed(2) : m.total;
      return { ...c, precoTotal, formulaLog: `${m.texto}${base}`.slice(0, 255) };
    }),
  }));
}
