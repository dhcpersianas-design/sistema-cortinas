import { z } from 'zod';
import { sql } from 'drizzle-orm';
import {
  acharCor, coresDoProduto, entradaDoModeloCortina, entradaDoModeloPersiana, ehTipoBarra, TIPOS_BARRA,
  type Catalogo, type ModeloCortina, type ModeloPersiana, type Produto,
} from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import { itemDocumento, type ItemDocumento } from '../orcamentos/esquemas.js';
import { mensagemErro } from '../cadastros/campos.js';

/**
 * Argumentos das Tools 5 e 6 (adicionar/editar item) do agente do WhatsApp e a tradução para a entrada
 * oficial do motor (EntradaCortina, EntradaPersiana, EntradaServico). Nenhuma conta de preço aqui:
 * só monta a entrada; quem calcula é o motor, dentro de `salvarDocumento`.
 */

export class ErroIntegracao extends Error {
  constructor(message: string, public readonly status = 400, public readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

// ------------------------------------------------------------------ esquemas (snake_case, como nas Tools)

/** Número que o modelo de linguagem pode mandar como 2.5, "2,5" ou "2.50". */
const numero = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const n = Number(String(v).trim().replace(',', '.'));
  if (!Number.isFinite(n)) { ctx.addIssue({ code: 'custom', message: `Número inválido: "${v}"` }); return z.NEVER; }
  return n;
});
const inteiro = numero.pipe(z.number().int());
const texto = (max: number) => z.string().trim().max(max);
/** Enum tolerante a maiúscula/acento/espaço (ex.: "prega macho", "MOTORIZADA"). */
const chave = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
function opcao<T extends string>(valores: Record<string, T>, rotulo: string) {
  return z.string().transform((v, ctx) => {
    const r = valores[chave(v)];
    if (!r) { ctx.addIssue({ code: 'custom', message: `${rotulo} inválido: "${v}". Use: ${[...new Set(Object.values(valores))].join(', ')}.` }); return z.NEVER; }
    return r;
  });
}

const CONFECCAO = opcao({ wave: 'WAVE', 'prega macho': 'PREGA', prega: 'PREGA', franzido: 'FRANZIDO', franzida: 'FRANZIDO' }, 'Confecção');
const ACIONAMENTO = opcao({ manual: 'MANUAL', motorizada: 'MOTORIZADO', motorizado: 'MOTORIZADO' }, 'Acionamento');
const LADO = opcao({ direito: 'DIREITO', esquerdo: 'ESQUERDO' }, 'Lado do comando');
const ENROLAMENTO = opcao({ normal: 'NORMAL', reverso: 'REVERSO' }, 'Enrolamento');
const TIPO_MEDIDA = opcao({
  'medida final': 'PRODUCAO', 'vao bruto dentro': 'DENTRO_VAO', 'vao bruto fora': 'FORA_VAO', 'vao bruto teto': 'TETO',
}, 'Tipo de medida');
const TIPO_ITEM = opcao({ cortina: 'CORTINA', persiana: 'PERSIANA', servico: 'SERVICO' }, 'Tipo do item');

export const dadosCortina = z.object({
  confeccao: CONFECCAO,
  tecido_principal_sku: texto(30).toUpperCase(),
  forro_sku: texto(30).toUpperCase(),
  cor_forro: texto(60),
  folhas: inteiro.pipe(z.union([z.literal(1), z.literal(2)])),
  fator_franzimento: numero.pipe(z.number().min(1, 'Fator de franzimento: entre 1 e 5.').max(5, 'Fator de franzimento: entre 1 e 5.')),
  /** Nome ("Ponta Palito", "THOMA 1"...), "Padrao" ou o SKU do tipo de barra. */
  tipo_barra: texto(40),
  tamanho_barra_cm: inteiro.pipe(z.number().min(0).max(100)),
  trilho_sku: texto(30).toUpperCase(),
  cor_trilho: texto(60),
}).partial();

export const dadosPersiana = z.object({
  tipo_medida: TIPO_MEDIDA,
  lado_comando: LADO,
  /** Altura do comando em m ("1,50") ou "Padrao da fabrica". */
  altura_comando: z.union([z.number(), z.string()]),
  enrolamento: ENROLAMENTO,
  cor_componentes: texto(40),
  incluir_bando: z.boolean(),
  incluir_guia_lateral: z.boolean(),
  hub_wifi_qtd: inteiro.pipe(z.number().min(0).max(5)),
  dividir_pecas: inteiro.pipe(z.number().min(1).max(6)),
}).partial();

export const dadosServico = z.object({
  servico_sku: texto(30).toUpperCase(),
  quantidade: numero.pipe(z.number().positive()),
  descricao_cliente: texto(300),
}).partial();

const camposItem = {
  ambiente: texto(100).min(1, 'Informe o ambiente (ex.: Sala).'),
  largura_m: numero,
  altura_m: numero,
  /** UUID de modelo pronto (cortina ou persiana) ou, para persiana sem modelo, o SKU da persiana do catálogo. */
  modelo_id: texto(60),
  cor: texto(60),
  acionamento: ACIONAMENTO,
  dados_cortina: dadosCortina,
  dados_persiana: dadosPersiana,
  dados_servico: dadosServico,
};

export const argsAdicionar = z.object({ tipo_item: TIPO_ITEM, ...camposItem })
  .partial({ largura_m: true, altura_m: true, modelo_id: true, cor: true, acionamento: true, dados_cortina: true, dados_persiana: true, dados_servico: true });
export const argsEditar = z.object(camposItem).partial().extend({
  motivo_alteracao: texto(200).min(3, 'Informe o motivo da alteração.'),
});

export type PedidoItem = z.infer<typeof argsAdicionar>;
export type EdicaoItem = z.infer<typeof argsEditar>;

/** Robô (n8n/Groq) manda null, "" e objetos vazios nos campos que não sabe: tudo isso vale como "não informado". */
function limparVazios(v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string') return v.trim() === '' ? undefined : v;
  if (Array.isArray(v)) return v.map(limparVazios);
  if (typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) { const l = limparVazios(x); if (l !== undefined) o[k] = l; }
    return o;
  }
  return v;
}

export function validar<T extends z.ZodTypeAny>(esquema: T, corpo: unknown): z.infer<T> {
  const r = esquema.safeParse(limparVazios(corpo) ?? {});
  if (!r.success) throw new ErroIntegracao(mensagemErro(r.error));
  return r.data;
}

// ------------------------------------------------------------------ contexto (catálogo e modelos prontos)

export interface ContextoItens {
  catalogo: Catalogo;
  modeloCortina(id: string): Promise<ModeloCortina | null>;
  modeloPersiana(id: string): Promise<ModeloPersiana | null>;
  /** Tipos de barra cadastrados (Serviços › Mão de Obra Confecção). */
  tiposBarra: Produto[];
}

const ehUuid = (s: string | undefined): s is string => Boolean(s && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s));

/** Só modelos ativos e aprovados pelo administrador (pendente não entra em orçamento). */
export function contextoItens(db: Banco, lojaId: string, catalogo: Catalogo, produtos: Produto[]): ContextoItens {
  return {
    catalogo,
    tiposBarra: produtos.filter((p) => ehTipoBarra(p)),
    async modeloCortina(id) {
      if (!ehUuid(id)) return null;
      const { rows } = await db.execute(sql`SELECT id, nome, confeccao, tecido_sku AS "tecidoSku", tecido_fator AS "tecidoFator",
          secundario_sku AS "secundarioSku", secundario_fator AS "secundarioFator", trilho_sku AS "trilhoSku",
          trilho_secundario_sku AS "trilhoSecundarioSku", acessorios, mao_obra_sku AS "maoObraSku", instalacao_sku AS "instalacaoSku", ativo
        FROM modelos_cortina WHERE id = ${id} AND loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO'`);
      return (rows[0] as ModeloCortina | undefined) ?? null;
    },
    async modeloPersiana(id) {
      if (!ehUuid(id)) return null;
      const { rows } = await db.execute(sql`SELECT id, nome, sku, acionamento, modelo_acionamento AS "modeloAcionamento", lado_comando AS "ladoComando",
          sentido_enrolamento AS "sentidoEnrolamento", altura_comando_m AS "alturaComandoM", cor_componentes AS "corComponentes", cor,
          modo_medida AS "modoMedida", possui_bando AS "possuiBando", sku_bando AS "skuBando", possui_guia_lateral AS "possuiGuiaLateral",
          adicionais, extras, controle_sku AS "controleSku", ativo, motorizavel
        FROM modelos_persiana WHERE id = ${id} AND loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO'`);
      return (rows[0] as (ModeloPersiana & { motorizavel?: boolean }) | undefined) ?? null;
    },
  };
}

// ------------------------------------------------------------------ tradução para a entrada do motor

const metros = (n: number | undefined, rotulo: string) => {
  if (n == null) throw new ErroIntegracao(`Falta ${rotulo} (em metros). Pergunte ao cliente.`);
  return String(Math.round(n * 1000) / 1000);
};

function produto(ctx: ContextoItens, sku: string, oQue: string): Produto {
  try {
    return ctx.catalogo.obter(sku);
  } catch {
    throw new ErroIntegracao(`${oQue} ${sku} não existe no catálogo. Consulte o catálogo (buscar_catalogo) e use o SKU retornado.`);
  }
}

/** Cor do cadastro (nome exato) quando o produto tem lista de cores; sem lista, a cor não entra. */
function corDo(ctx: ContextoItens, sku: string | undefined, cor: string | undefined, cores: Record<string, string>) {
  if (!sku || !cor) return;
  const p = produto(ctx, sku, 'Produto');
  if (coresDoProduto(p).length === 0) return;
  const achada = acharCor(p, cor);
  // Regra do Gabriel (12/12/2026): cor é irrelevante para o robô; cor que não existe no cadastro é ignorada, nunca bloqueia.
  if (!achada) return;
  cores[sku] = achada.nome;
}

function tipoBarraSku(ctx: ContextoItens, nome: string | undefined): string | undefined {
  if (!nome || /^padr[aã]o$/i.test(nome.trim())) return undefined;
  const k = chave(nome);
  const porSku = ctx.tiposBarra.find((p) => p.sku.toUpperCase() === nome.trim().toUpperCase());
  if (porSku) return porSku.sku;
  const tipo = TIPOS_BARRA.find((t) => chave(t.nome) === k || chave(t.chave) === k);
  const p = tipo && ctx.tiposBarra.find((x) => x.metadata?.['tipo_barra'] === tipo.chave);
  if (!p) throw new ErroIntegracao(`Tipo de barra "${nome}" não cadastrado. Use: Padrao, ${TIPOS_BARRA.map((t) => t.nome).join(', ')}.`);
  return p.sku;
}

const ehTrilhoMotorizado = (p: Produto | undefined) => p?.metadata?.['trilho_motorizado'] === true;

function entradaCortina(ctx: ContextoItens, p: PedidoItem, m: ModeloCortina | null, antiga?: Record<string, unknown>): Record<string, unknown> {
  const c = p.dados_cortina ?? {};
  const larguraTrilho = metros(p.largura_m, 'a largura do trilho');
  const alturaPronta = metros(p.altura_m, 'a altura pronta');
  const barra = c.tamanho_barra_cm != null ? String(c.tamanho_barra_cm / 100) : undefined;
  const tipoBarra = tipoBarraSku(ctx, c.tipo_barra);
  const numFolhas = (c.folhas ?? 2) as 1 | 2;
  const cores: Record<string, string> = {};
  if (m) {
    const modeloMotor = ehTrilhoMotorizado(produto(ctx, m.trilhoSku, 'Trilho do modelo'));
    const querMotor = p.acionamento === 'MOTORIZADO' || (p.acionamento == null && modeloMotor);
    let motor: { trilhoMotorizado: string } | null = null;
    if (querMotor) {
      const trilho = c.trilho_sku && ehTrilhoMotorizado(produto(ctx, c.trilho_sku, 'Trilho')) ? c.trilho_sku : modeloMotor ? m.trilhoSku : null;
      if (!trilho) throw new ErroIntegracao('Cortina motorizada: informe o trilho motorizado (dados_cortina.trilho_sku) consultando o catálogo de trilhos.');
      motor = { trilhoMotorizado: trilho };
    } else if (modeloMotor) {
      throw new ErroIntegracao(`O modelo "${m.nome}" é motorizado. Para cortina manual, use outro modelo ou monte sem modelo.`);
    }
    corDo(ctx, m.tecidoSku, p.cor, cores);
    corDo(ctx, m.secundarioSku ?? undefined, c.cor_forro, cores);
    if (!motor) corDo(ctx, m.trilhoSku, c.cor_trilho, cores);
    const copia = (antiga?.['modelo'] as { id?: string } | undefined)?.id === m.id ? antiga!['modelo'] as never : undefined;
    return entradaDoModeloCortina(m, {
      larguraTrilho, alturaPronta, numFolhas, barra, tipoBarra,
      fator: c.fator_franzimento != null ? String(c.fator_franzimento) : undefined,
      motor, modeloItem: copia, cores,
    }) as unknown as Record<string, unknown>;
  }
  // Regra do Gabriel (12/12/2026): sem pedido do cliente, a cortina é sempre WAVE.
  const confeccao = c.confeccao ?? (antiga?.['confeccao'] as string | undefined) ?? 'WAVE';
  if (!c.tecido_principal_sku) throw new ErroIntegracao('Falta o tecido da cortina (dados_cortina.tecido_principal_sku) ou um modelo pronto (modelo_id).');
  if (!c.trilho_sku) throw new ErroIntegracao('Falta o trilho (dados_cortina.trilho_sku) ou um modelo pronto (modelo_id).');
  produto(ctx, c.tecido_principal_sku, 'Tecido');
  if (c.forro_sku) produto(ctx, c.forro_sku, 'Forro');
  const trilhoMotor = ehTrilhoMotorizado(produto(ctx, c.trilho_sku, 'Trilho'));
  const motor = p.acionamento === 'MOTORIZADO' || (p.acionamento == null && trilhoMotor);
  if (motor && !trilhoMotor) throw new ErroIntegracao(`Cortina motorizada precisa de trilho motorizado; ${c.trilho_sku} é trilho manual.`);
  if (!motor && trilhoMotor) throw new ErroIntegracao(`${c.trilho_sku} é trilho motorizado; para cortina manual use um trilho comum.`);
  // Com forro, a cortina motorizada usa 2 trilhos (Wave + Stander): o robô só monta isso por modelo pronto.
  const forroMotor = motor && c.forro_sku ? (antiga?.['trilhoMotorizadoForro'] as string | undefined) : undefined;
  if (motor && c.forro_sku && !forroMotor) {
    throw new ErroIntegracao('Cortina motorizada com forro usa 2 trilhos motorizados: use um modelo pronto (modelo_id) ou acione o supervisor.');
  }
  corDo(ctx, c.tecido_principal_sku, p.cor, cores);
  corDo(ctx, c.forro_sku, c.cor_forro, cores);
  if (!motor) corDo(ctx, c.trilho_sku, c.cor_trilho, cores);
  const skusAntigos = (antiga?.['skus'] ?? {}) as Record<string, string>;
  const modeloAntigo = antiga?.['modelo'];
  return {
    larguraTrilho, alturaPronta, numFolhas, barra: barra ?? '0.20', ...(tipoBarra ? { tipoBarra } : {}),
    confeccao,
    tecido: { sku: c.tecido_principal_sku, ...(c.fator_franzimento != null ? { fator: String(c.fator_franzimento) } : {}) },
    ...(c.forro_sku ? { forro: { sku: c.forro_sku } } : {}),
    skus: {
      ...(motor ? {} : { trilho: c.trilho_sku }),
      ...(skusAntigos['maoObraTecido'] ? { maoObraTecido: skusAntigos['maoObraTecido'] } : {}),
      ...(motor && skusAntigos['controle'] ? { controle: skusAntigos['controle'] } : {}),
    },
    ...(motor ? { trilhoMotorizado: c.trilho_sku, ...(forroMotor ? { trilhoMotorizadoForro: forroMotor } : {}), qtdControles: (antiga?.['qtdControles'] as number | undefined) ?? 1 } : {}),
    ...(modeloAntigo ? { modelo: modeloAntigo } : {}),
    ...(Object.keys(cores).length ? { cores } : {}),
  };
}

function alturaComando(v: number | string | undefined): string | undefined {
  if (v == null) return undefined;
  const s = String(v).trim();
  if (!s || /padr/i.test(s)) return undefined;
  const n = Number(s.replace(',', '.').replace(/\s*m$/i, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 10) throw new ErroIntegracao(`Altura do comando inválida: "${v}". Use metros (ex.: 1,50) ou "Padrao da fabrica".`);
  return n.toFixed(2);
}

function medidaPersiana(tipo: string, largura: string, altura: string) {
  return tipo === 'PRODUCAO' ? { tipo: 'PRODUCAO', largura, altura } : { tipo: 'VAO_BRUTO', modo: tipo, largura, altura };
}

function entradaPersiana(ctx: ContextoItens, p: PedidoItem, m: ModeloPersiana | null, antiga?: Record<string, unknown>): Record<string, unknown> {
  const dp = p.dados_persiana ?? {};
  const largura = metros(p.largura_m, 'a largura');
  const altura = metros(p.altura_m, 'a altura');
  const comando = alturaComando(dp.altura_comando);
  let base: Record<string, unknown>;
  if (m) {
    // Regra do Gabriel (19/12/2026): modelo "motorizável" deixa manual/motorizado como escolha do item;
    // os demais continuam travados no acionamento cadastrado no modelo (comportamento de sempre).
    const motorizavel = (m as { motorizavel?: boolean }).motorizavel === true;
    if (p.acionamento && p.acionamento !== m.acionamento && !motorizavel) {
      throw new ErroIntegracao(`O modelo "${m.nome}" é ${m.acionamento === 'MOTORIZADO' ? 'motorizado' : 'manual'}. Escolha outro modelo para acionamento ${p.acionamento === 'MOTORIZADO' ? 'motorizado' : 'manual'}.`);
    }
    // Edição sem mandar acionamento de novo: mantém o que já estava escolhido no mesmo modelo (não volta ao padrão dele).
    const mesmoModeloAntigo = (antiga?.['modelo'] as { id?: string } | undefined)?.id === m.id;
    const acionamentoEscolhido = p.acionamento ?? (mesmoModeloAntigo ? (antiga?.['acionamento'] as 'MANUAL' | 'MOTORIZADO' | undefined) : undefined);
    const e = entradaDoModeloPersiana(m, {
      largura, altura, numPecas: dp.dividir_pecas, cor: null, ...(motorizavel && acionamentoEscolhido ? { acionamento: acionamentoEscolhido } : {}),
    }) as unknown as Record<string, unknown>;
    base = e;
  } else {
    const sku = p.modelo_id?.toUpperCase();
    if (!sku) throw new ErroIntegracao('Falta a persiana: informe modelo_id com o id do modelo pronto ou o SKU da persiana do catálogo.');
    const prod = produto(ctx, sku, 'Persiana');
    const mesma = antiga?.['sku'] === prod.sku;
    // Regra do Gabriel (12/12/2026): persiana exige só largura, altura e produto; lado e acionamento têm padrão.
    const acionamento = p.acionamento ?? (mesma ? antiga?.['acionamento'] as string : undefined) ?? 'MANUAL';
    const ladoPadrao = !dp.lado_comando && !(mesma && antiga?.['ladoComando']) ? 'DIREITO' : undefined;
    // Mesmo produto: o que o robô não sabe editar (opcionais, itens extras, folgas, bandô escolhido) fica como estava.
    const manter = mesma
      ? Object.fromEntries(Object.entries(antiga!).filter(([k]) => ['adicionais', 'extras', 'skuBando', 'modeloAcionamento', 'fixacao', 'skus', 'folgaBandoM', 'possuiCalhaInferior', 'incluirRedutorPeso', 'qtdControles', 'modelo', 'ladoComando', 'sentidoEnrolamento', 'alturaComandoM', 'corComponentes', 'possuiBando', 'possuiGuiaLateral', 'qtdHubs', 'numPecas'].includes(k)))
      : {};
    base = {
      ...manter,
      sku: prod.sku,
      medida: medidaPersiana(dp.tipo_medida ?? 'PRODUCAO', largura, altura),
      acionamento,
      ...(dp.lado_comando ? { ladoComando: dp.lado_comando } : ladoPadrao ? { ladoComando: ladoPadrao } : {}),
      sentidoEnrolamento: dp.enrolamento ?? manter['sentidoEnrolamento'] ?? 'NORMAL',
      ...(acionamento === 'MOTORIZADO' && manter['qtdControles'] == null ? { qtdControles: 1 } : {}),
    };
  }
  if (m && dp.tipo_medida) base['medida'] = medidaPersiana(dp.tipo_medida, largura, altura);
  if (dp.lado_comando) base['ladoComando'] = dp.lado_comando;
  if (dp.enrolamento) base['sentidoEnrolamento'] = dp.enrolamento;
  if (comando) base['alturaComandoM'] = comando;
  else if (dp.altura_comando != null) delete base['alturaComandoM'];
  if (dp.cor_componentes) base['corComponentes'] = dp.cor_componentes;
  if (dp.incluir_bando != null) base['possuiBando'] = dp.incluir_bando;
  if (dp.incluir_guia_lateral != null) base['possuiGuiaLateral'] = dp.incluir_guia_lateral;
  if (dp.hub_wifi_qtd != null) base['qtdHubs'] = dp.hub_wifi_qtd;
  if (dp.dividir_pecas != null) { if (dp.dividir_pecas > 1) base['numPecas'] = dp.dividir_pecas; else delete base['numPecas']; }
  const cores: Record<string, string> = {};
  corDo(ctx, String(base['sku']), p.cor ?? (m?.cor ?? undefined), cores);
  if (Object.keys(cores).length) base['cores'] = cores; else delete base['cores'];
  return base;
}

function entradaServico(ctx: ContextoItens, p: PedidoItem, antiga?: Record<string, unknown>): Record<string, unknown> {
  const s = p.dados_servico ?? {};
  if (!s.servico_sku) throw new ErroIntegracao('Falta o serviço (dados_servico.servico_sku). Consulte o catálogo de serviços.');
  produto(ctx, s.servico_sku, 'Serviço');
  const outros = ((antiga?.['servicos'] as { sku: string }[] | undefined) ?? []).slice(1).filter((x) => x.sku !== s.servico_sku);
  return {
    servicos: [{ sku: s.servico_sku, quantidade: String(s.quantidade ?? 1) }, ...outros],
    ...(s.descricao_cliente ? { descricao: s.descricao_cliente } : {}),
  };
}

/** Monta o item do documento (mesmo formato que a tela grava) e valida com o esquema oficial. */
export async function montarItem(
  ctx: ContextoItens, id: string, p: PedidoItem,
  antigo?: Pick<ItemDocumento, 'tipo' | 'entrada' | 'ajustes' | 'descricaoComercial'>,
): Promise<ItemDocumento> {
  const antiga = antigo?.tipo === p.tipo_item ? antigo.entrada as Record<string, unknown> : undefined;
  let entrada: Record<string, unknown>;
  if (p.tipo_item === 'CORTINA') {
    const m = p.modelo_id ? await ctx.modeloCortina(p.modelo_id) : null;
    if (p.modelo_id && !m && (antiga?.['modelo'] as { id?: string } | undefined)?.id !== p.modelo_id) {
      throw new ErroIntegracao(`Modelo pronto de cortina ${p.modelo_id} não encontrado (ou ainda aguarda aprovação). Consulte buscar_catalogo com tipo modelo_cortina.`);
    }
    entrada = entradaCortina(ctx, p, m, antiga);
  } else if (p.tipo_item === 'PERSIANA') {
    const m = ehUuid(p.modelo_id) ? await ctx.modeloPersiana(p.modelo_id) : null;
    if (ehUuid(p.modelo_id) && !m) {
      throw new ErroIntegracao(`Modelo pronto de persiana ${p.modelo_id} não encontrado (ou ainda aguarda aprovação). Consulte buscar_catalogo com tipo modelo_persiana.`);
    }
    entrada = entradaPersiana(ctx, p, m, antiga);
  } else {
    entrada = entradaServico(ctx, p, antiga);
  }
  const mesmoTipo = antigo?.tipo === p.tipo_item;
  return validar(itemDocumento, {
    id, ambiente: p.ambiente, tipo: p.tipo_item, entrada,
    // Ajuste manual feito na tela (trocar/incluir componente) continua valendo na edição do mesmo tipo de item.
    ajustes: mesmoTipo ? antigo?.ajustes ?? [] : [],
  }) as ItemDocumento;
}

// ------------------------------------------------------------------ edição: item gravado -> argumentos

const CONFECCAO_NOME: Record<string, 'WAVE' | 'PREGA' | 'FRANZIDO'> = { WAVE: 'WAVE', PREGA: 'PREGA', FRANZIDO: 'FRANZIDO' };
const num = (v: unknown) => (v == null || v === '' ? undefined : Number(Array.isArray(v) ? v[0] : v));

/** Lê o item gravado de volta no formato das Tools, para a edição mudar só o que o agente mandou. */
export function pedidoDoItem(i: Pick<ItemDocumento, 'tipo' | 'ambiente' | 'entrada'>): PedidoItem {
  const e = i.entrada as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const cores = (e['cores'] ?? {}) as Record<string, string>;
  if (i.tipo === 'CORTINA') {
    const trilho = e['trilhoMotorizado'] ?? e['skus']?.['trilho'];
    return {
      tipo_item: 'CORTINA', ambiente: i.ambiente,
      largura_m: num(e['larguraTrilho']), altura_m: num(e['alturaPronta']),
      ...(e['modelo']?.id ? { modelo_id: e['modelo'].id as string } : {}),
      cor: cores[e['tecido']?.sku],
      acionamento: e['trilhoMotorizado'] ? 'MOTORIZADO' : 'MANUAL',
      dados_cortina: {
        confeccao: CONFECCAO_NOME[e['confeccao']],
        tecido_principal_sku: e['tecido']?.sku, forro_sku: e['forro']?.sku, cor_forro: e['forro'] ? cores[e['forro'].sku] : undefined,
        folhas: e['numFolhas'], fator_franzimento: num(e['tecido']?.fator),
        tipo_barra: e['tipoBarra'], tamanho_barra_cm: e['barra'] != null ? Math.round(Number(e['barra']) * 100) : undefined,
        trilho_sku: trilho, cor_trilho: trilho && !e['trilhoMotorizado'] ? cores[trilho] : undefined,
      },
    };
  }
  if (i.tipo === 'PERSIANA') {
    const med = e['medida'] ?? {};
    const tipoMedida = med.tipo === 'PRODUCAO' ? 'PRODUCAO' : (med.modo as 'DENTRO_VAO' | 'FORA_VAO' | 'TETO');
    return {
      tipo_item: 'PERSIANA', ambiente: i.ambiente,
      largura_m: num(med.largura), altura_m: num(med.altura),
      modelo_id: e['modelo']?.id ?? e['sku'],
      cor: cores[e['sku']],
      acionamento: e['acionamento'],
      dados_persiana: {
        tipo_medida: tipoMedida, lado_comando: e['ladoComando'], enrolamento: e['sentidoEnrolamento'],
        altura_comando: e['alturaComandoM'], cor_componentes: e['corComponentes'],
        incluir_bando: e['possuiBando'], incluir_guia_lateral: e['possuiGuiaLateral'],
        hub_wifi_qtd: e['qtdHubs'], dividir_pecas: e['numPecas'],
      },
    };
  }
  const s0 = (e['servicos'] ?? [])[0] ?? {};
  return {
    tipo_item: 'SERVICO', ambiente: i.ambiente,
    dados_servico: { servico_sku: s0.sku, quantidade: num(s0.quantidade), descricao_cliente: e['descricao'] },
  };
}

const semVazios = <T extends Record<string, unknown>>(o: T | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Junta o item gravado com a edição pedida (o que não veio fica como estava). */
export function juntarEdicao(base: PedidoItem, ed: EdicaoItem): PedidoItem {
  const { motivo_alteracao: _m, dados_cortina, dados_persiana, dados_servico, ...resto } = ed;
  // Trocar o modelo pronto da cortina começa do modelo novo (tecido, forro e trilho vêm dele).
  const trocouModelo = ed.modelo_id && ed.modelo_id !== base.modelo_id;
  return {
    ...base, ...semVazios(resto),
    dados_cortina: trocouModelo && base.tipo_item === 'CORTINA'
      ? semVazios(dados_cortina)
      : { ...semVazios(base.dados_cortina), ...semVazios(dados_cortina) },
    dados_persiana: { ...semVazios(base.dados_persiana), ...semVazios(dados_persiana) },
    dados_servico: { ...semVazios(base.dados_servico), ...semVazios(dados_servico) },
  };
}
