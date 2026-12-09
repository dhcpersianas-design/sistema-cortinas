'use client';
/**
 * Orçamentos no aparelho (offline na obra, especificação v1.1 seção 12.5).
 * - O orçamento é gravado inteiro (PUT /api/orcamentos/:id). Sem internet, fica no
 *   IndexedDB marcado como `pendente` e é enviado quando a conexão volta.
 * - O cálculo no aparelho usa o MESMO motor da API (@sistema/motor-calculo/navegador) com o
 *   catálogo em cache. É provisório: o servidor recalcula, rateia e confere a margem.
 * - Conflito (editado em dois lugares) não sobrescreve: o servidor grava como nova versão.
 */
import {
  aplicarPrecosBarra, aplicarRegraInstalacao, calcularItem, d, marcarInstalacaoPeca, ordenarPorImportancia, passaNoFiltro, situacaoOrcamento, precificarInstalacoes, criarCatalogo, descontoValeNaForma, descontoPixEfetivo, baseDescontoPix, descontoPixFixo, descricaoComercial, totalizarOrcamento,
  type Ajuste, type Decimal, type RegraCartao, type Catalogo, type EntradaItem, type EtapaPedido, type FiltroSituacao, type LinhaPrecoBarra, type ModeloPersiana, type Produto, type Situacao,
} from '@sistema/motor-calculo/navegador';
import { apagar, gravar, ler, todos } from './offline-db';

// ------------------------------------------------------------------ tipos (espelham a API)

export type Componente = {
  id?: string; sku: string; descricao: string; unidade: string;
  quantidadeCalculada: string | null; quantidadeOverride: string | null; quantidade: string; formulaLog: string | null;
  precoUnitario: string; precoTotal: string; custoUnitario?: string; custoTotal?: string;
  descontoRateado?: string; precoTotalLiquido?: string; origem: 'MOTOR' | 'MANUAL';
};
export type Alerta = { codigo: string; severidade: string; mensagem: string; skuSugerido?: string };
export type Item = {
  id: string; ambiente: string; tipo: 'CORTINA' | 'PERSIANA' | 'SERVICO'; descricaoComercial: string;
  entrada: Record<string, unknown>; ajustes: Ajuste[];
  larguraProducao?: string; alturaProducao?: string;
  vendaTotal?: string; custoTotal?: string; descontoRateado?: string; vendaLiquida?: string;
  alertas?: Alerta[]; componentes?: Componente[];
};
export type Condicoes = {
  descontoTipo: 'PERCENTUAL' | 'VALOR'; descontoValor: string; acrescimo: string;
  formaPagamento: string | null; parcelas: number; validadeAte: string | null;
  prazoEntregaDias: number | null; garantiaTexto: string | null; condicoesPagamentoTexto: string | null;
  observacoesCliente: string | null; observacoesInternas: string | null; medidasConferidas: boolean;
  /** Oferece também o pagamento por link de pagamento no PDF. */
  oferecerLink?: boolean;
  /** Mostra as medidas (L × A) no PDF do cliente; ausente = sim (orçamento antigo); orçamento novo nasce desligado. Aprovado sempre mostra. */
  mostrarMedidasPdf?: boolean;
};
export type Totais = {
  subtotal: string; descontoValor: string; descontoPct: string; acrescimo: string; total: string; semaforo: string;
  custoTotal?: string; lucroBruto?: string; margemBrutaPct?: string; taxaPagamentoPct?: string; taxaPagamento?: string;
  imposto?: string; comissaoPct?: string; comissao?: string; lucroLiquido?: string; margemLiquidaPct?: string;
  /** Valor cheio (débito e crédito até 3x), desconto do PIX e valor à vista no PIX (Gabriel, 01/12/2026). */
  valorCheio?: string; descontoPix?: string; totalPix?: string;
};
export type TetoDesconto = {
  maximo: { valor: string; pct: string; pelo: 'VENDEDOR' | 'MARGEM' | 'REGRA_PIX' };
  /** Tabela nova: 5% padrão, 7% e 8% só na renegociação, sobre produtos e confecção (instalação integral). */
  pix?: { baseValor: string; padraoPct: string; renegociacaoPct: string; tetoPct: string; padraoValor: string; tetoValor: string } | null;
  saudavel: { valor: string; pct: string; margemPct: string };
  minimo: { valor: string; pct: string; margemPct: string };
  vendedorPct: string | null; senhaAcima: { valor: string; pct: string }; descontoAtual: string; aindaCabe: string; passou: boolean;
  /** Desconto automático do PIX (o máximo saudável) e se o vendedor digitou mais que ele. */
  descontoAutomatico?: string; descontoManual?: boolean; totalPix?: string;
  /** Forma escolhida não é PIX: o desconto digitado não entra no valor. */
  descontoIgnorado?: boolean;
  /** Cartão/débito sem juros: valor cheio, a loja paga a taxa (margem só com ver custos). */
  cartaoSemJuros?: { parcelas: number; valor: string; margemPct?: string; semaforo: string };
  /** Link de pagamento sem juros: a loja paga a taxa do link (maior que a da maquininha). */
  linkSemJuros?: { parcelas: number; valor: string; taxaPct?: string; margemPct?: string; semaforo: string };
  /** O PDF já oferece o link de pagamento. */
  oferecerLink?: boolean;
};
export type Orcamento = {
  id: string; grupoId?: string; codigo?: string; versao?: number; origemId?: string | null; status: string; titulo: string | null;
  clienteId: string; clienteNome: string; clienteTelefone?: string; vendedorNome?: string;
  atualizadoEm: string | null; enviadoEm?: string | null; congeladoEm?: string | null; motivoPerda?: string | null;
  /** 1 = tabela comercial antiga (orçamento de antes de 04/12/2026); 2 ou vazio = nova. */
  tabelaComercial?: number;
  editavel: boolean; versaoMaisNovaId?: string; versaoMaisNova?: number; podeVerCustos?: boolean;
  /** Pedido do projeto (depois de aprovado) e se este rascunho é um aditivo do pedido. */
  pedidoId?: string | null; pedidoNumero?: string | null; aditivo?: boolean;
  condicoes: Condicoes; itens: Item[]; totais?: Totais;
  /** Teto de desconto para negociar (vem da API; nunca vai para o cliente). */
  teto?: TetoDesconto;
  liberacao?: { exige: boolean; motivos: string[]; liberado: boolean; pendente: boolean; liberadoPorNome: string | null; liberadoEm: string | null };
  /** Só no aparelho */
  pendente?: boolean; idOperacao?: string; provisorio?: boolean; erroSync?: string | null;
};

export class ErroApi extends Error {
  constructor(message: string, public status: number, public dados: Record<string, unknown>) { super(message); }
}
const semRede = (e: unknown) => !(e instanceof ErroApi);

export async function chamar<T>(caminho: string, method = 'GET', corpo?: unknown): Promise<T> {
  const r = await fetch(caminho, {
    method, credentials: 'same-origin',
    headers: corpo !== undefined ? { 'content-type': 'application/json' } : {},
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErroApi((dados as { erro?: string }).erro ?? `Erro ${r.status}`, r.status, dados);
  return dados as T;
}

export const CONDICOES_PADRAO: Condicoes = {
  descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', formaPagamento: null, parcelas: 1, validadeAte: null,
  prazoEntregaDias: null, garantiaTexto: null, condicoesPagamentoTexto: null, observacoesCliente: null, observacoesInternas: null,
  medidasConferidas: false, mostrarMedidasPdf: false,
};

// ------------------------------------------------------------------ catálogo e cálculo no aparelho

export type ProdutoCatalogo = {
  id: string; sku: string; nome: string; categoria: string; categoriaId: number; unidade: string;
  /** Tipo de cadastro da categoria (PERSIANA, TECIDO, TRILHO, CONFECCAO...). Cache antigo pode vir sem. */
  perfil?: string;
  /** Disponibilidade (DISPONIVEL, EM_FALTA_..., FORA_DE_LINHA, SOB_CONSULTA). Cache antigo pode vir sem. */
  disponibilidade?: string; previsaoDisponivel?: string | null;
  precoVendaUnitario: string; custoUnitario?: string; metadata: Record<string, unknown>;
  /** Venda da tabela comercial antiga (orçamentos de antes de 04/12/2026). Cache antigo pode vir sem. */
  precoVendaAntiga?: string;
  barras: { tamanhoM: number; venda: string; vendaAntiga?: string; custo?: string }[]; tabelaBarrasCompleta: boolean;
  /** Regra de instalação da linha (Catálogo › Regras de instalação). Cache antigo pode vir sem. */
  instalacao?: { manual: string; motorizada: string } | null;
  /** Serviço de instalação de peça e o valor da 2ª peça em diante (= custo). Cache antigo pode vir sem. */
  instalacaoPeca?: boolean;
};

export type CatalogoCarregado = { produtos: ProdutoCatalogo[]; catalogo: Catalogo; produtosAntigos: ProdutoCatalogo[]; catalogoAntigo: Catalogo };
let catalogoCache: CatalogoCarregado | null = null;

function montarCatalogo(produtos: ProdutoCatalogo[]): Catalogo {
  // Quem não vê custo calcula com custo 0: no aparelho só o preço de venda vale.
  const base: Produto[] = produtos.map((p) => aplicarRegraInstalacao({
    sku: p.sku, nome: p.nome, unidade: p.unidade as Produto['unidade'], categoria: p.categoria,
    disponibilidade: p.disponibilidade ? { status: p.disponibilidade, previsao: p.previsaoDisponivel ?? null } : undefined,
    custoUnitario: p.custoUnitario ?? '0', precoVendaUnitario: p.precoVendaUnitario, metadata: p.metadata,
  }, p.instalacao)).map((b, n) => (produtos[n]!.instalacaoPeca ? marcarInstalacaoPeca(b) : b));
  const linhas: LinhaPrecoBarra[] = produtos.flatMap((p) => p.barras.map((b) => ({ sku: p.sku, tamanhoM: String(b.tamanhoM), custo: b.custo ?? '0', venda: b.venda })));
  return criarCatalogo(aplicarPrecosBarra(base, linhas).produtos);
}

/** Catálogo para o cálculo. Com internet vem da API (o service worker guarda cópia); sem, do aparelho. */
export async function carregarCatalogo(): Promise<CatalogoCarregado> {
  let produtos: ProdutoCatalogo[];
  try {
    produtos = (await chamar<{ produtos: ProdutoCatalogo[] }>('/api/catalogo/produtos')).produtos;
    await gravar('meta', produtos, 'catalogo');
  } catch (e) {
    if (!semRede(e) && (e as ErroApi).status !== 503) throw e;
    if (catalogoCache) return catalogoCache;
    produtos = (await ler<ProdutoCatalogo[]>('meta', 'catalogo')) ?? [];
  }
  // Orçamentos de antes de 04/12/2026 seguem na tabela comercial antiga (venda de antes do markup 110%).
  const antigos = produtos.map((p) => ({ ...p, precoVendaUnitario: p.precoVendaAntiga ?? p.precoVendaUnitario, barras: p.barras.map((b) => ({ ...b, venda: b.vendaAntiga ?? b.venda })) }));
  catalogoCache = { produtos, catalogo: montarCatalogo(produtos), produtosAntigos: antigos, catalogoAntigo: montarCatalogo(antigos) };
  return catalogoCache;
}

// ------------------------------------------------------------------ modelos prontos de cortina

export type AcessorioModeloCortina = { sku: string; aplica: 'PRIMARIO' | 'SECUNDARIO' | 'CORTINA'; regra: string; quantidade?: string };
export type ModeloCortina = {
  id: string; nome: string;
  /** Título de identificação (só interno: nunca vai para o item, a proposta ou o cliente). */
  titulo?: string | null;
  confeccao: 'WAVE' | 'PREGA' | 'FRANZIDO';
  tecidoSku: string; tecidoFator: string | null; secundarioSku: string | null; secundarioFator: string | null;
  trilhoSku: string; trilhoSecundarioSku?: string | null; acessorios: AcessorioModeloCortina[];
  maoObraSku: string | null; instalacaoSku: string | null; ativo: boolean;
  /** Aprovação do administrador (Master Vendas cria PENDENTE; só APROVADO aparece no seletor do orçamento). */
  aprovacao?: 'APROVADO' | 'PENDENTE';
};

/** Modelos prontos (Gabriel, 28/11/2026). Com internet vêm da API; sem, da cópia no aparelho. */
export async function carregarModelosCortina(): Promise<ModeloCortina[]> {
  try {
    const m = (await chamar<{ modelos: ModeloCortina[] }>('/api/catalogo/modelos-cortina')).modelos;
    await gravar('meta', m, 'modelosCortina');
    return m;
  } catch (e) {
    if (!semRede(e) && (e as ErroApi).status !== 503 && (e as ErroApi).status !== 404) throw e;
    return (await ler<ModeloCortina[]>('meta', 'modelosCortina')) ?? [];
  }
}

// ------------------------------------------------------------------ modelos prontos de persiana

export type { ModeloPersiana, ExtraPersiana } from '@sistema/motor-calculo/navegador';

/** Modelos prontos de persiana (Gabriel, 01/12/2026). Com internet vêm da API; sem, da cópia no aparelho. */
export async function carregarModelosPersiana(): Promise<ModeloPersiana[]> {
  type M = ModeloPersiana;
  try {
    const m = (await chamar<{ modelos: M[] }>('/api/catalogo/modelos-persiana')).modelos;
    await gravar('meta', m, 'modelosPersiana');
    return m;
  } catch (e) {
    if (!semRede(e) && (e as ErroApi).status !== 503 && (e as ErroApi).status !== 404) throw e;
    return (await ler<M[]>('meta', 'modelosPersiana')) ?? [];
  }
}

/**
 * Cópia do modelo que vai dentro do item (o cálculo usa ela, mesmo se o modelo mudar depois).
 * O título de identificação fica de fora de propósito: é só interno e não pode chegar à proposta.
 */
export function modeloParaItem(m: ModeloCortina) {
  return {
    id: m.id, nome: m.nome,
    acessorios: m.acessorios.map((a) => ({ sku: a.sku, aplica: a.aplica, regra: a.regra, ...(a.quantidade ? { quantidade: String(a.quantidade) } : {}) })),
    ...(m.maoObraSku ? { maoObra: m.maoObraSku } : {}),
    ...(m.instalacaoSku ? { instalacao: m.instalacaoSku } : {}),
  };
}

/** Recalcula no aparelho (provisório). Lança erro do motor se a entrada é inválida. */
export function calcularLocal(o: Orcamento, catalogo: Catalogo, verCusto: boolean): Orcamento {
  const calculados = o.itens.map((i) => {
    const e = { tipo: i.tipo, entrada: i.entrada } as unknown as EntradaItem;
    const r = calcularItem(e, i.ajustes, catalogo);
    return {
      ...i,
      descricaoComercial: i.descricaoComercial || descricaoComercial(e, catalogo),
      larguraProducao: r.larguraProducao.toFixed(4), alturaProducao: r.alturaProducao.toFixed(4),
      vendaTotal: r.vendaTotal.toFixed(2), custoTotal: verCusto ? r.custoTotal.toFixed(2) : undefined,
      alertas: r.alertas,
      componentes: r.componentes.map((c) => ({
        sku: c.sku, descricao: c.descricao, unidade: c.unidade,
        quantidadeCalculada: c.quantidadeCalculada?.toFixed(4) ?? null, quantidadeOverride: c.quantidadeOverride?.toFixed(4) ?? null,
        quantidade: c.quantidade.toFixed(4), formulaLog: c.formulaLog, precoUnitario: c.precoUnitario.toFixed(4), precoTotal: c.precoTotal.toFixed(2),
        ...(verCusto ? { custoUnitario: c.custoUnitario.toFixed(4), custoTotal: c.custoTotal.toFixed(2) } : {}),
        origem: c.origem,
      })),
    };
  });
  // Instalação: R$ 35 fixo por peça na tabela nova; tabela antiga mantém a regra da metade (igual ao servidor).
  const itens = precificarInstalacoes(calculados, catalogo, { tabelaAntiga: o.tabelaComercial === 1 }).map((i) => ({
    ...i, vendaTotal: i.componentes.reduce((s, c) => s.plus(d(c.precoTotal)), d(0)).toFixed(2),
  }));
  // Desconto do PIX (Gabriel, 01/12/2026): o servidor aplica sozinho o máximo com margem saudável. Sem
  // internet, usa o % do último cálculo do servidor (ou o digitado, se for maior); confere ao sincronizar.
  const subtotal = itens.reduce((s, i) => s.plus(d(i.vendaTotal!)), d(0));
  const dig = d(o.condicoes.descontoValor || '0');
  const digitado = o.condicoes.descontoTipo === 'PERCENTUAL' ? subtotal.mul(dig).div(100).toDecimalPlaces(2) : dig;
  let pixFinal: Decimal;
  if (o.tabelaComercial === 1) {
    const automatico = o.teto ? subtotal.mul(d(o.teto.maximo.pct)).div(100).toDecimalPlaces(2, 1) : d(0);
    const descontoPix = descontoPixEfetivo(automatico, digitado.gt(subtotal) ? subtotal : digitado);
    pixFinal = descontoPix.gt(subtotal) ? subtotal : descontoPix;
  } else {
    // Tabela nova: 5% fixo (7% e 8% na renegociação) só sobre produtos e confecção; instalação integral.
    const base = baseDescontoPix(itens.map((i) => ({ vendaTotal: i.vendaTotal!, componentes: i.componentes?.map((c) => ({ sku: c.sku, precoTotal: c.precoTotal })) })));
    const dBase = o.condicoes.descontoTipo === 'PERCENTUAL' ? base.mul(dig).div(100).toDecimalPlaces(2) : dig;
    pixFinal = descontoPixFixo(base, dBase, o.teto?.pix?.padraoPct, o.teto?.pix?.tetoPct).efetivo;
  }
  const t = totalizarOrcamento(itens.map((i) => ({ vendaTotal: i.vendaTotal!, custoTotal: i.custoTotal ?? '0' })), {
    descontoTipo: 'VALOR', acrescimo: o.condicoes.acrescimo || '0',
    // Desconto só vale no PIX (mesma regra do servidor).
    descontoValor: descontoValeNaForma(o.condicoes.formaPagamento) ? pixFinal.toFixed(2) : '0',
  });
  const cheio = t.subtotal.plus(t.acrescimo);
  return {
    ...o, itens, provisorio: true,
    totais: {
      subtotal: t.subtotal.toFixed(2), descontoValor: t.descontoValor.toFixed(2), descontoPct: t.descontoPct.toFixed(2),
      acrescimo: t.acrescimo.toFixed(2), total: t.total.toFixed(2), semaforo: verCusto ? t.semaforo : 'PENDENTE',
      valorCheio: cheio.toFixed(2), descontoPix: pixFinal.toFixed(2), totalPix: cheio.minus(pixFinal).toFixed(2),
      ...(verCusto ? { custoTotal: t.custoTotal.toFixed(2), margemLiquidaPct: t.margemLiquidaPct.toFixed(2) } : {}),
    },
  };
}

// ------------------------------------------------------------------ gravação e sincronização

function corpoDe(o: Orcamento, extra: { offline?: boolean; atualizarPrecos?: boolean } = {}) {
  return {
    idOperacao: o.idOperacao ?? crypto.randomUUID(),
    atualizadoEmBase: o.atualizadoEm,
    clienteId: o.clienteId, titulo: o.titulo,
    // Orçamento novo: prazo em branco = o servidor usa o padrão da loja.
    condicoes: o.atualizadoEm == null && o.condicoes.prazoEntregaDias == null
      ? { ...o.condicoes, prazoEntregaDias: undefined } : o.condicoes,
    itens: o.itens.map((i) => ({ id: i.id, ambiente: i.ambiente, tipo: i.tipo, descricaoComercial: i.descricaoComercial || undefined, entrada: i.entrada, ajustes: i.ajustes })),
    vendaTotalLocal: o.provisorio ? o.totais?.total : undefined,
    ...extra,
  };
}

export type ResultadoGravar = {
  orcamento: Orcamento; offline: boolean; avisos: string[]; novaVersao?: boolean; idAnterior?: string;
};

type RespostaPut = { orcamento: Orcamento; novaVersao: boolean; avisos: string[] };

/** Grava no servidor; sem internet guarda no aparelho para enviar depois. */
export async function gravarOrcamento(o: Orcamento, opcoes: { atualizarPrecos?: boolean } = {}): Promise<ResultadoGravar> {
  const corpo = corpoDe(o, opcoes);
  try {
    const r = await chamar<RespostaPut>(`/api/orcamentos/${o.id}`, 'PUT', corpo);
    descartarNovo(o.id);
    if (r.novaVersao) await apagar('orcamentos', o.id);
    await gravar('orcamentos', r.orcamento);
    return { orcamento: r.orcamento, offline: false, avisos: r.avisos, novaVersao: r.novaVersao, idAnterior: o.id };
  } catch (e) {
    if (!semRede(e)) throw e;
    const local: Orcamento = { ...o, pendente: true, idOperacao: corpo.idOperacao, erroSync: null };
    await gravar('orcamentos', local);
    descartarNovo(o.id);
    return { orcamento: local, offline: true, avisos: ['Sem internet: guardado no aparelho. Será enviado e recalculado quando a conexão voltar.'] };
  }
}

export type ResultadoEnvio = { enviados: number; recusados: string[]; avisos: string[]; pendentes: number; trocas: [string, string][] };
let enviando: Promise<ResultadoEnvio> | null = null;

/** Envia os orçamentos pendentes (cada um com o mesmo idOperacao: reenviar não duplica). */
export function enviarPendentes(): Promise<ResultadoEnvio> {
  if (enviando) return enviando;
  enviando = (async () => {
    const pend = (await todos<Orcamento>('orcamentos')).filter((o) => o.pendente);
    const res: ResultadoEnvio = { enviados: 0, recusados: [], avisos: [], pendentes: 0, trocas: [] };
    for (const o of pend) {
      try {
        const r = await chamar<RespostaPut>(`/api/orcamentos/${o.id}`, 'PUT', corpoDe(o, { offline: true }));
        if (r.orcamento.id !== o.id) { await apagar('orcamentos', o.id); res.trocas.push([o.id, r.orcamento.id]); }
        await gravar('orcamentos', r.orcamento);
        res.avisos.push(...r.avisos.map((a) => `${r.orcamento.codigo}: ${a}`));
        res.enviados++;
      } catch (e) {
        if (semRede(e)) break;
        // Recusado (ex.: medida inválida): continua no aparelho para o vendedor corrigir.
        await gravar('orcamentos', { ...o, erroSync: (e as Error).message });
        res.recusados.push(`${o.codigo ?? o.clienteNome}: ${(e as Error).message}`);
      }
    }
    res.pendentes = (await todos<Orcamento>('orcamentos')).filter((o) => o.pendente).length;
    return res;
  })().finally(() => { enviando = null; });
  return enviando;
}

export async function contarPendentes(): Promise<number> {
  return (await todos<Orcamento>('orcamentos')).filter((o) => o.pendente).length;
}

/** Baixa os orçamentos abertos do vendedor (não mexe nos pendentes do aparelho). */
export async function baixarPacote(): Promise<void> {
  const p = await chamar<{ orcamentos: Orcamento[]; parametros: unknown }>('/api/orcamentos/pacote-offline');
  const locais = new Map((await todos<Orcamento>('orcamentos')).map((o) => [o.id, o]));
  for (const o of p.orcamentos) { if (!locais.get(o.id)?.pendente) await gravar('orcamentos', o); }
  await gravar('meta', p.parametros, 'parametrosOrcamento');
  await gravar('meta', new Date().toISOString(), 'orcamentosBaixadosEm');
}

/** Regra do crédito (sem juros até 4x nos orçamentos novos, 3x nos antigos; depois taxa embutida). Sem internet, usa a cópia do aparelho. */
export async function carregarRegraCartao(): Promise<RegraCartao | null> {
  try {
    const r = await chamar<RegraCartao>('/api/orcamentos/regra-cartao');
    await gravar('meta', r, 'regraCartao');
    return r;
  } catch (e) {
    if (!semRede(e) && (e as ErroApi).status !== 503) return null;
    const local = await ler<RegraCartao>('meta', 'regraCartao');
    if (local) return local;
    return (await ler<{ cartao?: RegraCartao }>('meta', 'parametrosOrcamento'))?.cartao ?? null;
  }
}

/** Exclusão (perdido com motivo; pedido só ADMIN com senha). Precisa de internet. */
export type Exclusao = { pode: boolean; exigeSenha: boolean; explicacao: string | null };

// ------------------------------------------------------------------ orçamento novo ainda não gravado

/**
 * Regra do Gabriel (01/12/2026): escolher o cliente e voltar sem digitar nada NÃO cria orçamento.
 * O orçamento novo fica só na memória da tela (e na sessão do navegador, para sobreviver a um
 * recarregar) até o primeiro item ou dado salvo; aí vai para o servidor (ou para a fila offline).
 */
const CHAVE_NOVO = 'orcamento.naoGravado.';
const novos = new Map<string, Orcamento>();
export function guardarNovo(o: Orcamento) {
  novos.set(o.id, o);
  try { sessionStorage.setItem(CHAVE_NOVO + o.id, JSON.stringify(o)); } catch { /* sem armazenamento: fica só na memória */ }
}
export function lerNovo(id: string): Orcamento | null {
  const m = novos.get(id);
  if (m) return m;
  try {
    const t = sessionStorage.getItem(CHAVE_NOVO + id);
    return t ? (JSON.parse(t) as Orcamento) : null;
  } catch { return null; }
}
export function descartarNovo(id: string) {
  novos.delete(id);
  try { sessionStorage.removeItem(CHAVE_NOVO + id); } catch { /* nada */ }
}

export async function abrirOrcamento(id: string): Promise<{ orcamento: Orcamento; transicoes: string[]; podeAprovar?: boolean; exclusao?: Exclusao; offline: boolean; naoGravado?: boolean } | null> {
  const novo = lerNovo(id);
  if (novo) return { orcamento: novo, transicoes: [], offline: false, naoGravado: true };
  const local = await ler<Orcamento>('orcamentos', id);
  if (local?.pendente) return { orcamento: local, transicoes: [], offline: false };
  try {
    const r = await chamar<{ orcamento: Orcamento; transicoes: string[]; podeAprovar?: boolean; exclusao?: Exclusao }>(`/api/orcamentos/${id}`);
    await gravar('orcamentos', r.orcamento);
    return { ...r, offline: false };
  } catch (e) {
    if (!semRede(e)) {
      // Excluído em outro aparelho (ou pela rotina de 6 meses): tira a cópia daqui também.
      if ((e as ErroApi).status === 404) { if (local) await apagar('orcamentos', id); return null; }
      throw e;
    }
    return local ? { orcamento: local, transicoes: [], offline: true } : null;
  }
}

export type ResumoLista = {
  id: string; codigo: string | null; versao: number | null; status: string; titulo: string | null; clienteNome: string;
  vendedorNome?: string; total: string | null; semaforo: string | null; atualizadoEm: string | null; qtdItens: number; pendente?: boolean;
  motivoPerda?: string | null;
  /** Marcado como quente (prestes a fechar), só amarelos. */
  quente?: boolean;
  /** Pedido do projeto (depois de aprovado) e as datas que dizem a etapa. */
  pedidoId?: string | null; pedidoNumero?: string | null; pedidoStatus?: string | null;
  previsaoEntrega?: string | null; instalacaoAgendada?: string | null; instalacaoRealizada?: string | null;
  /** Bolinha da lista (Gabriel, 30/11/2026). */
  situacao: Situacao; etapa: EtapaPedido | null; ordem: number; arquivado: boolean;
};

/** Marca ou desmarca "quente" (precisa de internet; o servidor confere a permissão). */
export async function marcarQuente(id: string, quente: boolean): Promise<void> {
  try {
    await chamar(`/api/orcamentos/${id}/quente`, 'POST', { quente });
  } catch (e) {
    if (semRede(e)) throw new Error('Sem internet: marcar como quente precisa de conexão.');
    throw e;
  }
}

/**
 * Lista do mais importante para o menos importante (Não enviado, Aguardando retorno, Pedido
 * fechado; Não fechou fica arquivado). Sem internet, a mesma regra roda com o que está no aparelho.
 */
export async function listar(q: string, filtro: FiltroSituacao): Promise<{ orcamentos: ResumoLista[]; offline: boolean }> {
  const locais = (await todos<Orcamento>('orcamentos'));
  const resumo = (o: Orcamento): ResumoLista => ({
    id: o.id, codigo: o.codigo ?? null, versao: o.versao ?? null, status: o.status, titulo: o.titulo, clienteNome: o.clienteNome,
    total: o.totais?.total ?? null, semaforo: o.totais?.semaforo ?? null, atualizadoEm: o.atualizadoEm, qtdItens: o.itens.length, pendente: o.pendente,
    motivoPerda: o.motivoPerda ?? null, pedidoId: o.pedidoId ?? null, pedidoNumero: o.pedidoNumero ?? null,
    ...situacaoOrcamento({ status: o.status, pedidoId: o.pedidoId }),
  });
  const ordenar = (l: ResumoLista[]) => ordenarPorImportancia(l.filter((o) => passaNoFiltro(o, filtro)));
  try {
    const p = new URLSearchParams({ ...(q ? { q } : {}), situacao: filtro });
    const { orcamentos } = await chamar<{ orcamentos: ResumoLista[] }>(`/api/orcamentos?${p}`);
    const termo = q.toLowerCase();
    const pend = locais.filter((o) => o.pendente && !orcamentos.some((x) => x.id === o.id)
      && (!termo || `${o.clienteNome} ${o.codigo ?? ''} ${o.titulo ?? ''}`.toLowerCase().includes(termo))).map(resumo);
    return { orcamentos: ordenar([...pend, ...orcamentos.map((o) => ({ ...o, pendente: locais.find((l) => l.id === o.id)?.pendente }))]), offline: false };
  } catch (e) {
    if (!semRede(e)) throw e;
    const termo = q.toLowerCase();
    // Só a versão mais nova de cada projeto
    const porGrupo = new Map<string, Orcamento>();
    for (const o of locais) {
      const g = o.grupoId ?? o.id;
      const a = porGrupo.get(g);
      if (!a || (o.versao ?? 0) > (a.versao ?? 0)) porGrupo.set(g, o);
    }
    const filtrados = [...porGrupo.values()].filter((o) => !termo || `${o.clienteNome} ${o.codigo ?? ''} ${o.titulo ?? ''}`.toLowerCase().includes(termo));
    return { orcamentos: ordenar(filtrados.map(resumo)), offline: true };
  }
}

/** Exclui no servidor (a regra vale lá) e tira do aparelho todas as versões do projeto. */
export async function excluirOrcamento(o: Pick<Orcamento, 'id' | 'grupoId'>, senha?: string): Promise<{ codigo: string; pedidoNumero: string | null }> {
  let r: { codigo: string; pedidoNumero: string | null };
  try {
    r = await chamar(`/api/orcamentos/${o.id}`, 'DELETE', senha ? { senha } : {});
  } catch (e) {
    if (semRede(e)) throw new Error('Sem internet: excluir precisa de conexão.');
    throw e;
  }
  const grupo = o.grupoId ?? o.id;
  for (const l of await todos<Orcamento>('orcamentos')) {
    if (l.id === o.id || (l.grupoId ?? l.id) === grupo) await apagar('orcamentos', l.id);
  }
  return r;
}
