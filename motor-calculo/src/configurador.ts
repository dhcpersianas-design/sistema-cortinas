/**
 * Configurador de orçamento (especificação v1.1, seções 1, 3 e 11.1).
 * Funções puras, usadas pela API (oficial) e pelo app offline (provisório):
 *  - calcularItem: explode o item pelo motor e aplica os ajustes manuais do vendedor
 *    (trocar, incluir, remover componente ou mudar quantidade), na ordem em que foram feitos.
 *  - totalizarOrcamento: desconto (% ou R$), rateio proporcional ao valor de venda,
 *    taxa de pagamento, imposto e comissão -> margem LÍQUIDA e semáforo 45/35.
 *  - descricaoComercial: o texto limpo que vai para o PDF do cliente.
 */
import { nomeBaseTecido } from './cadastro.js';
import { alertasDisponibilidade } from './disponibilidade.js';
import { alertasCores, nomeCorDoItem, skusComEscolhaDeCor } from './cores.js';
import { Decimal, d, dinheiro, ErroEntrada, ZERO, type Numerico } from './decimal.js';
import { componente, margemPct } from './comum.js';
import { calcularCortina, SKUS_CORTINA_PADRAO, type EntradaCortina } from './cortina.js';
import { calcularPersiana, medidaProducao, ehCaixaBox, SKUS_PERSIANA_PADRAO, type EntradaPersiana } from './persiana.js';
import { adicionaisAplicados, bandoIncluso, rotuloBando } from './linha-persiana.js';
import { semaforoMargem, LIMITES_SEMAFORO_PADRAO, type CorSemaforo, type LimitesSemaforo } from './precificacao.js';
import type { Alerta, Catalogo, ComponenteCalculado, Produto, ResultadoCalculo } from './tipos.js';

export type EntradaItem =
  | { tipo: 'CORTINA'; entrada: EntradaCortina }
  | { tipo: 'PERSIANA'; entrada: EntradaPersiana }
  | { tipo: 'SERVICO'; entrada: EntradaServico };

/**
 * Item só de serviço, sem produto (pedido do Gabriel, 27/11/2026): ex.: instalar ou consertar
 * a persiana que o cliente já tem. Cada linha é um produto do catálogo (normalmente da
 * categoria Serviços) com a quantidade.
 */
export interface EntradaServico {
  /**
   * `valor`: preço de 1 unidade digitado pelo vendedor, só para serviço "a combinar"
   * (metadata.valor_a_combinar: taxa de retorno, andaime, ajudante...). Custo 0: o Gabriel instala (28/11/2026).
   */
  servicos: { sku: string; quantidade: Numerico; valor?: Numerico }[];
  /** Texto para o cliente (ex.: "Instalação de 3 persianas do cliente"). Vazio = nomes dos serviços. */
  descricao?: string;
}

export function calcularServico(e: EntradaServico, catalogo: Catalogo): ResultadoCalculo {
  if (!e.servicos?.length) throw new ErroEntrada('Escolha pelo menos um serviço.');
  const vistos = new Set<string>();
  const comps = e.servicos.map((s) => {
    if (vistos.has(s.sku)) throw new ErroEntrada(`${s.sku} aparece duas vezes: some as quantidades numa linha só.`);
    vistos.add(s.sku);
    const p = catalogo.obter(s.sku);
    const q = quantidadeValida(s.sku, p.unidade, s.quantidade);
    if (p.metadata?.['valor_a_combinar'] === true) {
      const v = s.valor == null || String(s.valor).trim() === '' ? null : d(s.valor);
      if (!v || !v.isFinite() || v.lte(0)) throw new ErroEntrada(`${p.nome}: é valor a combinar, digite o valor.`);
      const combinado = { ...p, precoVendaUnitario: v.toFixed(2), custoUnitario: '0.0000' };
      return componente(combinado, q, `serviço a combinar: ${q.toString()} ${p.unidade} x R$ ${v.toFixed(2)}`);
    }
    return componente(p, q, `serviço: ${q.toString()} ${p.unidade}`);
  });
  const custo = comps.reduce((t, c) => t.plus(c.custoTotal), ZERO);
  const venda = comps.reduce((t, c) => t.plus(c.precoTotal), ZERO);
  return {
    tipo: 'SERVICO', componentes: comps, custoTotalItem: custo, vendaTotalItem: venda,
    lucroBrutoItem: venda.minus(custo), margemBrutaPct: margemPct(venda.minus(custo), venda),
    alertas: [], warnings: [], especificacaoTecnica: { servicos: e.servicos.map((s) => s.sku), descricao: e.descricao ?? null },
  };
}

/** Ajuste manual sobre a explosão do motor (regra de ouro 3: com auditoria). */
export type Ajuste =
  | { tipo: 'QUANTIDADE'; sku: string; quantidade: Numerico; motivo?: string }
  | { tipo: 'REMOVER'; sku: string; motivo?: string }
  | { tipo: 'ADICIONAR'; sku: string; quantidade: Numerico; motivo?: string }
  | { tipo: 'SUBSTITUIR'; sku: string; novoSku: string; motivo?: string };

export interface ComponenteItem extends ComponenteCalculado {
  /** Quantidade que o motor calculou (null quando o componente foi incluído à mão). */
  quantidadeCalculada: Decimal | null;
  /** Quantidade digitada pelo vendedor (null = vale a do motor). */
  quantidadeOverride: Decimal | null;
  origem: 'MOTOR' | 'MANUAL';
}

export interface ResultadoItem {
  tipo: 'CORTINA' | 'PERSIANA' | 'SERVICO';
  componentes: ComponenteItem[];
  custoTotal: Decimal;
  vendaTotal: Decimal;
  alertas: Alerta[];
  especificacaoTecnica: Record<string, unknown>;
  larguraProducao: Decimal;
  alturaProducao: Decimal;
  larguraBruta: Decimal | null;
  alturaBruta: Decimal | null;
  /** O motor puro, antes dos ajustes. */
  motor: ResultadoCalculo;
}

const QTD_INTEIRA = new Set(['UN', 'PC']);

function quantidadeValida(sku: string, unidade: string, q: Numerico): Decimal {
  const v = d(q);
  if (v.lte(0)) throw new ErroEntrada(`Quantidade de ${sku} deve ser maior que zero (para tirar o componente, use remover).`);
  if (QTD_INTEIRA.has(unidade) && !v.isInteger()) throw new ErroEntrada(`${sku} é vendido em ${unidade}: use quantidade inteira.`);
  return v.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Recalcula a linha com a nova quantidade (mesmos unitários do snapshot). */
function comQuantidade(c: ComponenteItem, q: Decimal, override: boolean): ComponenteItem {
  return {
    ...c,
    quantidade: q,
    quantidadeOverride: override ? q : null,
    custoTotal: dinheiro(q.mul(c.custoUnitario)),
    precoTotal: dinheiro(q.mul(c.precoUnitario)),
  };
}

export function aplicarAjustes(base: ComponenteCalculado[], ajustes: Ajuste[], catalogo: Catalogo): ComponenteItem[] {
  let lista: ComponenteItem[] = base.map((c) => ({ ...c, quantidadeCalculada: c.quantidade, quantidadeOverride: null, origem: 'MOTOR' }));
  const achar = (sku: string) => {
    const i = lista.findIndex((c) => c.sku === sku);
    if (i < 0) throw new ErroEntrada(`Ajuste manual: o componente ${sku} não está mais neste item. Refaça o ajuste.`);
    return i;
  };
  for (const a of ajustes) {
    if (a.tipo === 'QUANTIDADE') {
      const i = achar(a.sku);
      const c = lista[i]!;
      lista[i] = comQuantidade(c, quantidadeValida(a.sku, c.unidade, a.quantidade), true);
    } else if (a.tipo === 'REMOVER') {
      lista.splice(achar(a.sku), 1);
    } else if (a.tipo === 'ADICIONAR') {
      if (lista.some((c) => c.sku === a.sku)) throw new ErroEntrada(`${a.sku} já está no item: altere a quantidade em vez de incluir de novo.`);
      const p = catalogo.obter(a.sku);
      const q = quantidadeValida(a.sku, p.unidade, a.quantidade);
      lista.push({ ...componente(p, q, `incluído manualmente: ${q.toString()} ${p.unidade}`), quantidadeCalculada: null, quantidadeOverride: q, origem: 'MANUAL' });
    } else if (a.tipo === 'SUBSTITUIR') {
      const i = achar(a.sku);
      const c = lista[i]!;
      if (a.novoSku === a.sku) continue;
      if (lista.some((x) => x.sku === a.novoSku)) throw new ErroEntrada(`${a.novoSku} já está no item.`);
      const p = catalogo.obter(a.novoSku);
      if (p.unidade !== c.unidade) throw new ErroEntrada(`Troca de ${a.sku} (${c.unidade}) por ${a.novoSku} (${p.unidade}): a unidade precisa ser a mesma.`);
      const novo = componente(p, c.quantidade, `${c.formulaLog} | trocado de ${a.sku}`);
      lista[i] = { ...novo, quantidadeCalculada: c.quantidadeCalculada, quantidadeOverride: c.quantidadeOverride, origem: 'MANUAL' };
    } else {
      throw new ErroEntrada('Tipo de ajuste desconhecido.');
    }
  }
  return lista;
}

type SkuTroca = Extract<Ajuste, { tipo: 'SUBSTITUIR' }>;

function calcularMotor(item: EntradaItem, catalogo: Catalogo): ResultadoCalculo {
  if (item.tipo === 'CORTINA') return calcularCortina(item.entrada, catalogo);
  if (item.tipo === 'PERSIANA') return calcularPersiana(item.entrada, catalogo);
  return calcularServico(item.entrada, catalogo);
}

/** Troca `de` por `para` nos campos da entrada que guardam SKU. Devolve a entrada nova e se algo mudou. */
function trocarSkuNaEntrada(item: EntradaItem, de: string, para: string): { item: EntradaItem; mudou: boolean } {
  let mudou = false;
  const t = (v: unknown): any => { if (v === de) { mudou = true; return para; } return v; };
  const trocarMapa = (m: Record<string, unknown> | undefined) => m && Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'string' ? t(v) : v]));
  const cores = (c: Record<string, string> | undefined) => {
    if (!c || !(de in c) || para in c) return c;
    const { [de]: cor, ...resto } = c;
    return { ...resto, [para]: cor! };
  };
  if (item.tipo === 'CORTINA') {
    const e = item.entrada;
    const nova: EntradaCortina = {
      ...e,
      tecido: { ...e.tecido, sku: t(e.tecido.sku) },
      ...(e.forro ? { forro: { ...e.forro, sku: t(e.forro.sku) } } : {}),
      ...(e.skus ? { skus: trocarMapa(e.skus as Record<string, unknown>) as EntradaCortina['skus'] } : {}),
      ...(e.trilhoMotorizado ? { trilhoMotorizado: t(e.trilhoMotorizado) } : {}),
      ...(e.trilhoMotorizadoForro ? { trilhoMotorizadoForro: t(e.trilhoMotorizadoForro) } : {}),
      ...(e.tipoBarra ? { tipoBarra: t(e.tipoBarra) } : {}),
      ...(e.modelo ? { modelo: {
        ...e.modelo,
        acessorios: e.modelo.acessorios.map((a) => ({ ...a, sku: t(a.sku) })),
        ...(e.modelo.maoObra ? { maoObra: t(e.modelo.maoObra) } : {}),
        ...(e.modelo.instalacao ? { instalacao: t(e.modelo.instalacao) } : {}),
      } } : {}),
    };
    if (!mudou) {
      // SKU auxiliar padrão do motor (ex.: deslizante, instalação) que a entrada não traz: passa a ser o escolhido.
      const chave = (Object.keys(SKUS_CORTINA_PADRAO) as (keyof typeof SKUS_CORTINA_PADRAO)[]).find((k) => SKUS_CORTINA_PADRAO[k] === de && !(e.skus && k in e.skus));
      if (chave) { mudou = true; nova.skus = { ...(e.skus ?? {}), [chave]: para }; }
    }
    if (e.cores && mudou) nova.cores = cores(e.cores);
    return { item: { tipo: 'CORTINA', entrada: nova }, mudou };
  }
  if (item.tipo === 'PERSIANA') {
    const e = item.entrada;
    const nova: EntradaPersiana = {
      ...e,
      sku: t(e.sku),
      ...(e.skuBando ? { skuBando: t(e.skuBando) } : {}),
      ...(e.skus ? { skus: trocarMapa(e.skus as Record<string, unknown>) as EntradaPersiana['skus'] } : {}),
    };
    if (!mudou) {
      const chave = (Object.keys(SKUS_PERSIANA_PADRAO) as (keyof typeof SKUS_PERSIANA_PADRAO)[]).find((k) => SKUS_PERSIANA_PADRAO[k] === de && !(e.skus && k in e.skus));
      if (chave) { mudou = true; nova.skus = { ...(e.skus ?? {}), [chave]: para }; }
    }
    if (e.cores && mudou) nova.cores = cores(e.cores);
    return { item: { tipo: 'PERSIANA', entrada: nova }, mudou };
  }
  return { item, mudou: false };
}

/**
 * Regra geral (Gabriel, 14/12/2026): trocar um componente refaz o cálculo com as regras do produto NOVO
 * (largura do rolo, corte, barra, faixa de preço, alertas). A troca entra na entrada ANTES do motor; a troca que
 * não corresponde a nenhum campo da entrada continua valendo depois do cálculo (comportamento antigo).
 */
function aplicarTrocasAntes(item: EntradaItem, ajustes: Ajuste[], catalogo: Catalogo): { item: EntradaItem; ajustes: Ajuste[]; motor: ResultadoCalculo | null } {
  if (item.tipo === 'SERVICO' || !ajustes.some((a) => a.tipo === 'SUBSTITUIR')) return { item, ajustes, motor: null };
  let atual: EntradaItem = item;
  let motor = calcularMotor(atual, catalogo);
  let restantes = [...ajustes];
  for (let k = 0; k < restantes.length; k++) {
    const a = restantes[k]!;
    if (a.tipo !== 'SUBSTITUIR' || a.novoSku === a.sku) continue;
    const c = motor.componentes.find((x) => x.sku === a.sku);
    if (!c || motor.componentes.some((x) => x.sku === a.novoSku)) continue; // erro como antes, em aplicarAjustes
    const p = catalogo.obter(a.novoSku);
    if (p.unidade !== c.unidade) continue; // erro de unidade como antes
    const r = trocarSkuNaEntrada(atual, a.sku, a.novoSku);
    if (!r.mudou) continue;
    let novoMotor: ResultadoCalculo;
    try { novoMotor = calcularMotor(r.item, catalogo); } catch { continue; }
    atual = r.item;
    motor = novoMotor;
    // a troca foi absorvida pelo motor; ajustes seguintes (quantidade etc.) passam a falar do SKU novo
    restantes = restantes
      .filter((_, i) => i !== k)
      .map((x) => ('sku' in x && x.sku === a.sku ? ({ ...x, sku: a.novoSku } as Ajuste) : x));
    k = -1;
  }
  return { item: atual, ajustes: restantes, motor };
}

/** Explode o item pelo motor e aplica os ajustes manuais. */
export function calcularItem(itemOriginal: EntradaItem, ajustesOriginais: Ajuste[], catalogo: Catalogo): ResultadoItem {
  const pre = aplicarTrocasAntes(itemOriginal, ajustesOriginais, catalogo);
  const item = pre.item;
  const ajustes = pre.ajustes;
  let motor: ResultadoCalculo;
  let larguraProducao: Decimal, alturaProducao: Decimal;
  let larguraBruta: Decimal | null = null, alturaBruta: Decimal | null = null;
  if (item.tipo === 'CORTINA') {
    motor = pre.motor ?? calcularCortina(item.entrada, catalogo);
    larguraProducao = d(item.entrada.larguraTrilho);
    alturaProducao = d(item.entrada.alturaPronta);
  } else if (item.tipo === 'PERSIANA') {
    motor = pre.motor ?? calcularPersiana(item.entrada, catalogo);
    const m = medidaProducao(item.entrada.medida, { caixaBox: ehCaixaBox(catalogo.obter(item.entrada.sku)) });
    larguraProducao = m.largura;
    alturaProducao = m.altura;
    if (m.vaoBruto) { larguraBruta = d(m.vaoBruto.largura); alturaBruta = d(m.vaoBruto.altura); }
  } else if (item.tipo === 'SERVICO') {
    motor = calcularServico(item.entrada, catalogo);
    larguraProducao = ZERO;
    alturaProducao = ZERO;
  } else {
    throw new ErroEntrada('Tipo de item inválido (use CORTINA, PERSIANA ou SERVICO).');
  }
  // Cor escolhida vai na descrição do componente (compra, produção e pedido mostram a cor).
  const cores = item.tipo === 'SERVICO' ? new Map<string, string>() : new Map(skusComEscolhaDeCor(item.tipo, item.entrada)
    .map((sku) => [sku, nomeCorDoItem(item.entrada, sku, catalogo)] as const).filter((x): x is [string, string] => Boolean(x[1])));
  const componentes = aplicarAjustes(motor.componentes, ajustes, catalogo)
    .map((c) => {
      if (!cores.has(c.sku)) return c;
      // A descrição do componente cabe em 160 caracteres no banco: a cor nunca é cortada.
      const sufixo = ` · Cor: ${cores.get(c.sku)}`;
      return { ...c, descricao: `${c.descricao.slice(0, 160 - sufixo.length)}${sufixo}` };
    });
  if (componentes.length === 0) throw new ErroEntrada('O item ficou sem componentes.');
  return {
    tipo: item.tipo,
    componentes,
    custoTotal: componentes.reduce((s, c) => s.plus(c.custoTotal), ZERO),
    vendaTotal: componentes.reduce((s, c) => s.plus(c.precoTotal), ZERO),
    // Em falta / fora de linha / sob consulta: avisa o vendedor (nunca vai para o PDF).
    alertas: [...motor.alertas, ...alertasDisponibilidade(componentes.map((c) => c.sku), catalogo),
      ...(item.tipo === 'SERVICO' ? [] : alertasCores(item.tipo, item.entrada, catalogo))],
    especificacaoTecnica: motor.especificacaoTecnica,
    larguraProducao, alturaProducao, larguraBruta, alturaBruta,
    motor,
  };
}

/** Título no formato automático da cortina (texto digitado à mão pelo vendedor não se encaixa e é mantido). */
const TITULO_CORTINA_AUTOMATICO = /^Cortina (Wave|Prega macho|Franzida)( motorizada)? em .+ \([\d.,]+ m x [\d.,]+ m\)$/;

/**
 * Título do item depois de salvar: vazio ou automático é refeito com o tecido/forro que estão nos componentes
 * (inclusive os trocados); título escrito à mão pelo vendedor fica como está.
 */
export function atualizarDescricaoComercial(atual: string | null | undefined, item: EntradaItem, catalogo: Catalogo, ajustes: Ajuste[] = []): string {
  const texto = (atual ?? '').trim();
  if (texto && !(item.tipo === 'CORTINA' && TITULO_CORTINA_AUTOMATICO.test(texto))) return texto;
  return descricaoComercial(item, catalogo, ajustes);
}

const br = (x: Numerico) => d(x).toFixed(2).replace('.', ',');

/**
 * "Cortina Wave em Linho Sintetico Gaze c/ forro Forro Microfibra 80% (3,00 m x 2,60 m)".
 * Com `ajustes`, o tecido e o forro trocados na tela do item (SUBSTITUIR) entram no nome; o resto do texto não muda.
 */
export function descricaoComercial(item: EntradaItem, catalogo: Catalogo, ajustes: Ajuste[] = []): string {
  if (item.tipo === 'CORTINA') {
    const e = item.entrada;
    const conf = { WAVE: 'Wave', PREGA: 'Prega macho', FRANZIDO: 'Franzida' }[e.confeccao] ?? e.confeccao;
    // Segue a cadeia de trocas (A->B->C) para achar o produto que de fato está nos componentes.
    const trocas = new Map<string, string>();
    for (const a of ajustes) if (a.tipo === 'SUBSTITUIR' && a.sku && a.novoSku) trocas.set(a.sku, a.novoSku);
    const atual = (sku: string) => { let x = sku; for (let n = 0; n < 10 && trocas.has(x); n++) x = trocas.get(x)!; return x; };
    // Para o cliente, sem a largura do rolo que fica no fim do nome do tecido (" - 3,00 MT").
    const naCor = (sku: string) => { const c = nomeCorDoItem(e, sku, catalogo); return c ? ` na cor ${c}` : ''; };
    const nomeDe = (sku: string) => { const novo = atual(sku); return `${nomeBaseTecido(catalogo.obter(novo).nome)}${naCor(novo)}`; };
    const forro = e.forro ? ` c/ forro ${nomeDe(e.forro.sku)}` : '';
    const tecido = nomeDe(e.tecido.sku);
    if (e.trilhoMotorizado) return `Cortina ${conf} motorizada em ${tecido}${forro} (${br(e.larguraTrilho)} m x ${br(e.alturaPronta)} m)`;
    return `Cortina ${conf} em ${tecido}${forro} (${br(e.larguraTrilho)} m x ${br(e.alturaPronta)} m)`;
  }
  if (item.tipo === 'SERVICO') {
    const t = item.entrada.descricao?.trim();
    if (t) return t;
    return item.entrada.servicos.map((s) => {
      const q = d(s.quantidade);
      return `${catalogo.obter(s.sku).nome}${q.eq(1) ? '' : ` (${br(q).replace(/,00$/, '')})`}`;
    }).join(' + ');
  }
  const e = item.entrada;
  const p = catalogo.obter(e.sku);
  const m = medidaProducao(e.medida, { caixaBox: ehCaixaBox(p) });
  const doCliente = adicionaisAplicados(p, e.adicionais, { larguraPeca: m.largura.div(e.numPecas ?? 1), motorizado: e.acionamento === 'MOTORIZADO', modelo: e.modeloAcionamento })
    .map((a) => a.descricao).filter((x): x is string => !!x);
  const extras = [...doCliente, e.acionamento === 'MOTORIZADO' ? 'motorizada' : null, e.possuiBando && !bandoIncluso(p) ? `c/ ${rotuloBando(p).toLowerCase()}` : null].filter(Boolean).join(', ');
  const cor = nomeCorDoItem(e, e.sku, catalogo);
  return `${p.nome}${cor ? ` na cor ${cor}` : ''}${extras ? `, ${extras}` : ''} (${br(m.largura)} m x ${br(m.altura)} m)`;
}

// ------------------------------------------------------------------ totais e rateio

export interface LinhaParaRateio {
  id: string;
  vendaTotal: Numerico;
  componentes: { id: string; precoTotal: Numerico }[];
}

/**
 * Rateio do desconto (11.1 item 4): proporcional ao valor de venda de cada item e, dentro
 * do item, de cada componente. Arredondado em centavos; a sobra vai para o de maior valor.
 */
export function ratear<T extends { id: string; valor: Decimal }>(linhas: T[], total: Decimal): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  const soma = linhas.reduce((s, l) => s.plus(l.valor), ZERO);
  if (linhas.length === 0) return out;
  if (soma.isZero()) { linhas.forEach((l) => out.set(l.id, ZERO)); return out; }
  let distribuido = ZERO;
  for (const l of linhas) {
    const parte = total.mul(l.valor).div(soma).toDecimalPlaces(2, Decimal.ROUND_DOWN);
    out.set(l.id, parte);
    distribuido = distribuido.plus(parte);
  }
  const maior = linhas.reduce((a, b) => (b.valor.gt(a.valor) ? b : a));
  out.set(maior.id, out.get(maior.id)!.plus(total.minus(distribuido)));
  return out;
}

export function ratearDesconto(itens: LinhaParaRateio[], desconto: Numerico) {
  const total = d(desconto);
  const porItem = ratear(itens.map((i) => ({ id: i.id, valor: d(i.vendaTotal) })), total);
  return itens.map((i) => {
    const descItem = porItem.get(i.id) ?? ZERO;
    const porComp = ratear(i.componentes.map((c) => ({ id: c.id, valor: d(c.precoTotal) })), descItem);
    return {
      id: i.id,
      descontoRateado: descItem,
      vendaLiquida: d(i.vendaTotal).minus(descItem),
      componentes: i.componentes.map((c) => {
        const dc = porComp.get(c.id) ?? ZERO;
        return { id: c.id, descontoRateado: dc, precoTotalLiquido: d(c.precoTotal).minus(dc) };
      }),
    };
  });
}

export interface CondicoesOrcamento {
  /** Desconto em % do subtotal ou em R$. */
  descontoTipo: 'PERCENTUAL' | 'VALOR';
  descontoValor: Numerico;
  acrescimo?: Numerico;
}

export interface ParametrosMargem {
  /** Taxa da forma de pagamento (MDR + antecipação), em %. */
  taxaPagamentoPct?: Numerico;
  /** ALIQUOTA_IMPOSTO_VENDA_PCT (MEI: 0). */
  aliquotaImpostoPct?: Numerico;
  /** Comissão do vendedor, em %. */
  comissaoPct?: Numerico;
  limites?: LimitesSemaforo;
}

export interface TotaisOrcamento {
  subtotal: Decimal;
  descontoValor: Decimal;
  descontoPct: Decimal;
  acrescimo: Decimal;
  total: Decimal;
  custoTotal: Decimal;
  lucroBruto: Decimal;
  margemBrutaPct: Decimal;
  taxaPagamento: Decimal;
  imposto: Decimal;
  comissao: Decimal;
  lucroLiquido: Decimal;
  /** Margem líquida (após taxa, imposto e comissão): é a que vale para o semáforo (11.1 item 3). */
  margemLiquidaPct: Decimal;
  semaforo: CorSemaforo;
}

export function totalizarOrcamento(
  itens: { vendaTotal: Numerico; custoTotal: Numerico }[],
  cond: CondicoesOrcamento,
  p: ParametrosMargem = {},
): TotaisOrcamento {
  const subtotal = itens.reduce((s, i) => s.plus(d(i.vendaTotal)), ZERO);
  const custoTotal = itens.reduce((s, i) => s.plus(d(i.custoTotal)), ZERO);
  const v = d(cond.descontoValor || 0);
  if (v.lt(0)) throw new ErroEntrada('Desconto não pode ser negativo.');
  let descontoValor: Decimal;
  if (cond.descontoTipo === 'PERCENTUAL') {
    if (v.gt(100)) throw new ErroEntrada('Desconto acima de 100%.');
    descontoValor = dinheiro(subtotal.mul(v).div(100));
  } else {
    descontoValor = dinheiro(v);
  }
  if (descontoValor.gt(subtotal)) throw new ErroEntrada('Desconto maior que o valor do orçamento.');
  const descontoPct = subtotal.isZero() ? ZERO : descontoValor.div(subtotal).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const acrescimo = dinheiro(d(cond.acrescimo || 0));
  if (acrescimo.lt(0)) throw new ErroEntrada('Acréscimo não pode ser negativo.');
  const total = subtotal.minus(descontoValor).plus(acrescimo);
  const pct = (x: Numerico | undefined) => dinheiro(total.mul(d(x ?? 0)).div(100));
  const taxaPagamento = pct(p.taxaPagamentoPct);
  const imposto = pct(p.aliquotaImpostoPct);
  const comissao = pct(p.comissaoPct);
  const lucroBruto = total.minus(custoTotal);
  const lucroLiquido = lucroBruto.minus(taxaPagamento).minus(imposto).minus(comissao);
  const margemLiquidaPct = margemPct(lucroLiquido, total);
  return {
    subtotal, descontoValor, descontoPct, acrescimo, total, custoTotal,
    lucroBruto, margemBrutaPct: margemPct(lucroBruto, total),
    taxaPagamento, imposto, comissao, lucroLiquido, margemLiquidaPct,
    // Orçamento sem itens (recém-aberto) não tem margem para avaliar: nada de vermelho nem liberação.
    semaforo: subtotal.isZero() && total.isZero() ? 'VERDE' : semaforoMargem(margemLiquidaPct, p.limites ?? LIMITES_SEMAFORO_PADRAO).cor,
  };
}

/**
 * O desconto do orçamento vale só no PIX à vista (Gabriel, 27/11/2026). Forma "a combinar" (vazia)
 * mostra o preço do PIX. Cartão, débito, boleto e dinheiro pagam o valor cheio.
 */
export function descontoValeNaForma(forma: string | null | undefined): boolean {
  return !forma || forma === 'PIX';
}

/** Regra do cartão de crédito (tabela Visa/Master) para montar as parcelas no aparelho. */
export interface RegraCartao {
  /** Até quantas parcelas é "sem juros" (a loja paga a taxa). */
  semJuros: number;
  /** Até quantas parcelas sem juros nos orçamentos da tabela comercial antiga (3). */
  semJurosAntiga?: number;
  /** REPASSAR_TAXA_CARTAO ligado: acima do "sem juros" a taxa vai embutida no valor. */
  repassa: boolean;
  /** Taxa total (MDR + antecipação, %) por número de parcelas: 1 = crédito à vista. */
  taxas: Record<string, string>;
  /** Mesma tabela para o link de pagamento (InfinitePay, todas as bandeiras). */
  taxasLink?: Record<string, string>;
}
export interface OpcaoParcela { parcelas: number; semJuros: boolean; valorParcela: string; total: string }

/**
 * Parcelas do crédito sobre o valor cheio (Gabriel, 28/11/2026): até `semJuros` o cliente paga o
 * valor cheio dividido; acima, a taxa vai embutida (mesma conta da API: valor / (1 - taxa), para cima).
 * O cliente vê só o valor da parcela, nunca a taxa.
 */
export function opcoesParcelas(valorCheio: Numerico, regra: RegraCartao, de = 2, ate = 12): OpcaoParcela[] {
  const v = d(valorCheio);
  const r: OpcaoParcela[] = [];
  if (v.lte(0)) return r;
  for (let n = de; n <= ate; n++) {
    const embute = regra.repassa && n > regra.semJuros;
    const pct = d(regra.taxas[String(n)] ?? '0');
    const total = embute ? valorComRepasse(v, pct) : dinheiro(v);
    r.push({ parcelas: n, semJuros: !embute, total: total.toFixed(2), valorParcela: total.div(n).toDecimalPlaces(2, Decimal.ROUND_UP).toFixed(2) });
  }
  return r;
}

/**
 * Taxa da financeira repassada ao cliente (Gabriel, 01/12/2026): o cliente paga valor / (1 - taxa), para
 * a loja receber o valor cheio. Arredonda ao centavo mais próximo, igual ao simulador da InfinitePay
 * (R$ 1.000,00 em 12x com 12,40% = R$ 1.141,55).
 */
export function valorComRepasse(valor: Numerico, taxaPct: Numerico): Decimal {
  const t = d(taxaPct);
  if (t.lte(0)) return dinheiro(d(valor));
  if (t.gte(100)) throw new ErroEntrada('Taxa do cartão precisa ser menor que 100%.');
  return d(valor).div(d(1).minus(t.div(100))).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Desconto do PIX (Gabriel, 01/12/2026): sempre o máximo que mantém a margem saudável (`alvoPct`, a
 * margem verde), limitado ao desconto máximo do vendedor quando houver. `pPix` são os parâmetros do
 * PIX (sem taxa de cartão). Se o vendedor digitou um desconto maior (com a senha do administrador
 * quando precisa), vale o maior dos dois.
 */
export function descontoPixAutomatico(
  itens: { vendaTotal: Numerico; custoTotal: Numerico }[],
  acrescimo: Numerico,
  pPix: ParametrosMargem,
  alvoPct: Numerico,
  vendedorMaxPct?: Numerico | null,
): Decimal {
  const teto = tetoDesconto(itens, acrescimo, pPix, alvoPct).valor;
  if (vendedorMaxPct == null) return teto;
  const subtotal = itens.reduce((s, i) => s.plus(d(i.vendaTotal)), ZERO);
  const limite = subtotal.mul(d(vendedorMaxPct)).div(100).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  return Decimal.min(teto, limite);
}

/** Desconto que vale no PIX: o automático ou o digitado pelo vendedor, o que for maior. */
export function descontoPixEfetivo(automatico: Numerico, informado: Numerico): Decimal {
  return dinheiro(Decimal.max(d(automatico), d(informado || 0)));
}

/**
 * Desconto do PIX da tabela comercial nova (Gabriel, 04/12/2026): 5% padrão, aplicado no envio do
 * orçamento; 7% (empata com a taxa do cartão) é o teto de RENEGOCIAÇÃO que o vendedor libera sozinho;
 * acima de 7% só com a senha do administrador (Gabriel, 08/12/2026). Incide apenas em produtos e confecção: a instalação (SKU INS-) fica integral.
 */
export const PIX_DESCONTO_PADRAO_PCT = '5';
export const PIX_DESCONTO_RENEGOCIACAO_PCT = '7';
export const PIX_DESCONTO_TETO_PCT = '7';

/** Serviço de instalação (INS-001...): fica fora do desconto do PIX. */
export function ehSkuInstalacao(sku: string | null | undefined): boolean {
  return /^INS-/i.test(sku ?? '');
}

/** Base do desconto do PIX: venda dos componentes que NÃO são instalação (produtos e confecção). */
export function baseDescontoPix(itens: { vendaTotal: Numerico; componentes?: { sku: string; precoTotal: Numerico }[] }[]): Decimal {
  return itens.reduce((s, i) => {
    if (!i.componentes) return s.plus(d(i.vendaTotal));
    return s.plus(i.componentes.filter((c) => !ehSkuInstalacao(c.sku)).reduce((t, c) => t.plus(d(c.precoTotal)), ZERO));
  }, ZERO);
}

export interface DescontoPixFixo { padrao: Decimal; teto: Decimal; efetivo: Decimal; /** efetivo em % da base (2 casas) */ pctBase: Decimal }
/**
 * Desconto do PIX fixo: o padrão (5% da base) vale sempre; o vendedor pode subir até o teto (7% da base)
 * sozinho; acima do teto vale o digitado, mas exige a senha do administrador (ver checarLiberacao).
 * Nunca passa da própria base. `digitado` = R$ já calculado sobre a base.
 */
export function descontoPixFixo(base: Numerico, digitado: Numerico, padraoPct: Numerico = PIX_DESCONTO_PADRAO_PCT, tetoPct: Numerico = PIX_DESCONTO_TETO_PCT): DescontoPixFixo {
  const b = d(base);
  const padrao = dinheiro(b.mul(d(padraoPct)).div(100));
  const teto = dinheiro(b.mul(d(tetoPct)).div(100));
  const efetivo = dinheiro(Decimal.min(Decimal.max(padrao, d(digitado || 0)), b));
  const pctBase = b.gt(0) ? efetivo.div(b).mul(100).toDecimalPlaces(2, 1) : ZERO;
  return { padrao, teto, efetivo, pctBase };
}

export interface TetoDesconto {
  /** Maior desconto (R$, sobre o subtotal) que ainda deixa a margem líquida >= alvoPct. */
  valor: Decimal;
  /** O mesmo em % do subtotal (para baixo, 2 casas). */
  pct: Decimal;
  alvoPct: Decimal;
}

/**
 * Teto de desconto (Gabriel, 27/11/2026): quanto o vendedor pode dar de desconto sem a margem
 * líquida cair abaixo de `alvoPct`. Usa a mesma conta de `totalizarOrcamento` (taxa, imposto e
 * comissão em % do total). Nunca vai para o cliente (PDF/WhatsApp): só para a tela do vendedor.
 */
export function tetoDesconto(
  itens: { vendaTotal: Numerico; custoTotal: Numerico }[],
  acrescimo: Numerico,
  p: ParametrosMargem,
  alvoPct: Numerico,
): TetoDesconto {
  const alvo = d(alvoPct);
  const subtotal = itens.reduce((s, i) => s.plus(d(i.vendaTotal)), ZERO);
  const custo = itens.reduce((s, i) => s.plus(d(i.custoTotal)), ZERO);
  const acr = dinheiro(d(acrescimo || 0));
  const zero = { valor: ZERO, pct: ZERO, alvoPct: alvo };
  if (subtotal.lte(0)) return zero;
  const variaveis = d(p.taxaPagamentoPct ?? 0).plus(d(p.aliquotaImpostoPct ?? 0)).plus(d(p.comissaoPct ?? 0));
  const sobra = d(1).minus(alvo.div(100)).minus(variaveis.div(100));
  if (sobra.lte(0)) return zero;
  // total mínimo = custo / (1 - alvo - taxa - imposto - comissão)
  const totalMinimo = custo.div(sobra);
  let valor = Decimal.min(subtotal, subtotal.plus(acr).minus(totalMinimo)).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  if (valor.lte(0)) return zero;
  // Ajuste fino por causa dos arredondamentos em centavos.
  const cond = (v: Decimal): CondicoesOrcamento => ({ descontoTipo: 'VALOR', descontoValor: v.toFixed(2), acrescimo: acr.toFixed(2) });
  for (let i = 0; i < 200 && valor.gt(0) && totalizarOrcamento(itens, cond(valor), p).margemLiquidaPct.lt(alvo); i++) {
    valor = valor.minus('0.01');
  }
  if (valor.lte(0)) return zero;
  return { valor, pct: valor.div(subtotal).mul(100).toDecimalPlaces(2, Decimal.ROUND_DOWN), alvoPct: alvo };
}

export interface ChecagemLiberacao {
  exige: boolean;
  motivos: string[];
}

/**
 * Trava de desconto (11.1 item 3): precisa da senha do ADMIN quando a margem fica
 * vermelha ou o desconto passa do limite do vendedor (`desconto_max_pct`).
 */
export function checarLiberacao(t: Pick<TotaisOrcamento, 'semaforo' | 'descontoPct' | 'margemLiquidaPct'>, descontoMaxPct: Numerico | null, pix?: { pctBase: Numerico; tetoPct: Numerico } | null): ChecagemLiberacao {
  const motivos: string[] = [];
  if (pix && d(pix.pctBase).gt(d(pix.tetoPct))) {
    motivos.push(`Desconto no PIX de ${d(pix.pctBase).toFixed(2).replace('.', ',')}% acima do teto de renegociação (${d(pix.tetoPct).toFixed(0)}%).`);
  }
  if (t.semaforo === 'VERMELHO') motivos.push(`Margem vermelha (${t.margemLiquidaPct.toFixed(2).replace('.', ',')}%).`);
  if (descontoMaxPct != null && t.descontoPct.gt(d(descontoMaxPct))) {
    motivos.push(`Desconto de ${t.descontoPct.toFixed(2).replace('.', ',')}% acima do limite do vendedor (${d(descontoMaxPct).toFixed(2).replace('.', ',')}%).`);
  }
  return { exige: motivos.length > 0, motivos };
}

// ------------------------------------------------------------------ garantia por item

/**
 * Garantia em meses (Gabriel, 27/11/2026): padrão 12 meses; Persiana Rolo, Double Vision e
 * Painel 24 meses; motores (cortina ou persiana) 60 meses. `garantia_meses` na metadata do
 * produto, quando preenchido, vale mais que a regra. Com a categoria do catálogo
 * (Persianas › Rolo..., Persianas › Painel), vale a subcategoria mesmo sem "Persiana" no nome.
 */
export function garantiaMesesProduto(p: Pick<Produto, 'nome' | 'metadata' | 'categoria'>): number {
  const m = p.metadata?.['garantia_meses'];
  if (m !== undefined && m !== null && m !== '' && Number.isFinite(Number(m))) return Math.round(Number(m));
  if (/motor/i.test(p.nome) || p.metadata?.['torque_nm'] !== undefined) return 60;
  // Caixa Box e Shangrilá ficam com 12 meses, mesmo dentro de Rolo (Gabriel, 27/11/2026).
  if (/(caixa box|shangri)/i.test(`${p.nome} ${p.categoria ?? ''}`)) return 12;
  if (/persiana/i.test(p.nome) && /(rolo|double vision|painel)/i.test(p.nome)) return 24;
  if (/^persianas › (rolo|painel)\b/i.test(p.categoria ?? '')) return 24;
  return 12;
}

export interface GarantiaItem {
  /**
   * Garantia do produto principal do item (primeiro componente: persiana). Cortina não tem
   * garantia (Gabriel, 28/11/2026): null. Só o motor da cortina motorizada mantém a dele.
   */
  meses: number | null;
  /** Garantia do motor, quando o item é motorizado. */
  motorMeses: number | null;
}

export function garantiaDoItem(skus: string[], catalogo: Catalogo, tipo?: string): GarantiaItem {
  let meses: number | null = tipo === 'CORTINA' ? null : 12;
  let motorMeses: number | null = null;
  skus.forEach((sku, i) => {
    let p: Produto;
    try { p = catalogo.obter(sku); } catch { return; }
    const g = garantiaMesesProduto(p);
    const ehMotor = /motor/i.test(p.nome) || p.metadata?.['torque_nm'] !== undefined;
    if (ehMotor) motorMeses = Math.max(motorMeses ?? 0, g);
    else if (i === 0 && tipo !== 'CORTINA') meses = g;
  });
  return { meses, motorMeses };
}

export function textoGarantia(g: GarantiaItem): string {
  const t = (m: number) => (m >= 24 && m % 12 === 0 ? `${m / 12} anos` : `${m} meses`);
  if (g.meses == null) return g.motorMeses ? `Motor ${t(g.motorMeses)}` : '';
  return g.motorMeses ? `${t(g.meses)}; motor ${t(g.motorMeses)}` : t(g.meses);
}

// ------------------------------------------------------------------ controle remoto

export interface OpcaoControle { sku: string; canais: number }

/**
 * Sugestão de controle remoto (proposta, a confirmar com o Gabriel): cada canal aciona 1 peça
 * motorizada. Para N peças agrupadas (padrão: o ambiente), sugere o MENOR controle que cubra todas;
 * acima do maior, usa vários do maior e completa com o menor que cubra o resto. O vendedor pode mudar.
 */
export function sugerirControles(pecas: number, opcoes: OpcaoControle[]): { sku: string; canais: number; quantidade: number }[] {
  if (pecas <= 0 || opcoes.length === 0) return [];
  const ord = [...opcoes].filter((o) => o.canais > 0).sort((a, b) => a.canais - b.canais);
  if (ord.length === 0) return [];
  const maior = ord[ord.length - 1]!;
  const out = new Map<string, { sku: string; canais: number; quantidade: number }>();
  const somar = (o: OpcaoControle) => {
    const x = out.get(o.sku) ?? { ...o, quantidade: 0 };
    x.quantidade++;
    out.set(o.sku, x);
  };
  let resto = pecas;
  while (resto > maior.canais) { somar(maior); resto -= maior.canais; }
  somar(ord.find((o) => o.canais >= resto)!);
  return [...out.values()];
}
