import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';

/**
 * Tokens da API (Gabriel, 17/12/2026). O token (dhc_...) é mostrado UMA vez, na criação; o banco guarda só o SHA-256.
 * Um token ativo por usuário. O token vale só para a empresa e o usuário dele e herda as permissões do cadastro do usuário.
 */
export const PREFIXO_TOKEN = 'dhc_';
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export class ErroToken extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export type TokenPublico = {
  id: string; usuarioId: string; usuarioNome: string; nome: string; prefixo: string; criadoEm: string; ultimoUsoEm: string | null; revogadoEm: string | null;
};

export async function listarTokens(db: Banco, lojaId: string): Promise<TokenPublico[]> {
  const { rows } = await db.execute(sql`
    SELECT t.id, t.usuario_id AS "usuarioId", u.nome AS "usuarioNome", t.nome, t.prefixo, t.criado_em AS "criadoEm",
           t.ultimo_uso_em AS "ultimoUsoEm", t.revogado_em AS "revogadoEm"
      FROM api_tokens t JOIN usuarios u ON u.id = t.usuario_id
     WHERE t.loja_id = ${lojaId} ORDER BY t.criado_em DESC LIMIT 100`);
  return rows as unknown as TokenPublico[];
}

/** Gera o token do usuário. Recusa Presidente/Gerente (a API nunca tem poder de administrador) e usuário de outra empresa. */
export async function gerarToken(db: Banco, admin: Pick<UsuarioSessao, 'id' | 'lojaId'>, usuarioId: string, nome: string): Promise<{ token: string; id: string; prefixo: string }> {
  const { rows: u } = await db.execute(sql`SELECT perfil::text AS perfil FROM usuarios WHERE id = ${usuarioId} AND loja_id = ${admin.lojaId} AND ativo AND excluido_em IS NULL`);
  const alvo = u[0] as { perfil: string } | undefined;
  if (!alvo) throw new ErroToken('Usuário não encontrado (ou inativo).', 404);
  if (alvo.perfil === 'PRESENCIAL') throw new ErroToken('A conta Presencial (tablet) não usa a API. Use a conta de um funcionário.', 409);
  if (alvo.perfil === 'ADMIN' || alvo.perfil === 'GERENTE') throw new ErroToken('A API não é liberada para Presidente nem Gerente Geral. Use a conta de um funcionário.', 409);
  const token = PREFIXO_TOKEN + randomBytes(32).toString('base64url');
  const prefixo = token.slice(0, 12);
  try {
    const { rows } = await db.execute(sql`INSERT INTO api_tokens (loja_id, usuario_id, nome, prefixo, token_hash, criado_por_id)
      VALUES (${admin.lojaId}, ${usuarioId}, ${nome}, ${prefixo}, ${hashToken(token)}, ${admin.id}) RETURNING id`);
    return { token, id: (rows[0] as { id: string }).id, prefixo };
  } catch (e) {
    const codigo = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (codigo === '23505') throw new ErroToken('Este usuário já tem um token ativo. Revogue o atual antes de gerar outro.', 409);
    throw e;
  }
}

export async function revogarToken(db: Banco, admin: Pick<UsuarioSessao, 'id' | 'lojaId'>, id: string): Promise<boolean> {
  const { rows } = await db.execute(sql`UPDATE api_tokens SET revogado_em = NOW(), revogado_por_id = ${admin.id}
    WHERE id = ${id} AND loja_id = ${admin.lojaId} AND revogado_em IS NULL RETURNING id`);
  return rows.length > 0;
}

/** Resolve o Bearer em usuário (formato da sessão) + id do token. Nulo se o token não existe, foi revogado ou o usuário está inativo. */
export async function resolverToken(db: Banco, token: string): Promise<{ usuario: UsuarioSessao; tokenId: string } | null> {
  if (!token.startsWith(PREFIXO_TOKEN) || token.length > 200) return null;
  const { rows } = await db.execute(sql`
    SELECT t.id AS "tokenId", t.loja_id AS "tokenLoja", t.ultimo_uso_em AS "ultimoUsoEm",
           u.id, u.loja_id AS "lojaId", u.nome, u.email, u.perfil::text AS perfil, u.pode_ver_custos AS "podeVerCustos",
           u.desconto_max_pct::text AS "descontoMaxPct", COALESCE(u.ler_avisos_financeiros, false) AS "lerAvisosFinanceiros"
      FROM api_tokens t JOIN usuarios u ON u.id = t.usuario_id
     WHERE t.token_hash = ${hashToken(token)} AND t.revogado_em IS NULL AND u.ativo AND u.excluido_em IS NULL`);
  const r = rows[0] as (Omit<UsuarioSessao, 'lojaOrigemId' | 'deveTrocarSenha'> & { tokenId: string; tokenLoja: string; ultimoUsoEm: Date | null }) | undefined;
  if (!r || r.tokenLoja !== r.lojaId || r.perfil === 'ADMIN' || r.perfil === 'GERENTE' || r.perfil === 'PRESENCIAL') return null;
  if (!r.ultimoUsoEm || Date.now() - new Date(r.ultimoUsoEm).getTime() > 60_000) {
    await db.execute(sql`UPDATE api_tokens SET ultimo_uso_em = NOW() WHERE id = ${r.tokenId}`);
  }
  const { tokenId, tokenLoja: _t, ultimoUsoEm: _u, ...usuario } = r;
  return { tokenId, usuario: { ...usuario, lojaOrigemId: usuario.lojaId, deveTrocarSenha: false } };
}
