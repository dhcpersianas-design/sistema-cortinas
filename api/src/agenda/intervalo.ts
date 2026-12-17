import { sql, type SQL } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

/**
 * Regras de horário da Agenda única (Gabriel, 16/12/2026), valem para os 4 tipos (medição, instalação, reunião e serviço terceirizado):
 * - Período do serviço terceirizado (Manhã/Tarde/Dia todo) vale como horário quando o serviço não tem hora.
 * - Dois compromissos que são BLOCOS de período (Manhã/Tarde sem hora digitada) no mesmo dia contam só para sobreposição: manhã (8h-12h) e tarde (13h-18h) não geram o aviso de 2h30 (Gabriel, 16/12/2026).
 * - Intervalo mínimo entre compromissos do mesmo responsável: 2h30 LIVRES entre o FIM de um e o INÍCIO do próximo (0.0.121). Ex.: 08:00-12:00 só admite o próximo a partir das 14:30.
 */
export const TZ = 'America/Sao_Paulo';
export const INTERVALO_MIN_H = 2.5;
export const INTERVALO_MIN_S = INTERVALO_MIN_H * 3600;
export const TEXTO_INTERVALO = '2h30';
export const DURACAO_PADRAO_TERCEIRIZADO_H = 2;

export type Periodo = 'MANHA' | 'TARDE' | 'DIA_TODO';
export const PERIODOS: Record<Periodo, { nome: string; hora: string; duracaoH: number }> = {
  MANHA: { nome: 'Manhã', hora: '08:00', duracaoH: 4 },
  TARDE: { nome: 'Tarde', hora: '13:00', duracaoH: 5 },
  DIA_TODO: { nome: 'Dia todo', hora: '08:00', duracaoH: 10 },
};
export const ehPeriodo = (v: unknown): v is Periodo => typeof v === 'string' && v in PERIODOS;

/** Hora efetiva do serviço: a hora digitada; sem ela, o início do período; sem nenhum dos dois, NULL. */
export const horaEfetiva = (a: string) => sql.raw(
  `COALESCE(${a}.hora_inicio, CASE ${a}.periodo WHEN 'MANHA' THEN '08:00'::time WHEN 'TARDE' THEN '13:00'::time WHEN 'DIA_TODO' THEN '08:00'::time END)`);
/** Duração efetiva: a digitada (só com hora); sem hora, a do período; senão o padrão. */
export const duracaoEfetiva = (a: string) => sql.raw(
  `COALESCE(${a}.duracao_horas, CASE ${a}.periodo WHEN 'MANHA' THEN 4 WHEN 'TARDE' THEN 5 WHEN 'DIA_TODO' THEN 10 END, ${DURACAO_PADRAO_TERCEIRIZADO_H})::float8`);
export const inicioTerceirizado = (a: string) => sql`((${sql.raw(a)}.data_servico + ${horaEfetiva(a)}) AT TIME ZONE ${TZ})`;

export type Compromisso = { tipo: string; quem: string; hora: string; sobrepoe: boolean };

export type Ignorar = { tipo: 'MEDICAO' | 'INSTALACAO' | 'REUNIAO' | 'TERCEIRIZADO'; id: string } | null;

/**
 * Compromissos do responsável que se sobrepõem ao novo ou começam a menos de 2h30 dele.
 * `inicio` é um instante (ISO com fuso) ou uma expressão SQL já com fuso; `duracaoH` é a duração do novo compromisso.
 */
export async function compromissosProximos(
  db: Banco, lojaId: string, responsavelId: string, inicio: string | SQL, duracaoH: number, ignorar: Ignorar, novoEhPeriodo = false,
): Promise<Compromisso[]> {
  const ini = typeof inicio === 'string' ? sql`${inicio}::timestamptz` : inicio;
  const ig = ignorar ?? { tipo: '-', id: '00000000-0000-0000-0000-000000000000' };
  const { rows } = await db.execute(sql`
    WITH c AS (
      SELECT 'MEDICAO' AS cod, 'Medição' AS tipo, m.id, cl.nome_completo AS quem, m.data_agendada AS i, COALESCE(m.duracao_horas, 1)::float8 AS d, false AS bloco
        FROM medicoes m JOIN clientes cl ON cl.id = m.cliente_id
       WHERE m.loja_id = ${lojaId} AND m.tecnico_id = ${responsavelId} AND m.status = 'AGENDADA'
      UNION ALL
      SELECT 'INSTALACAO', 'Instalação', p.id, cl.nome_completo, p.data_instalacao_agendada, COALESCE(p.instalacao_duracao_horas, 2)::float8, false
        FROM pedidos p JOIN clientes cl ON cl.id = p.cliente_id
       WHERE p.loja_id = ${lojaId} AND p.vendedor_id = ${responsavelId} AND p.status_operacional = 'INSTALACAO_AGENDADA'
      UNION ALL
      SELECT 'REUNIAO', 'Reunião', r.id, r.titulo, r.data_inicio, COALESCE(r.duracao_horas, 1)::float8, false
        FROM reunioes r WHERE r.loja_id = ${lojaId} AND r.responsavel_id = ${responsavelId} AND r.status = 'AGENDADA'
      UNION ALL
      SELECT 'TERCEIRIZADO', 'Serviço terceirizado', s.id, s.cliente, ${inicioTerceirizado('s')}, ${duracaoEfetiva('s')}, (s.hora_inicio IS NULL AND s.periodo IS NOT NULL)
        FROM servicos_terceirizados s WHERE s.loja_id = ${lojaId} AND s.responsavel_id = ${responsavelId} AND s.status = 'A_RECEBER' AND s.situacao <> 'CANCELADO'
         AND ${horaEfetiva('s')} IS NOT NULL)
    SELECT tipo, quem, to_char(i AT TIME ZONE ${TZ}, 'HH24:MI') AS hora,
           (i < ${ini} + make_interval(secs => ${duracaoH * 3600}) AND i + make_interval(secs => d * 3600) > ${ini}) AS sobrepoe
      FROM c
     WHERE NOT (cod = ${ig.tipo} AND id::text = ${ig.id})
       AND ((i < ${ini} + make_interval(secs => ${duracaoH * 3600}) AND i + make_interval(secs => d * 3600) > ${ini})
            -- fim -> início: menos de 2h30 livres antes (existente termina e o novo começa) ou depois (novo termina e o existente começa)
            OR (NOT (${novoEhPeriodo} AND bloco AND (i AT TIME ZONE ${TZ})::date = (${ini} AT TIME ZONE ${TZ})::date)
                AND i < ${ini} + make_interval(secs => ${duracaoH * 3600 + INTERVALO_MIN_S}) AND i + make_interval(secs => d * 3600 + ${INTERVALO_MIN_S}) > ${ini}))
     ORDER BY i`);
  return rows as Compromisso[];
}

export const textoCompromisso = (c: Compromisso) =>
  `${c.tipo} de ${c.quem} às ${c.hora}${c.sobrepoe ? ' (mesmo horário)' : ` (menos de ${TEXTO_INTERVALO} de intervalo)`}`;

/** Aviso único (não bloqueia) para medição, reunião e instalação. */
export async function avisosDeIntervalo(
  db: Banco, lojaId: string, responsavelId: string, inicio: string, duracaoH: number, ignorar: Ignorar,
): Promise<string[]> {
  const lista = await compromissosProximos(db, lojaId, responsavelId, inicio, duracaoH, ignorar);
  if (!lista.length) return [];
  const { rows } = await db.execute(sql`SELECT nome FROM usuarios WHERE id = ${responsavelId}`);
  const nome = (rows[0] as { nome: string } | undefined)?.nome ?? 'O responsável';
  return [`${nome} já tem compromisso a menos de ${TEXTO_INTERVALO} deste horário: ${lista.map(textoCompromisso).join('; ')}. Confira se dá tempo.`];
}
