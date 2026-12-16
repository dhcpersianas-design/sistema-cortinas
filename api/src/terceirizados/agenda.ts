import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { pode } from '../auth/permissoes.js';

/**
 * Serviços terceirizados na Agenda (Gabriel, 16/12/2026). A Agenda lê o próprio serviço (sem cópia): editar, excluir e dar baixa
 * em Serviços terceirizados reflete na hora. Com hora = compromisso no horário; sem hora = faixa "Sem hora definida" do dia.
 */
export const DURACAO_PADRAO_H = 2;
const TZ = 'America/Sao_Paulo';
/** Instante de início (data + hora no fuso da loja); NULL quando o serviço não tem hora. */
const INICIO = sql`((s.data_servico + s.hora_inicio) AT TIME ZONE ${TZ})`;

export type ServicoAgenda = {
  id: string; pedido: string; dataServico: string; horaInicio: string | null; inicio: string | null; duracaoHoras: string | null;
  cliente: string; endereco: string; numero: string; produto: string; quantidade: number; extras: { descricao: string; quantidade: number }[];
  observacoes: string | null; status: string; responsavelId: string | null; responsavelNome: string | null;
};

/** Quem vê tudo na agenda (medicoes.todas) vê todos; os demais só os que são responsáveis ou que lançaram. */
export async function listarTerceirizadosAgenda(db: Banco, u: UsuarioSessao, f: { de: string; ate: string; responsavelId?: string | null }): Promise<ServicoAgenda[]> {
  const todas = pode(u, 'medicoes.todas');
  const resp = todas ? (f.responsavelId ?? null) : null;
  const { rows } = await db.execute(sql`
    SELECT s.id, s.pedido, to_char(s.data_servico, 'YYYY-MM-DD') AS "dataServico", to_char(s.hora_inicio, 'HH24:MI') AS "horaInicio",
           ${INICIO} AS inicio, s.duracao_horas::text AS "duracaoHoras", s.cliente, s.endereco, s.numero, s.produto, s.quantidade, s.extras,
           s.observacoes, s.status, s.responsavel_id AS "responsavelId", r.nome AS "responsavelNome"
      FROM servicos_terceirizados s LEFT JOIN usuarios r ON r.id = s.responsavel_id
     WHERE s.loja_id = ${u.lojaId} AND s.data_servico BETWEEN ${f.de}::date AND ${f.ate}::date
       AND (${todas}::boolean OR s.responsavel_id = ${u.id} OR s.criado_por_id = ${u.id})
       AND (${resp}::uuid IS NULL OR s.responsavel_id = ${resp}::uuid)
     ORDER BY s.data_servico, s.hora_inicio NULLS FIRST, s.criado_em`);
  return rows as unknown as ServicoAgenda[];
}

/** Conflitos (sobreposição real de horário) do responsável com medição, instalação, reunião ou outro serviço terceirizado. */
export async function conflitosTerceirizado(
  db: Banco, lojaId: string, responsavelId: string, dataServico: string, hora: string, duracaoH: number, ignorarId: string | null,
): Promise<string[]> {
  const ini = sql`((${dataServico}::date + ${hora}::time) AT TIME ZONE ${TZ})`;
  const fim = sql`(${ini} + make_interval(secs => ${duracaoH * 3600}))`;
  const sobrepoe = (i: ReturnType<typeof sql>, d: ReturnType<typeof sql>) => sql`${i} < ${fim} AND (${i} + make_interval(secs => (${d})::float8 * 3600)) > ${ini}`;
  const { rows } = await db.execute(sql`
    SELECT 'Medição' AS tipo, c.nome_completo AS quem, to_char(m.data_agendada AT TIME ZONE ${TZ}, 'HH24:MI') AS hora
      FROM medicoes m JOIN clientes c ON c.id = m.cliente_id
     WHERE m.loja_id = ${lojaId} AND m.tecnico_id = ${responsavelId} AND m.status = 'AGENDADA'
       AND ${sobrepoe(sql`m.data_agendada`, sql`COALESCE(m.duracao_horas, 1)`)}
    UNION ALL
    SELECT 'Instalação', c.nome_completo, to_char(p.data_instalacao_agendada AT TIME ZONE ${TZ}, 'HH24:MI')
      FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
     WHERE p.loja_id = ${lojaId} AND p.vendedor_id = ${responsavelId} AND p.status_operacional = 'INSTALACAO_AGENDADA'
       AND ${sobrepoe(sql`p.data_instalacao_agendada`, sql`COALESCE(p.instalacao_duracao_horas, 2)`)}
    UNION ALL
    SELECT 'Reunião', r.titulo, to_char(r.data_inicio AT TIME ZONE ${TZ}, 'HH24:MI')
      FROM reunioes r WHERE r.loja_id = ${lojaId} AND r.responsavel_id = ${responsavelId} AND r.status = 'AGENDADA'
       AND ${sobrepoe(sql`r.data_inicio`, sql`COALESCE(r.duracao_horas, 1)`)}
    UNION ALL
    SELECT 'Serviço terceirizado', s.cliente, to_char(s.hora_inicio, 'HH24:MI')
      FROM servicos_terceirizados s WHERE s.loja_id = ${lojaId} AND s.responsavel_id = ${responsavelId} AND s.status = 'A_RECEBER'
       AND s.hora_inicio IS NOT NULL AND (${ignorarId}::uuid IS NULL OR s.id <> ${ignorarId}::uuid)
       AND ${sobrepoe(sql`((s.data_servico + s.hora_inicio) AT TIME ZONE ${TZ})`, sql`COALESCE(s.duracao_horas, ${DURACAO_PADRAO_H})`)}`);
  return (rows as { tipo: string; quem: string; hora: string }[]).map((r) => `${r.tipo} de ${r.quem} às ${r.hora}`);
}
