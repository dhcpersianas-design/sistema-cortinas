import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { avisosDeIntervalo } from '../agenda/intervalo.js';
import { pode } from '../auth/permissoes.js';

/**
 * Reuniões da agenda única (Gabriel, 11/12/2026). Compromisso com data, hora e duração; cliente é opcional.
 * Quem pode: o ADMIN (Presidente) vê e mexe em todas e escolhe o responsável; o Funcionário (tem medicoes.todas desde o início) também vê e mexe em todas e escolhe o responsável (confirmado 0.0.90)
 * (as que ele marcou ou de que é o responsável). Usa as mesmas permissões da agenda ('medicoes.*').
 */

export class ErroReuniao extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export type Reuniao = {
  id: string; titulo: string; tipo: string; status: string; dataInicio: string; duracaoHoras: string | null; local: string | null;
  observacoes: string | null; clienteId: string | null; clienteNome: string | null; clienteTelefone: string | null;
  responsavelId: string; responsavelNome: string; criadoPorId: string | null; motivoCancelamento: string | null;
};
export type EntradaReuniao = {
  titulo: string; tipo?: 'REUNIAO' | 'LIGACAO' | 'PESSOAL'; dataInicio: string; duracaoHoras: string | null; local: string | null; observacoes: string | null;
  clienteId: string | null; responsavelId?: string | null;
};

const SELECT = sql`
  SELECT r.id, r.titulo, r.tipo, r.status, r.data_inicio AS "dataInicio", r.duracao_horas::text AS "duracaoHoras", r.local, r.observacoes,
         r.cliente_id AS "clienteId", c.nome_completo AS "clienteNome", c.telefone_whatsapp AS "clienteTelefone",
         r.responsavel_id AS "responsavelId", u.nome AS "responsavelNome", r.criado_por_id AS "criadoPorId",
         r.motivo_cancelamento AS "motivoCancelamento"
    FROM reunioes r JOIN usuarios u ON u.id = r.responsavel_id LEFT JOIN clientes c ON c.id = r.cliente_id`;

const escopo = (u: UsuarioSessao) =>
  sql`r.loja_id = ${u.lojaId} AND (${pode(u, 'medicoes.todas')}::boolean OR r.responsavel_id = ${u.id} OR r.criado_por_id = ${u.id})`;

async function ler(db: Banco, u: UsuarioSessao, id: string): Promise<Reuniao> {
  const { rows } = await db.execute(sql`${SELECT} WHERE r.id = ${id} AND ${escopo(u)}`);
  const r = rows[0] as Reuniao | undefined;
  if (!r) throw new ErroReuniao('Reunião não encontrada.', 404);
  return r;
}

export async function listarReunioes(db: Banco, u: UsuarioSessao, f: { de: string; ate: string; responsavelId?: string | null }): Promise<Reuniao[]> {
  const resp = pode(u, 'medicoes.todas') ? (f.responsavelId ?? null) : null;
  const { rows } = await db.execute(sql`${SELECT}
    WHERE ${escopo(u)} AND (r.data_inicio AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN ${f.de}::date AND ${f.ate}::date
      AND (${resp}::uuid IS NULL OR r.responsavel_id = ${resp}::uuid)
    ORDER BY r.data_inicio`);
  return rows as Reuniao[];
}

async function validar(db: Banco, u: UsuarioSessao, e: EntradaReuniao, atual?: Reuniao) {
  let responsavel = atual?.responsavelId ?? u.id;
  if (pode(u, 'medicoes.todas') && e.responsavelId) {
    const { rows } = await db.execute(sql`SELECT id FROM usuarios WHERE id = ${e.responsavelId} AND loja_id = ${u.lojaId} AND ativo`);
    if (!rows[0]) throw new ErroReuniao('Responsável não encontrado (ou inativo).');
    responsavel = e.responsavelId;
  }
  if (e.clienteId) {
    const { rows } = await db.execute(sql`
      SELECT id FROM clientes WHERE id = ${e.clienteId} AND loja_id = ${u.lojaId} AND ativo
         AND (${pode(u, 'clientes.todos')}::boolean OR vendedor_responsavel_id = ${u.id})`);
    if (!rows[0]) throw new ErroReuniao('Cliente não encontrado.', 404);
  }
  return responsavel;
}

/** Avisa (sem bloquear) se o responsável tem outro compromisso a menos de 2h30 (qualquer tipo da Agenda). */
const avisosDeHorario = (db: Banco, lojaId: string, responsavelId: string, data: string, ignorarId: string | null, duracao: string | null) =>
  avisosDeIntervalo(db, lojaId, responsavelId, data, Number(duracao ?? 1) || 1, ignorarId ? { tipo: 'REUNIAO', id: ignorarId } : null);

const norm = (s: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Instalação não se marca direto na Agenda: só pelo pedido ou por Serviços terceirizados (Gabriel, 16/12/2026). Só AVISA (não bloqueia) quando
 * a reunião cita instalação ou repete cliente + dia de um serviço terceirizado ou instalação já marcados.
 */
async function avisosDeDuplicidade(db: Banco, lojaId: string, e: EntradaReuniao): Promise<string[]> {
  const avisos: string[] = [];
  const nt = norm(e.titulo);
  const { rows: cli } = e.clienteId ? await db.execute(sql`SELECT nome_completo AS nome FROM clientes WHERE id = ${e.clienteId}`) : { rows: [] };
  const nc = norm((cli[0] as { nome: string } | undefined)?.nome ?? null);
  const bate = (a: string) => a.length >= 3 && ((nc.length >= 3 && (a === nc || a.includes(nc) || nc.includes(a))) || nt.includes(a));
  const { rows: ser } = await db.execute(sql`
    SELECT 'Serviço terceirizado nº ' || s.pedido AS rotulo, s.cliente AS nome FROM servicos_terceirizados s
     WHERE s.loja_id = ${lojaId} AND s.situacao <> 'CANCELADO' AND s.data_servico = (${e.dataInicio}::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date
    UNION ALL
    SELECT 'Instalação do pedido ' || p.numero_pedido, c.nome_completo FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
     WHERE p.loja_id = ${lojaId} AND p.status_operacional = 'INSTALACAO_AGENDADA'
       AND (p.data_instalacao_agendada AT TIME ZONE 'America/Sao_Paulo')::date = (${e.dataInicio}::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date`);
  const achados = (ser as { rotulo: string; nome: string }[]).filter((x) => bate(norm(x.nome)));
  if (achados.length) avisos.push(`Atenção: já existe ${achados.map((x) => `${x.rotulo} (${x.nome})`).join(', ')} neste dia, para o mesmo cliente. Instalação deve ser marcada só pelo pedido ou por Serviços terceirizados, para não duplicar na Agenda. Se esta reunião repete esse serviço, cancele-a.`);
  else if (/instala/.test(`${nt} ${norm(e.observacoes)}`)) avisos.push('Atenção: parece uma instalação. Instalação deve ser marcada pelo pedido ou por Serviços terceirizados, para não duplicar na Agenda.');
  return avisos;
}

export async function marcarReuniao(db: Banco, u: UsuarioSessao, e: EntradaReuniao) {
  const responsavel = await validar(db, u, e);
  const avisos = [...await avisosDeHorario(db, u.lojaId, responsavel, e.dataInicio, null, e.duracaoHoras), ...await avisosDeDuplicidade(db, u.lojaId, e)];
  const { rows } = await db.execute(sql`
    INSERT INTO reunioes (loja_id, titulo, tipo, cliente_id, responsavel_id, data_inicio, duracao_horas, local, observacoes, criado_por_id)
    VALUES (${u.lojaId}, ${e.titulo}, ${e.tipo ?? 'REUNIAO'}, ${e.clienteId}, ${responsavel}, ${e.dataInicio}::timestamptz, ${e.duracaoHoras}, ${e.local}, ${e.observacoes}, ${u.id})
    RETURNING id`);
  return { id: (rows[0] as { id: string }).id, avisos };
}

export async function editarReuniao(db: Banco, u: UsuarioSessao, id: string, e: EntradaReuniao) {
  const atual = await ler(db, u, id);
  if (atual.status !== 'AGENDADA') throw new ErroReuniao('Só dá para editar uma reunião ainda marcada.', 409);
  const responsavel = await validar(db, u, e, atual);
  const avisos = [...await avisosDeHorario(db, u.lojaId, responsavel, e.dataInicio, id, e.duracaoHoras), ...await avisosDeDuplicidade(db, u.lojaId, e)];
  await db.execute(sql`UPDATE reunioes SET titulo = ${e.titulo}, tipo = COALESCE(${e.tipo ?? null}, tipo), cliente_id = ${e.clienteId}, responsavel_id = ${responsavel},
    data_inicio = ${e.dataInicio}::timestamptz, duracao_horas = ${e.duracaoHoras}, local = ${e.local}, observacoes = ${e.observacoes},
    atualizado_em = NOW() WHERE id = ${id}`);
  return { avisos };
}

export async function cancelarReuniao(db: Banco, u: UsuarioSessao, id: string, motivo: string) {
  const atual = await ler(db, u, id);
  if (atual.status !== 'AGENDADA') throw new ErroReuniao('Só dá para cancelar uma reunião ainda marcada.', 409);
  await db.execute(sql`UPDATE reunioes SET status = 'CANCELADA', cancelada_em = NOW(), motivo_cancelamento = ${motivo}, atualizado_em = NOW() WHERE id = ${id}`);
}

export async function concluirReuniao(db: Banco, u: UsuarioSessao, id: string) {
  const atual = await ler(db, u, id);
  if (atual.status !== 'AGENDADA') throw new ErroReuniao('Só dá para concluir uma reunião ainda marcada.', 409);
  await db.execute(sql`UPDATE reunioes SET status = 'REALIZADA', atualizado_em = NOW() WHERE id = ${id}`);
}

export const lerReuniao = ler;
