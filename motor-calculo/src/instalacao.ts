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

// ------------------------------------------------------------------ 2ª peça em diante pela metade da venda

/**
 * Serviço de instalação de peça (persiana ou cortina) que entra na regra da 2ª peça.
 * Canaleta, remoção, taxa de retorno e serviços "a combinar" ficam fora (metadata.avulso = true).
 */
export function ehInstalacaoPeca(p: Produto | undefined): boolean {
  return p?.metadata?.['instalacao_peca'] === true && p.metadata?.['avulso'] !== true;
}

/** Marca o produto como instalação de peça (entra na regra da 2ª peça). */
export function marcarInstalacaoPeca(p: Produto): Produto {
  if (p.metadata?.['avulso'] === true) return p;
  return { ...p, metadata: { ...(p.metadata ?? {}), instalacao_peca: true } };
}

/**
 * Instalação da tabela comercial nova (Gabriel, 08/12/2026), qualquer modelo (cortina ou persiana, manual ou motorizada):
 * orçamento com até 2 peças = taxa fixa de R$ 110,00 NO TOTAL; a partir de 3 peças = R$ 35,00 POR PEÇA.
 */
export const INSTALACAO_TAXA_PECA = '35.00';
export const INSTALACAO_TAXA_PEQUENO = '110.00';
/** Até este número de peças vale a taxa fixa total (INSTALACAO_TAXA_PEQUENO). */
export const INSTALACAO_PECAS_PEQUENO = 2;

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
 * juntas), a peça com a instalação mais cara paga o preço de venda cheio e TODAS as outras peças
 * pagam a METADE do preço de venda da instalação delas. Ex.: persiana 100 + cortina 200 = 200 + 50 = 250.
 * O próprio Gabriel instala: o custo da instalação é sempre 0 (não entra no custo do orçamento).
 *
 * Mexe só no `precoTotal` (e no texto) dos componentes de instalação: o `precoUnitario` continua
 * o cheio, então rodar de novo dá o mesmo resultado. Devolve os itens com os componentes novos.
 */
export function precificarInstalacoes<C extends ComponenteInstalacao, I extends { componentes: C[] }>(itens: I[], catalogo: Catalogo, opcoes: { tabelaAntiga?: boolean; taxaPeca?: Numerico; taxaPequeno?: Numerico; pecasPequeno?: number } = {}): I[] {
  // Tabela nova (Gabriel, 08/12/2026): taxa fixa por peça, sem "a mais cara cheia / outras pela metade".
  // Só orçamentos novos; os da tabela antiga seguem a regra de 28/11/2026 abaixo.
  const fixa = opcoes.tabelaAntiga ? null : d(opcoes.taxaPeca ?? INSTALACAO_TAXA_PECA);
  const info = (sku: string) => { try { return catalogo.obter(sku); } catch { return undefined; } };
  type Ref = { i: number; j: number; q: Decimal; cheio: Decimal; reduzido: Decimal };
  const refs: Ref[] = [];
  itens.forEach((it, i) => it.componentes.forEach((c, j) => {
    const p = info(c.sku);
    if (!ehInstalacaoPeca(p)) return;
    const q = d(c.quantidade);
    if (q.lte(0)) return;
    const cheio = d(c.precoUnitario);
    refs.push({ i, j, q, cheio, reduzido: dinheiro(cheio.div(2)) });
  }));
  if (refs.length === 0) return itens;
  if (fixa) {
    const fixos = new Map<string, Decimal>();
    const pecas = refs.reduce((t, r) => t.plus(r.q), ZERO);
    const pequeno = pecas.lte(opcoes.pecasPequeno ?? INSTALACAO_PECAS_PEQUENO);
    const totalPequeno = d(opcoes.taxaPequeno ?? INSTALACAO_TAXA_PEQUENO);
    let resto = totalPequeno;
    refs.forEach((r, n) => {
      // Até 2 peças: R$ 110 no total, repartido pela quantidade (a sobra de centavos vai na última linha).
      const v = !pequeno ? dinheiro(fixa.mul(r.q)) : n === refs.length - 1 ? resto : dinheiro(totalPequeno.mul(r.q).div(pecas));
      resto = resto.minus(v);
      fixos.set(`${r.i}:${r.j}`, v);
    });
    return itens.map((it, i) => ({
      ...it,
      componentes: it.componentes.map((c, j) => {
        const total = fixos.get(`${i}:${j}`);
        if (!total) return c;
        const base = String(c.formulaLog ?? '').replace(PREFIXO_LOG, '');
        const precoTotal = typeof c.precoTotal === 'string' ? total.toFixed(2) : total;
        return { ...c, precoTotal, formulaLog: `Instalação: ${pequeno ? `taxa fixa de R$ ${totalPequeno.toFixed(2).replace('.', ',')} (até ${opcoes.pecasPequeno ?? INSTALACAO_PECAS_PEQUENO} peças)` : `R$ ${fixa.toFixed(2).replace('.', ',')} por peça`} · ${base}`.slice(0, 255) };
      }),
    }));
  }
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
