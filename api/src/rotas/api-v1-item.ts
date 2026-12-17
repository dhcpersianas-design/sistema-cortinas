import { z } from 'zod';
import { argsAdicionar, argsEditar, validar } from '../integracao/itens.js';

/**
 * Corpo de item da API da Gabrielly (/api/v1) traduzido para os argumentos da integração (mesmo caminho da tela e do WhatsApp).
 * Usado pela inclusão por modelo pronto (Fase 2) e pela edição de item (item 4).
 */
const uuid = z.uuid();
export const numero = z.union([z.number(), z.string()]);

const cortinaCampos = z.object({
  folhas: z.union([z.literal(1), z.literal(2)]), barraCm: numero, tipoBarra: z.string().trim().max(40), fatorFranzimento: numero,
  trilhoSku: z.string().trim().max(30), corForro: z.string().trim().max(60), corTrilho: z.string().trim().max(60),
}).partial();
const persianaCampos = z.object({
  tipoMedida: z.enum(['MEDIDA_FINAL', 'VAO_BRUTO_DENTRO', 'VAO_BRUTO_FORA', 'VAO_BRUTO_TETO']),
  ladoComando: z.enum(['DIREITO', 'ESQUERDO']), alturaComando: numero, enrolamento: z.enum(['NORMAL', 'REVERSO']), corComponentes: z.string().trim().max(40),
  bando: z.boolean(), guiaLateral: z.boolean(), hubWifi: numero, dividirPecas: numero,
}).partial();

export const corpoItem = z.object({
  tipo: z.enum(['CORTINA', 'PERSIANA']),
  ambiente: z.string().trim().min(1, 'Informe o ambiente (ex.: Sala).').max(100),
  modeloId: uuid,
  larguraM: numero, alturaM: numero,
  cor: z.string().trim().max(60).optional(),
  acionamento: z.enum(['MANUAL', 'MOTORIZADO']).optional(),
  cortina: cortinaCampos.optional(),
  persiana: persianaCampos.optional(),
});

/** Edição: tudo opcional, mais o motivo (obrigatório, vai para a auditoria do orçamento). */
export const corpoEdicao = z.object({
  ambiente: z.string().trim().min(1).max(100).optional(),
  modeloId: z.string().trim().max(60).optional(),
  larguraM: numero.optional(), alturaM: numero.optional(),
  cor: z.string().trim().max(60).optional(),
  acionamento: z.enum(['MANUAL', 'MOTORIZADO']).optional(),
  cortina: cortinaCampos.optional(),
  persiana: persianaCampos.optional(),
  servico: z.object({ servicoSku: z.string().trim().max(30), quantidade: numero, descricao: z.string().trim().max(300), valor: numero }).partial().optional(),
  motivo: z.string({ error: 'Informe o motivo da alteração.' }).trim().min(3, 'Informe o motivo da alteração (mínimo 3 letras).').max(200),
});

export const corpoServico = z.object({
  ambiente: z.string().trim().min(1, 'Informe o ambiente (ex.: Sala).').max(100),
  servicoSku: z.string().trim().min(2).max(30),
  quantidade: numero.default(1),
  descricao: z.string().trim().max(300).optional(),
  /** Só para serviço "a combinar" (item avulso): preço de 1 unidade digitado, como na tela. */
  valor: numero.optional(),
});

const TIPO_MEDIDA_TEXTO = { MEDIDA_FINAL: 'medida final', VAO_BRUTO_DENTRO: 'vao bruto dentro', VAO_BRUTO_FORA: 'vao bruto fora', VAO_BRUTO_TETO: 'vao bruto teto' } as const;

type Cortina = z.infer<typeof cortinaCampos>;
type Persiana = z.infer<typeof persianaCampos>;
const dadosCortina = (c: Cortina | undefined) => c && ({
  folhas: c.folhas, tamanho_barra_cm: c.barraCm, tipo_barra: c.tipoBarra, fator_franzimento: c.fatorFranzimento, trilho_sku: c.trilhoSku, cor_forro: c.corForro, cor_trilho: c.corTrilho,
});
const dadosPersiana = (p: Persiana | undefined) => p && ({
  tipo_medida: p.tipoMedida ? TIPO_MEDIDA_TEXTO[p.tipoMedida] : undefined, lado_comando: p.ladoComando, altura_comando: p.alturaComando, enrolamento: p.enrolamento,
  cor_componentes: p.corComponentes, incluir_bando: p.bando, incluir_guia_lateral: p.guiaLateral, hub_wifi_qtd: p.hubWifi, dividir_pecas: p.dividirPecas,
});

/** Inclusão por modelo pronto (cortina ou persiana). */
export function pedidoDoItem(corpo: unknown, ler: <T extends z.ZodType>(e: T, v: unknown) => z.infer<T>) {
  const b = ler(corpoItem, corpo);
  const bruto = {
    tipo_item: b.tipo, ambiente: b.ambiente, modelo_id: b.modeloId, largura_m: b.larguraM, altura_m: b.alturaM, cor: b.cor, acionamento: b.acionamento,
    ...(b.tipo === 'CORTINA' ? { dados_cortina: dadosCortina(b.cortina ?? {}) } : { dados_persiana: dadosPersiana(b.persiana ?? {}) }),
  };
  return validar(argsAdicionar, bruto);
}

export const edicaoDoItem = (b: z.infer<typeof corpoEdicao>) => validar(argsEditar, {
  ambiente: b.ambiente, modelo_id: b.modeloId, largura_m: b.larguraM, altura_m: b.alturaM, cor: b.cor, acionamento: b.acionamento,
  dados_cortina: dadosCortina(b.cortina), dados_persiana: dadosPersiana(b.persiana),
  dados_servico: b.servico && { servico_sku: b.servico.servicoSku, quantidade: b.servico.quantidade, descricao_cliente: b.servico.descricao },
  motivo_alteracao: b.motivo,
});

export const servicoDoItem = (b: z.infer<typeof corpoServico>) => validar(argsAdicionar, {
  tipo_item: 'SERVICO', ambiente: b.ambiente, dados_servico: { servico_sku: b.servicoSku, quantidade: b.quantidade, descricao_cliente: b.descricao },
});
