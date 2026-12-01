import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export type Banco = NodePgDatabase<typeof schema>;

/**
 * Fuso da loja (Curitiba) na sessão do banco: CURRENT_DATE / now()::date passam a ser o dia daqui.
 * O PostgreSQL do Easypanel roda em UTC e, depois das 21h, já contava como o dia seguinte.
 * As colunas são todas TIMESTAMPTZ (instante absoluto), então nada gravado muda.
 */
export const OPCOES_FUSO = '-c TimeZone=America/Sao_Paulo';

export function conectar(databaseUrl: string): { pool: pg.Pool; db: Banco } {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, options: OPCOES_FUSO });
  return { pool, db: drizzle(pool, { schema }) };
}
