import { sql } from 'drizzle-orm';
import { TZ } from '../agenda/intervalo.js';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { pode } from '../auth/permissoes.js';
import { compromissosProximos, DURACAO_PADRAO_TERCEIRIZADO_H, duracaoEfetiva, horaEfetiva, inicioTerceirizado, PERIODOS, textoCompromisso, type Periodo } from '../agenda/intervalo.js';

/**
 * Serviços terceirizados na Agenda (Gabriel, 16/12/2026). A Agenda lê o próprio serviço (sem cópia): editar, excluir e dar baixa
 * em Serviços terceirizados reflete na hora. Com hora = compromisso no horário; sem hora = faixa "Sem hora definida" do dia.
 */
export const DURACAO_PADRAO_H = DURACAO_PADRAO_TERCEIRIZADO_H;
/** Instante de início (data + hora ou início do período, no fuso da loja); NULL quando o serviço não tem hora nem período. */
const INICIO = inicioTerceirizado('s');

export type ServicoAgenda = {
  id: string; pedido: string; dataServico: string; horaInicio: string | null; periodo: Periodo | null; inicio: string | null; duracaoHoras: string | null;
  cliente: string; endereco: string; numero: string; produto: string; quantidade: number; extras: { descricao: string; quantidade: number }[];
  observacoes: string | null; status: string; responsavelId: string | null; responsavelNome: string | null;
};

/** Quem vê tudo na agenda (medicoes.todas) vê todos; os demais só os que são responsáveis ou que lançaram. */
export async function listarTerceirizadosAgenda(db: Banco, u: UsuarioSessao, f: { de: string; ate: string; responsavelId?: string | null }): Promise<ServicoAgenda[]> {
  const todas = pode(u, 'medicoes.todas');
  const resp = todas ? (f.responsavelId ?? null) : null;
  const { rows } = await db.execute(sql`
    SELECT s.id, s.pedido, to_char(s.data_servico, 'YYYY-MM-DD') AS "dataServico", to_char(s.hora_inicio, 'HH24:MI') AS "horaInicio",
           s.periodo, ${INICIO} AS inicio,
           CASE WHEN ${horaEfetiva('s')} IS NULL THEN NULL ELSE ${duracaoEfetiva('s')}::text END AS "duracaoHoras", s.cliente, s.endereco, s.numero, s.produto, s.quantidade, s.extras,
           s.observacoes, s.status, s.responsavel_id AS "responsavelId", r.nome AS "responsavelNome"
      FROM servicos_terceirizados s LEFT JOIN usuarios r ON r.id = s.responsavel_id
     WHERE s.loja_id = ${u.lojaId} AND s.situacao <> 'CANCELADO' AND s.data_servico BETWEEN ${f.de}::date AND ${f.ate}::date
       AND (${todas}::boolean OR s.responsavel_id = ${u.id} OR s.criado_por_id = ${u.id})
       AND (${resp}::uuid IS NULL OR s.responsavel_id = ${resp}::uuid)
     ORDER BY s.data_servico, ${horaEfetiva('s')} NULLS FIRST, s.criado_em`);
  return rows as unknown as ServicoAgenda[];
}

/**
 * Conflitos do responsável (mesmo horário) e compromissos a menos de 2h30 com medição, instalação, reunião ou outro serviço terceirizado.
 * Recebe a hora efetiva (a digitada ou o início do período). Quem salva precisa confirmar.
 */
export async function conflitosTerceirizado(
  db: Banco, lojaId: string, responsavelId: string, dataServico: string, hora: string, duracaoH: number, ignorarId: string | null, ehPeriodo = false,
): Promise<string[]> {
  const ini = sql`((${dataServico}::date + ${hora}::time) AT TIME ZONE ${TZ})`;
  const lista = await compromissosProximos(db, lojaId, responsavelId, ini, duracaoH, ignorarId ? { tipo: 'TERCEIRIZADO', id: ignorarId } : null, ehPeriodo);
  return lista.map(textoCompromisso);
}

/** Hora e duração que valem na agenda: as digitadas ou, sem hora, as do período. */
export function horarioEfetivo(horaInicio: string | null, duracaoHoras: number | null, periodo: Periodo | null): { hora: string; duracaoH: number } | null {
  if (horaInicio) return { hora: horaInicio, duracaoH: duracaoHoras ?? DURACAO_PADRAO_H };
  return periodo ? { hora: PERIODOS[periodo].hora, duracaoH: PERIODOS[periodo].duracaoH } : null;
}
