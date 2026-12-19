/**
 * Modelos prontos de PERSIANA (Gabriel, 01/12/2026). O administrador monta o modelo uma vez
 * (produto, acionamento, lado e altura do comando, cor dos componentes, bandô, opcionais e itens
 * obrigatórios ou recomendados); no orçamento o vendedor escolhe o modelo, digita largura e altura
 * e escolhe a cor do tecido. Todas as regras da linha (opcionais automáticos por medida, largura
 * máxima, perda de garantia...) continuam valendo, porque o cálculo é o mesmo da persiana avulsa.
 */
import { Decimal, d } from './decimal.js';
import type { EntradaPersiana, ModoInstalacao } from './persiana.js';

/** Como a quantidade de um item a mais do modelo é calculada (sempre por peça). */
export type RegraExtraPersiana = 'PECA' | 'ML_LARGURA' | 'ML_ALTURA' | 'M2';
export const ROTULO_REGRA_EXTRA: Record<RegraExtraPersiana, string> = {
  PECA: 'Quantidade fixa por peça',
  ML_LARGURA: 'Metros da largura',
  ML_ALTURA: 'Metros da altura',
  M2: 'Área (m²)',
};

/** Item a mais que vai na persiana (ex.: suporte extra, ponteira, guia). */
export interface ExtraPersiana {
  sku: string;
  regra: RegraExtraPersiana;
  /** Multiplicador (PECA: quantas peças; demais: vezes a medida). Padrão 1. */
  quantidade?: string | number;
  /** Recomendado (o vendedor pode tirar); sem isto é obrigatório (entra sempre). */
  recomendado?: boolean;
}

/** Quantidade de UMA peça (o cálculo multiplica pelo número de peças). */
export function quantidadeExtra(x: ExtraPersiana, largura: Decimal, altura: Decimal): Decimal {
  const q = d(x.quantidade ?? 1);
  const base = x.regra === 'ML_LARGURA' ? largura : x.regra === 'ML_ALTURA' ? altura : x.regra === 'M2' ? largura.mul(altura) : new Decimal(1);
  return base.mul(q).toDecimalPlaces(2, Decimal.ROUND_UP);
}

/**
 * Alturas de corrente soldada da tabela do fornecedor (m). "" = padrão da fábrica (proporcional à altura).
 * Lista só de sugestão: o vendedor pode digitar outra.
 */
export const ALTURAS_COMANDO = ['0.60', '0.80', '1.00', '1.20', '1.40', '1.50', '1.80', '2.00', '2.40', '2.60', '2.80', '3.00', '3.20', '3.40', '3.60', '3.80', '4.00', '4.20', '4.40', '4.60', '4.80', '5.00'];

/** Cores de componentes (corrente bola nº 10, bandô de alumínio): as da tabela do fornecedor. */
export const CORES_COMPONENTES = ['Branco', 'Bege', 'Cinza', 'Marrom', 'Preto'];

/** Modelo pronto de persiana como a API devolve. */
export interface ModeloPersiana {
  id: string;
  nome: string;
  /** Aprovação do administrador (Master Vendas cria PENDENTE; só APROVADO aparece no seletor do orçamento). */
  aprovacao?: 'APROVADO' | 'PENDENTE';
  /** Título de identificação (só interno: nunca vai para o item, a proposta ou o cliente). */
  titulo?: string | null;
  sku: string;
  acionamento: 'MANUAL' | 'MOTORIZADO';
  modeloAcionamento?: string | null;
  ladoComando: 'DIREITO' | 'ESQUERDO';
  sentidoEnrolamento: 'NORMAL' | 'REVERSO';
  /** Altura do comando em m ("" / null = padrão da fábrica). */
  alturaComandoM?: string | null;
  corComponentes?: string | null;
  /** Cor padrão do tecido (vai para entrada.cores[sku] quando a cor existir no produto). */
  cor?: string | null;
  /** Como o vendedor costuma medir: PRODUCAO (medida final) ou vão bruto. */
  modoMedida: 'PRODUCAO' | ModoInstalacao;
  possuiBando: boolean;
  skuBando?: string | null;
  possuiGuiaLateral: boolean;
  /** Opcionais da linha já marcados (códigos de metadata.adicionais). */
  adicionais: string[];
  extras: ExtraPersiana[];
  /** Controle remoto padrão (só motorizada). */
  controleSku?: string | null;
  ativo: boolean;
}

/**
 * Entrada da persiana a partir do modelo + o que o vendedor digitou. Usada no orçamento, na prévia
 * do cadastro e nos testes. `semRecomendados` tira os recomendados que o vendedor desmarcou.
 */
export function entradaDoModeloPersiana(
  m: ModeloPersiana,
  v: {
    largura: string; altura: string; numPecas?: number; semRecomendados?: string[]; qtdControles?: number; cor?: string | null;
    /** Só quando o modelo é motorizável (m.motorizavel): manual/motorizado passa a ser escolha do item, não do modelo. */
    acionamento?: 'MANUAL' | 'MOTORIZADO';
  },
): EntradaPersiana & { cores?: Record<string, string> } {
  const acionamento = v.acionamento ?? m.acionamento;
  const motor = acionamento === 'MOTORIZADO';
  const tirar = new Set(v.semRecomendados ?? []);
  const extras = m.extras.filter((x) => !(x.recomendado && tirar.has(x.sku)));
  const cor = (v.cor ?? m.cor ?? '').trim();
  return {
    sku: m.sku,
    medida: m.modoMedida === 'PRODUCAO'
      ? { tipo: 'PRODUCAO', largura: v.largura, altura: v.altura }
      : { tipo: 'VAO_BRUTO', modo: m.modoMedida, largura: v.largura, altura: v.altura },
    acionamento,
    ladoComando: m.ladoComando,
    sentidoEnrolamento: m.sentidoEnrolamento,
    possuiBando: m.possuiBando,
    ...(m.possuiBando && m.skuBando ? { skuBando: m.skuBando } : {}),
    possuiGuiaLateral: m.possuiGuiaLateral,
    ...(m.modeloAcionamento ? { modeloAcionamento: m.modeloAcionamento } : {}),
    ...(m.adicionais.length ? { adicionais: [...m.adicionais] } : {}),
    ...(m.alturaComandoM ? { alturaComandoM: m.alturaComandoM } : {}),
    ...(m.corComponentes ? { corComponentes: m.corComponentes } : {}),
    ...(extras.length ? { extras: extras.map((x) => ({ sku: x.sku, regra: x.regra, ...(x.quantidade != null ? { quantidade: String(x.quantidade) } : {}), ...(x.recomendado ? { recomendado: true } : {}) })) } : {}),
    ...(v.numPecas && v.numPecas > 1 ? { numPecas: v.numPecas } : {}),
    ...(motor ? { qtdControles: v.qtdControles ?? (m.controleSku ? 1 : 0), ...(m.controleSku ? { skus: { controle: m.controleSku } } : {}) } : {}),
    ...(cor ? { cores: { [m.sku]: cor } } : {}),
    modelo: { id: m.id, nome: m.nome },
  };
}
