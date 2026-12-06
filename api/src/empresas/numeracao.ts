import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

export type TipoNumero = 'ORC' | 'PED' | 'OC' | 'MED';
type Exec = Pick<Banco, 'execute'>;

/**
 * Próximo número do documento da empresa.
 * - Empresa SEM `codigo_numeracao` (a original, DHC): formato de sempre, vindo de `legado()` (sequência única e ano no texto).
 * - Empresa COM código (ex.: 062006): `ORC-062006.1`, `ORC-062006.2`... (PED-, OC-, MED- idem), contador próprio de cada tipo
 *   começando em 1, sem zeros à esquerda e sem ano.
 */
export async function proximoNumero(db: Exec, lojaId: string, tipo: TipoNumero, legado: () => Promise<string>): Promise<string> {
  const { rows } = await db.execute(sql`SELECT codigo_numeracao AS codigo FROM lojas WHERE id = ${lojaId}`);
  const codigo = (rows[0] as { codigo: string | null } | undefined)?.codigo;
  if (!codigo) return legado();
  const r = await db.execute(sql`
    INSERT INTO contadores_numeracao (loja_id, tipo, ultimo) VALUES (${lojaId}, ${tipo}, 1)
    ON CONFLICT (loja_id, tipo) DO UPDATE SET ultimo = contadores_numeracao.ultimo + 1
    RETURNING ultimo::text AS n`);
  return `${tipo}-${codigo}.${(r.rows[0] as { n: string }).n}`;
}
