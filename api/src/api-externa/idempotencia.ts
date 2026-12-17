import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

/**
 * Idempotency-Key das criações pela API. A mesma chave com o mesmo corpo devolve a resposta guardada (sem criar de novo);
 * a mesma chave com corpo diferente é recusada (422). A reserva é feita ANTES de criar, então duas tentativas em paralelo não duplicam.
 */
export const hashCorpo = (corpo: unknown) => createHash('sha256').update(JSON.stringify(corpo ?? null)).digest('hex');

export type Reserva =
  | { tipo: 'nova' }
  | { tipo: 'repetida'; status: number; resposta: unknown }
  | { tipo: 'em_andamento' }
  | { tipo: 'chave_reutilizada' };

export async function reservar(db: Banco, usuarioId: string, chave: string, rota: string, corpo: unknown): Promise<Reserva> {
  const h = hashCorpo(corpo);
  const ins = await db.execute(sql`INSERT INTO api_idempotencia (usuario_id, chave, rota, hash_corpo) VALUES (${usuarioId}, ${chave}, ${rota}, ${h})
    ON CONFLICT (usuario_id, chave) DO NOTHING RETURNING chave`);
  if (ins.rows.length) return { tipo: 'nova' };
  const { rows } = await db.execute(sql`SELECT rota, hash_corpo AS hash, status, resposta FROM api_idempotencia WHERE usuario_id = ${usuarioId} AND chave = ${chave}`);
  const r = rows[0] as { rota: string; hash: string; status: number | null; resposta: unknown } | undefined;
  if (!r || r.rota !== rota || r.hash !== h) return { tipo: 'chave_reutilizada' };
  if (r.status === null) return { tipo: 'em_andamento' };
  return { tipo: 'repetida', status: r.status, resposta: r.resposta };
}
export const concluirReserva = (db: Banco, usuarioId: string, chave: string, status: number, resposta: unknown) =>
  db.execute(sql`UPDATE api_idempotencia SET status = ${status}, resposta = ${JSON.stringify(resposta)}::jsonb WHERE usuario_id = ${usuarioId} AND chave = ${chave}`);
/** Falha ao criar: libera a chave para a nova tentativa. */
export const liberarReserva = (db: Banco, usuarioId: string, chave: string) =>
  db.execute(sql`DELETE FROM api_idempotencia WHERE usuario_id = ${usuarioId} AND chave = ${chave} AND status IS NULL`);
/** Limpeza: chaves com mais de 7 dias. */
export const limparIdempotencia = (db: Banco) => db.execute(sql`DELETE FROM api_idempotencia WHERE criado_em < NOW() - INTERVAL '7 days'`);
