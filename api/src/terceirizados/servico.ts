import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { conflitosTerceirizado, horarioEfetivo } from './agenda.js';

/**
 * Serviços terceirizados: regras de gravação compartilhadas pela tela (rotas/servicos-terceirizados.ts) e pela API da Gabrielly
 * (rotas/api-v1.ts). Uma só implementação: o que a tela recusa, a API recusa (0.0.124).
 */
export class ErroServico extends Error {
  constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message); }
}

const texto = (nome: string, max: number) =>
  z.string().trim().min(1, `Preencha ${nome}.`).max(max, `${nome[0]!.toUpperCase()}${nome.slice(1)} tem no máximo ${max} letras.`);
export const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.').refine((d) => !Number.isNaN(Date.parse(d)), 'Data inválida.');
const centavos = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
/** Serviços adicionais do mesmo registro (ex.: taxa de retorno, outras instalações). `valor` = valor total da linha. */
const extra = z.object({
  descricao: texto('a descrição do serviço adicional', 120),
  quantidade: z.number({ error: 'Informe a quantidade do serviço adicional.' }).int('A quantidade deve ser um número inteiro.').min(1, 'A quantidade deve ser pelo menos 1.').max(9999),
  valor: z.number({ error: 'Informe o valor do serviço adicional.' }).min(0, 'O valor não pode ser negativo.').max(9_999_999.99).refine(centavos, 'Use no máximo 2 casas decimais.'),
});
export type Extra = z.infer<typeof extra>;
export const somaTotal = (principal: number, extras: Extra[]) => Math.round((principal * 100) + extras.reduce((a, e) => a + Math.round(e.valor * 100), 0)) / 100;

export const corpoServico = z.object({
  dataServico: data,
  cliente: texto('o cliente', 120),
  endereco: texto('o endereço', 200),
  numero: texto('o número', 20),
  produto: texto('o produto', 120),
  quantidade: z.number({ error: 'Informe a quantidade.' }).int('A quantidade deve ser um número inteiro.').min(1, 'A quantidade deve ser pelo menos 1.').max(9999),
  totalReceber: z.number({ error: 'Informe o total a receber.' }).min(0, 'O total a receber não pode ser negativo.').max(9_999_999.99)
    .refine(centavos, 'Use no máximo 2 casas decimais.'),
  /** Valor do serviço principal; o total gravado = este valor + soma dos adicionais. */
  extras: z.array(extra).max(30, 'No máximo 30 serviços adicionais.').default([]),
  /** Agenda (0.0.107): hora e duração são opcionais; sem hora o serviço aparece na faixa "Sem hora definida" do dia. */
  horaInicio: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (use HH:MM).').nullish().transform((v) => v || null),
  duracaoHoras: z.number({ error: 'Duração inválida.' }).gt(0, 'A duração deve ser maior que zero.').max(24, 'A duração é no máximo 24 horas.')
    .refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-6, 'Use no máximo 1 casa decimal na duração.').nullish().transform((v) => v ?? null),
  /** Período (0.0.119): Manhã, Tarde ou Dia todo; vale como horário quando não há hora. */
  periodo: z.enum(['MANHA', 'TARDE', 'DIA_TODO'], { error: 'Período inválido.' }).nullish().transform((v) => v ?? null),
  responsavelId: z.uuid().nullish().transform((v) => v ?? null),
  observacoes: z.string().trim().max(1000, 'As observações têm no máximo 1000 letras.').nullish().transform((v) => v || null),
  /** O usuário já viu o alerta de conflito de horário e quer salvar mesmo assim. */
  confirmarConflito: z.boolean().default(false),
});
export type EntradaServico = z.infer<typeof corpoServico>;

export const COLUNAS = sql`id, to_char(data_servico, 'YYYY-MM-DD') AS "dataServico", cliente, pedido, endereco, numero, produto,
  quantidade, total_receber::text AS "totalReceber", extras, status, to_char(data_recebimento, 'YYYY-MM-DD') AS "dataRecebimento",
  baixado_em AS "baixadoEm", (SELECT nome FROM usuarios u WHERE u.id = baixado_por_id) AS "baixadoPor",
  to_char(hora_inicio, 'HH24:MI') AS "horaInicio", periodo, duracao_horas::float8 AS "duracaoHoras", responsavel_id AS "responsavelId",
  (SELECT nome FROM usuarios u WHERE u.id = responsavel_id) AS "responsavelNome", observacoes,
  (SELECT nome FROM usuarios u WHERE u.id = criado_por_id) AS "criadoPor", (SELECT nome FROM usuarios u WHERE u.id = atualizado_por_id) AS "atualizadoPor",
  situacao, concluido_em AS "concluidoEm", cancelado_em AS "canceladoEm", motivo_cancelamento AS "motivoCancelamento", criado_em AS "criadoEm", atualizado_em AS "atualizadoEm"`;

const MSG_BAIXADO = 'Este serviço já foi recebido. Estorne a baixa antes de alterar ou excluir.';
const MSG_CANCELADO = 'Este serviço está cancelado.';

/** Valida o responsável (mesma empresa, ativo) e devolve conflitos de horário (vazio se não há hora). */
async function prepararAgenda(db: Banco, u: { id: string; lojaId: string }, d: EntradaServico, atualId: string | null) {
  let responsavel: string | null = d.responsavelId;
  if (responsavel) {
    const ok = (await db.execute(sql`SELECT 1 FROM usuarios WHERE id = ${responsavel} AND loja_id = ${u.lojaId} AND ativo`)).rows.length > 0;
    if (!ok) throw new ErroServico('Responsável não encontrado (ou inativo).');
  } else if (atualId) {
    responsavel = ((await db.execute(sql`SELECT responsavel_id AS r FROM servicos_terceirizados WHERE id = ${atualId} AND loja_id = ${u.lojaId}`)).rows[0] as { r: string | null } | undefined)?.r ?? u.id;
  } else responsavel = u.id;
  const ef = horarioEfetivo(d.horaInicio, d.duracaoHoras, d.periodo);
  const duracao = d.horaInicio ? ef!.duracaoH : null;
  const conflitos = ef && responsavel
    ? await conflitosTerceirizado(db, u.lojaId, responsavel, d.dataServico, ef.hora, ef.duracaoH, atualId, !d.horaInicio && !!d.periodo) : [];
  return { responsavel, duracao, conflitos };
}
const recusaConflito = (conflitos: string[]) => new ErroServico(
  `Horário em conflito ou com menos de 2h30 de intervalo: ${conflitos.join('; ')}. Confirme para salvar mesmo assim.`, 409, { conflitos, exigeConfirmacao: true });

export async function lerServico(db: Banco, lojaId: string, id: string) {
  const { rows } = await db.execute(sql`SELECT ${COLUNAS} FROM servicos_terceirizados WHERE id = ${id} AND loja_id = ${lojaId}`);
  return rows[0] as Record<string, unknown> | undefined;
}

export async function criarServico(db: Banco, u: UsuarioSessao, d: EntradaServico) {
  const total = somaTotal(d.totalReceber, d.extras);
  if (total > 9_999_999.99) throw new ErroServico('O total a receber é grande demais.');
  const ag = await prepararAgenda(db, u, d, null);
  if (ag.conflitos.length && !d.confirmarConflito) throw recusaConflito(ag.conflitos);
  // Pedido automático: o contador da empresa sobe +1 e o serviço nasce no mesmo comando (atômico; o UPSERT trava a linha,
  // então dois cadastros ao mesmo tempo nunca repetem o número).
  const { rows } = await db.execute(sql`WITH n AS (
      INSERT INTO servicos_terceirizados_contador (loja_id, ultimo) VALUES (${u.lojaId}, 1)
      ON CONFLICT (loja_id) DO UPDATE SET ultimo = servicos_terceirizados_contador.ultimo + 1 RETURNING ultimo)
    INSERT INTO servicos_terceirizados
    (loja_id, data_servico, cliente, numero_pedido, pedido, endereco, numero, produto, quantidade, total_receber, extras,
       hora_inicio, duracao_horas, periodo, responsavel_id, observacoes, criado_por_id, atualizado_por_id)
    SELECT ${u.lojaId}, ${d.dataServico}::date, ${d.cliente}, n.ultimo, lpad(n.ultimo::text, 4, '0'), ${d.endereco}, ${d.numero}, ${d.produto}, ${d.quantidade}, ${total}, ${JSON.stringify(d.extras)}::jsonb,
      ${d.horaInicio}::time, ${ag.duracao}, ${d.periodo}::text, ${ag.responsavel}::uuid, ${d.observacoes}, ${u.id}, ${u.id}
    FROM n
    RETURNING ${COLUNAS}`);
  return rows[0] as Record<string, unknown>;
}

async function recusaSeNaoEditavel(db: Banco, lojaId: string, id: string): Promise<never> {
  const s = (await db.execute(sql`SELECT status, situacao FROM servicos_terceirizados WHERE id = ${id} AND loja_id = ${lojaId}`)).rows[0] as { status: string; situacao: string } | undefined;
  if (!s) throw new ErroServico('Serviço não encontrado.', 404);
  throw new ErroServico(s.status === 'RECEBIDO' ? MSG_BAIXADO : MSG_CANCELADO, 409);
}

export async function editarServico(db: Banco, u: UsuarioSessao, id: string, d: EntradaServico) {
  const total = somaTotal(d.totalReceber, d.extras);
  if (total > 9_999_999.99) throw new ErroServico('O total a receber é grande demais.');
  const ag = await prepararAgenda(db, u, d, id);
  if (ag.conflitos.length && !d.confirmarConflito) throw recusaConflito(ag.conflitos);
  const { rows } = await db.execute(sql`UPDATE servicos_terceirizados SET data_servico = ${d.dataServico}::date, cliente = ${d.cliente},
    endereco = ${d.endereco}, numero = ${d.numero}, produto = ${d.produto}, quantidade = ${d.quantidade},
    total_receber = ${total}, extras = ${JSON.stringify(d.extras)}::jsonb, hora_inicio = ${d.horaInicio}::time, duracao_horas = ${ag.duracao}, periodo = ${d.periodo}::text,
    responsavel_id = ${ag.responsavel}::uuid, observacoes = ${d.observacoes}, atualizado_por_id = ${u.id}, atualizado_em = NOW()
    WHERE id = ${id} AND loja_id = ${u.lojaId} AND status = 'A_RECEBER' AND situacao <> 'CANCELADO' RETURNING ${COLUNAS}`);
  if (!rows.length) return recusaSeNaoEditavel(db, u.lojaId, id);
  return rows[0] as Record<string, unknown>;
}

/** Cancelar (nunca exclui): sai da Agenda e do A receber; fica na lista com o motivo. Serviço já recebido não cancela (estorne a baixa antes). */
export async function cancelarServico(db: Banco, u: UsuarioSessao, id: string, motivo: string) {
  const { rows } = await db.execute(sql`UPDATE servicos_terceirizados SET situacao = 'CANCELADO', cancelado_em = NOW(), cancelado_por_id = ${u.id},
    motivo_cancelamento = ${motivo}, atualizado_por_id = ${u.id}, atualizado_em = NOW()
    WHERE id = ${id} AND loja_id = ${u.lojaId} AND status = 'A_RECEBER' AND situacao <> 'CANCELADO' RETURNING ${COLUNAS}`);
  if (!rows.length) {
    const s = (await db.execute(sql`SELECT status, situacao FROM servicos_terceirizados WHERE id = ${id} AND loja_id = ${u.lojaId}`)).rows[0] as { status: string; situacao: string } | undefined;
    if (!s) throw new ErroServico('Serviço não encontrado.', 404);
    throw new ErroServico(s.situacao === 'CANCELADO' ? 'Este serviço já está cancelado.' : MSG_BAIXADO, 409);
  }
  return rows[0] as Record<string, unknown>;
}

/** Concluir = o serviço foi feito. Não mexe no valor nem na baixa (receber é outra etapa). */
export async function concluirServico(db: Banco, u: UsuarioSessao, id: string) {
  const { rows } = await db.execute(sql`UPDATE servicos_terceirizados SET situacao = 'CONCLUIDO', concluido_em = NOW(), concluido_por_id = ${u.id},
    atualizado_por_id = ${u.id}, atualizado_em = NOW()
    WHERE id = ${id} AND loja_id = ${u.lojaId} AND situacao = 'AGENDADO' RETURNING ${COLUNAS}`);
  if (!rows.length) {
    const s = (await db.execute(sql`SELECT situacao FROM servicos_terceirizados WHERE id = ${id} AND loja_id = ${u.lojaId}`)).rows[0] as { situacao: string } | undefined;
    if (!s) throw new ErroServico('Serviço não encontrado.', 404);
    throw new ErroServico(s.situacao === 'CANCELADO' ? MSG_CANCELADO : 'Este serviço já está concluído.', 409);
  }
  return rows[0] as Record<string, unknown>;
}

/** Listagem para a API: período pela data do serviço; filtros opcionais de situação, status financeiro e cliente (parte do nome). */
export async function listarServicos(db: Banco, lojaId: string, f: { de: string; ate: string; situacao?: string | null; status?: string | null; cliente?: string | null }) {
  const termo = f.cliente ? `%${f.cliente.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const { rows } = await db.execute(sql`SELECT ${COLUNAS} FROM servicos_terceirizados
    WHERE loja_id = ${lojaId} AND data_servico BETWEEN ${f.de}::date AND ${f.ate}::date
      AND (${f.situacao ?? null}::text IS NULL OR situacao = ${f.situacao ?? null})
      AND (${f.status ?? null}::text IS NULL OR status = ${f.status ?? null})
      AND (${termo}::text IS NULL OR cliente ILIKE ${termo})
    ORDER BY data_servico, hora_inicio NULLS FIRST, criado_em`);
  return rows as Record<string, unknown>[];
}
