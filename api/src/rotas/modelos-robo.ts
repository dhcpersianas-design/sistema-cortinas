import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { listarPropostasRobo, resumoDiarioPropostasRobo } from '../whatsapp/robo/proposta.js';

/**
 * Campos do robô do WhatsApp nos modelos prontos (Gabriel, 19/12/2026): código curto, chave
 * "liberado para o robô", limites de venda e (só cortina) a folga sobre o vão. O modelo em si
 * (produto, acessórios, preço) continua só na tela de cadastro (modelos-cortina.ts/modelos-persiana.ts);
 * esta rota NUNCA toca nisso. A chave liberado_robo nasce e permanece DESLIGADA sempre que alguém
 * edita estes campos: só a tela de admin (rotaLiberar) liga, e só quando o modelo está completo.
 */

export type TipoModeloRobo = 'CORTINA' | 'PERSIANA';

export interface ModeloRobo {
  id: string; tipo: TipoModeloRobo; nome: string; ativo: boolean;
  codigoRobo: string | null; liberadoRobo: boolean;
  larguraMinM: string | null; larguraMaxM: string | null; alturaMinM: string | null; alturaMaxM: string | null;
  areaMaxM2: string | null; folgaLarguraM: string | null; folgaAlturaM: string | null; motorizavel: boolean | null;
}

const TABELA: Record<TipoModeloRobo, 'modelos_cortina' | 'modelos_persiana'> = { CORTINA: 'modelos_cortina', PERSIANA: 'modelos_persiana' };

/**
 * Tudo que o modelo precisa ter preenchido para a chave liberado_robo poder ligar (Gabriel, 20/12/2026):
 * só o código. Os limites de largura/altura/área são um teto OPCIONAL por cima do que o sistema já aceita
 * — em branco, dentroDosLimitesRobo (proposta.ts) não aplica teto nenhum naquela dimensão, o robô vende
 * do jeito que o sistema já aceitaria pela tela. Exigir o preenchimento aqui faria o Presidente digitar um
 * número só para poder ligar a chave, que é exatamente o que ele pediu para não precisar fazer.
 */
export function ehCompleto(m: Pick<ModeloRobo, 'codigoRobo'>): boolean {
  return !!m.codigoRobo;
}

const numeroOpcional = (rotulo: string, max = 20) => z.union([z.number(), z.string()]).nullish().transform((v, ctx) => {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(String(v).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > max) { ctx.addIssue({ code: 'custom', message: `${rotulo}: número entre 0 e ${max} (em metros ou m²), ou em branco.` }); return z.NEVER; }
  return n.toFixed(2);
});

const codigoRoboOpcional = z.string().trim().toUpperCase().max(20).nullish().transform((v, ctx) => {
  if (!v) return null;
  if (!/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(v)) { ctx.addIssue({ code: 'custom', message: 'Código do robô: letras, números e hífen, até 20 caracteres (ex.: ROLO-TS1).' }); return z.NEVER; }
  return v;
});

const corpoEdicao = z.object({
  codigoRobo: codigoRoboOpcional,
  larguraMinM: numeroOpcional('Largura mínima'),
  larguraMaxM: numeroOpcional('Largura máxima'),
  alturaMinM: numeroOpcional('Altura mínima'),
  alturaMaxM: numeroOpcional('Altura máxima'),
  areaMaxM2: numeroOpcional('Área máxima', 50),
  folgaLarguraM: numeroOpcional('Folga da largura', 2),
  folgaAlturaM: numeroOpcional('Folga da altura', 2),
  motorizavel: z.boolean().nullish(),
}).partial();
export type CorpoEdicaoModeloRobo = z.infer<typeof corpoEdicao>;

async function buscar(db: FastifyInstance['db'], lojaId: string, tipo: TipoModeloRobo, id: string): Promise<ModeloRobo | null> {
  const tabela = TABELA[tipo];
  const { rows } = await db.execute(sql`SELECT id, ${sql.raw(`'${tipo}'`)} AS tipo, nome, ativo, codigo_robo AS "codigoRobo", liberado_robo AS "liberadoRobo",
      larg_min_robo_m AS "larguraMinM", larg_max_robo_m AS "larguraMaxM", alt_min_robo_m AS "alturaMinM", alt_max_robo_m AS "alturaMaxM",
      ${tipo === 'PERSIANA' ? sql`area_max_robo_m2` : sql`NULL`} AS "areaMaxM2",
      ${tipo === 'CORTINA' ? sql`folga_largura_m` : sql`NULL`} AS "folgaLarguraM", ${tipo === 'CORTINA' ? sql`folga_altura_m` : sql`NULL`} AS "folgaAlturaM",
      ${tipo === 'PERSIANA' ? sql`motorizavel` : sql`NULL`} AS motorizavel
    FROM ${sql.raw(tabela)} WHERE id = ${id} AND loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO'`);
  return (rows[0] as ModeloRobo | undefined) ?? null;
}

async function todos(db: FastifyInstance['db'], lojaId: string): Promise<ModeloRobo[]> {
  const base = (tipo: TipoModeloRobo) => sql`SELECT id, ${sql.raw(`'${tipo}'`)} AS tipo, nome, ativo, codigo_robo AS "codigoRobo", liberado_robo AS "liberadoRobo",
      larg_min_robo_m AS "larguraMinM", larg_max_robo_m AS "larguraMaxM", alt_min_robo_m AS "alturaMinM", alt_max_robo_m AS "alturaMaxM",
      ${tipo === 'PERSIANA' ? sql`area_max_robo_m2` : sql`NULL`} AS "areaMaxM2",
      ${tipo === 'CORTINA' ? sql`folga_largura_m` : sql`NULL`} AS "folgaLarguraM", ${tipo === 'CORTINA' ? sql`folga_altura_m` : sql`NULL`} AS "folgaAlturaM",
      ${tipo === 'PERSIANA' ? sql`motorizavel` : sql`NULL`} AS motorizavel
    FROM ${sql.raw(TABELA[tipo])} WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' ORDER BY nome`;
  const c = (await db.execute(base('CORTINA'))).rows as unknown as ModeloRobo[];
  const p = (await db.execute(base('PERSIANA'))).rows as unknown as ModeloRobo[];
  return [...c, ...p];
}

/** Código do robô único por empresa, nas DUAS tabelas (mesma lista de códigos do Gabriel para cortina e persiana). */
async function codigoEmUso(db: FastifyInstance['db'], lojaId: string, codigo: string, excetoId: string): Promise<boolean> {
  const { rows } = await db.execute(sql`
    SELECT 1 FROM modelos_cortina WHERE loja_id = ${lojaId} AND UPPER(codigo_robo) = ${codigo} AND id != ${excetoId}
    UNION ALL SELECT 1 FROM modelos_persiana WHERE loja_id = ${lojaId} AND UPPER(codigo_robo) = ${codigo} AND id != ${excetoId}`);
  return rows.length > 0;
}

async function salvarEdicao(app: FastifyInstance, lojaId: string, tipo: TipoModeloRobo, id: string, v: CorpoEdicaoModeloRobo): Promise<ModeloRobo | null> {
  const atual = await buscar(app.db, lojaId, tipo, id);
  if (!atual) return null;
  if (v.larguraMinM != null && v.larguraMaxM != null && Number(v.larguraMinM) >= Number(v.larguraMaxM)) {
    throw new Error('A largura mínima precisa ser menor que a máxima.');
  }
  if (v.alturaMinM != null && v.alturaMaxM != null && Number(v.alturaMinM) >= Number(v.alturaMaxM)) {
    throw new Error('A altura mínima precisa ser menor que a máxima.');
  }
  const tabela = TABELA[tipo];
  const campos: Record<string, unknown> = {
    ...(v.codigoRobo !== undefined ? { codigo_robo: v.codigoRobo } : {}),
    ...(v.larguraMinM !== undefined ? { larg_min_robo_m: v.larguraMinM } : {}),
    ...(v.larguraMaxM !== undefined ? { larg_max_robo_m: v.larguraMaxM } : {}),
    ...(v.alturaMinM !== undefined ? { alt_min_robo_m: v.alturaMinM } : {}),
    ...(v.alturaMaxM !== undefined ? { alt_max_robo_m: v.alturaMaxM } : {}),
    ...(tipo === 'PERSIANA' && v.areaMaxM2 !== undefined ? { area_max_robo_m2: v.areaMaxM2 } : {}),
    ...(tipo === 'CORTINA' && v.folgaLarguraM !== undefined ? { folga_largura_m: v.folgaLarguraM } : {}),
    ...(tipo === 'CORTINA' && v.folgaAlturaM !== undefined ? { folga_altura_m: v.folgaAlturaM } : {}),
    ...(tipo === 'PERSIANA' && v.motorizavel !== undefined && v.motorizavel !== null ? { motorizavel: v.motorizavel } : {}),
  };
  if (Object.keys(campos).length === 0) return atual;
  if (typeof campos['codigo_robo'] === 'string' && (await codigoEmUso(app.db, lojaId, campos['codigo_robo'] as string, id))) {
    throw new Error(`O código "${campos['codigo_robo']}" já está em uso por outro modelo.`);
  }
  const sets = Object.entries(campos).map(([k, val]) => sql`${sql.raw(k)} = ${val}`);
  // Edição sempre desliga a chave do robô: só a tela de admin religa, e só com o modelo completo.
  sets.push(sql`liberado_robo = FALSE`, sql`atualizado_em = NOW()`);
  await app.db.execute(sql`UPDATE ${sql.raw(tabela)} SET ${sql.join(sets, sql`, `)} WHERE id = ${id} AND loja_id = ${lojaId}`);
  return buscar(app.db, lojaId, tipo, id);
}

const tipoParam = z.object({ tipo: z.enum(['CORTINA', 'PERSIANA']), id: z.uuid() });

// ================================================================ API da Gabrielly (/api/v1)

export interface DepsModelosRoboApi {
  app: FastifyInstance; r: FastifyInstance;
  ErroApi: new (message: string, status: number, codigo: string, extra?: Record<string, unknown>) => Error;
  ler: <T extends z.ZodType>(esquema: T, valor: unknown) => z.infer<T>;
  u: (req: FastifyRequest) => UsuarioSessao;
}

export function registrarModelosRoboApi({ app, r, ErroApi, ler, u }: DepsModelosRoboApi) {
  const robo = { preHandler: exigir('modelos.criar') };

  /** Modelos prontos (cortina e persiana), com o que já está preenchido para o robô e o que falta. */
  r.get('/api/v1/modelos-robo', robo, async (req) => {
    const lista = await todos(app.db, u(req).lojaId);
    return { total: lista.length, modelos: lista.map((m) => ({ ...m, completo: ehCompleto(m) })) };
  });

  /**
   * Completa código, limites e (cortina) folga de um modelo já cadastrado na tela — nunca cria nem
   * duplica modelo, nunca muda produto/preço/acessórios. A chave liberado_robo sempre fica desligada
   * aqui: só o Presidente liga, pela tela "Modelos do robô", depois de conferir a tabela.
   */
  r.patch('/api/v1/modelos-robo/:tipo/:id', robo, async (req) => {
    const { tipo, id } = ler(tipoParam, req.params);
    const v = ler(corpoEdicao, req.body);
    let m: ModeloRobo | null;
    try {
      m = await salvarEdicao(app, u(req).lojaId, tipo, id, v);
    } catch (e) {
      throw new ErroApi((e as Error).message, 400, 'VALIDACAO');
    }
    if (!m) throw new ErroApi('Modelo não encontrado (precisa estar ativo e aprovado).', 404, 'NAO_ENCONTRADO');
    return { modelo: { ...m, completo: ehCompleto(m) } };
  });

  /** Mesma lista da tela "Propostas do robô" (só leitura): nenhuma rota daqui dispara envio. */
  r.get('/api/v1/propostas-robo', robo, async (req) => {
    const lojaId = u(req).lojaId;
    return { propostas: await listarPropostasRobo(app.db, lojaId), resumoDiario: await resumoDiarioPropostasRobo(app.db, lojaId) };
  });
}

// ================================================================ tela do admin ("Modelos do robô")

export async function rotasModelosRoboTela(app: FastifyInstance) {
  const ver = { preHandler: exigir('catalogo.editar') };

  app.get('/api/modelos-robo', ver, async (req) => {
    const lista = await todos(app.db, req.usuario!.lojaId);
    return { modelos: lista.map((m) => ({ ...m, completo: ehCompleto(m) })) };
  });

  /** Liga/desliga a chave liberado_robo. Ligar só é aceito com o modelo completo (código, limites e, na cortina, folga). */
  app.patch<{ Params: { tipo: string; id: string } }>('/api/modelos-robo/:tipo/:id/liberar', ver, async (req, res) => {
    const p = tipoParam.safeParse(req.params);
    if (!p.success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const corpo = z.object({ liberar: z.boolean() }).safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    const lojaId = req.usuario!.lojaId;
    const m = await buscar(app.db, lojaId, p.data.tipo, p.data.id);
    if (!m) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    if (corpo.data.liberar && !ehCompleto(m)) {
      return res.code(400).send({ erro: 'Falta o código do robô para liberar este modelo.' });
    }
    await app.db.execute(sql`UPDATE ${sql.raw(TABELA[p.data.tipo])} SET liberado_robo = ${corpo.data.liberar}, atualizado_em = NOW() WHERE id = ${p.data.id} AND loja_id = ${lojaId}`);
    return { id: p.data.id, liberadoRobo: corpo.data.liberar };
  });
}
