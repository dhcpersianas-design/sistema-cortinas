import { BARRA_PADRAO, type EntradaCortina, type ModeloCortinaItem } from './cortina.js';

/**
 * Modelo pronto de CORTINA (Gabriel, 28/11/2026) e a entrada do motor montada a partir dele.
 * Antes a montagem ficava só no formulário da tela; aqui vale igual para a tela e para a integração
 * (robô do WhatsApp), para o mesmo modelo dar sempre o mesmo cálculo.
 */

export type AcessorioModeloCortina = { sku: string; aplica: 'PRIMARIO' | 'SECUNDARIO' | 'CORTINA'; regra: string; quantidade?: string };

/** Modelo pronto de cortina como a API devolve. */
export interface ModeloCortina {
  id: string;
  nome: string;
  /** Título de identificação (só interno: nunca vai para o item, a proposta ou o cliente). */
  titulo?: string | null;
  confeccao: 'WAVE' | 'PREGA' | 'FRANZIDO';
  tecidoSku: string;
  tecidoFator: string | null;
  secundarioSku: string | null;
  secundarioFator: string | null;
  trilhoSku: string;
  trilhoSecundarioSku?: string | null;
  acessorios: AcessorioModeloCortina[];
  maoObraSku: string | null;
  instalacaoSku: string | null;
  ativo: boolean;
  aprovacao?: 'APROVADO' | 'PENDENTE';
}

/**
 * Cópia do modelo que vai dentro do item (o cálculo usa ela, mesmo se o modelo mudar depois).
 * O título de identificação fica de fora de propósito: é só interno e não pode chegar à proposta.
 */
export function modeloCortinaParaItem(m: ModeloCortina): ModeloCortinaItem & { id: string } {
  return {
    id: m.id, nome: m.nome,
    acessorios: m.acessorios.map((a) => ({ sku: a.sku, aplica: a.aplica, regra: a.regra, ...(a.quantidade ? { quantidade: String(a.quantidade) } : {}) })) as ModeloCortinaItem['acessorios'],
    ...(m.maoObraSku ? { maoObra: m.maoObraSku } : {}),
    ...(m.instalacaoSku ? { instalacao: m.instalacaoSku } : {}),
  };
}

/** O que o vendedor (ou o robô) informa além do modelo. */
export interface EscolhaModeloCortina {
  larguraTrilho: string;
  alturaPronta: string;
  numFolhas: 1 | 2;
  /** Tamanho da barra em m (padrão 0,20). */
  barra?: string;
  /** SKU do tipo de barra (em branco = Padrão). */
  tipoBarra?: string;
  /** Fator digitado vale mais que o do modelo; em branco, o do modelo ou o padrão do motor. */
  fator?: string;
  fatorForro?: string;
  secundarioMesmaBarra?: boolean;
  /** Cortina motorizada: trilho do tecido principal, trilho do forro e controle (vazio = sem controle neste item). */
  motor?: { trilhoMotorizado: string; trilhoMotorizadoForro?: string; controle?: string } | null;
  /** Cópia do modelo já guardada no item (edição de item antigo); vazio = cópia do modelo de agora. */
  modeloItem?: EntradaCortina['modelo'];
  /** Cor por SKU (só os produtos com lista de cores). */
  cores?: Record<string, string>;
}

/** Entrada do motor para um item feito com modelo pronto de cortina. */
export function entradaDoModeloCortina(m: ModeloCortina, v: EscolhaModeloCortina): EntradaCortina & { cores?: Record<string, string> } {
  const fator = v.fator ? v.fator.replace(',', '.') : m.tecidoFator ?? undefined;
  const fatorSec = v.fatorForro ? v.fatorForro.replace(',', '.') : m.secundarioFator ?? undefined;
  const motor = v.motor ?? null;
  const forroMotor = motor?.trilhoMotorizadoForro || m.trilhoSecundarioSku;
  return {
    larguraTrilho: v.larguraTrilho, alturaPronta: v.alturaPronta,
    numFolhas: v.numFolhas,
    barra: v.barra || BARRA_PADRAO,
    ...(v.tipoBarra ? { tipoBarra: v.tipoBarra } : {}),
    confeccao: m.confeccao,
    tecido: { sku: m.tecidoSku, ...(fator ? { fator: String(fator) } : {}) },
    ...(m.secundarioSku ? { forro: { sku: m.secundarioSku, ...(fatorSec ? { fator: String(fatorSec) } : {}) } } : {}),
    ...(m.secundarioSku && v.secundarioMesmaBarra ? { secundarioMesmaBarra: true } : {}),
    skus: {
      ...(motor ? {} : { trilho: m.trilhoSku }),
      ...(motor && motor.controle ? { controle: motor.controle } : {}),
    },
    ...(motor ? {
      trilhoMotorizado: motor.trilhoMotorizado,
      ...(m.secundarioSku && forroMotor ? { trilhoMotorizadoForro: forroMotor } : {}),
      qtdControles: motor.controle ? 1 : 0,
    } : {}),
    modelo: v.modeloItem ?? modeloCortinaParaItem(m),
    ...(v.cores && Object.keys(v.cores).length ? { cores: v.cores } : {}),
  };
}
