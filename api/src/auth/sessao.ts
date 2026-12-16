import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { ehAdminOuGerente } from './permissoes.js';
import { lojas, sessoes, usuarios, type Perfil } from '../db/schema.js';

export const COOKIE_SESSAO = 'sessao';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function criarSessao(
  db: Banco, usuarioId: string, dias: number, info: { ip?: string; userAgent?: string } = {},
): Promise<{ token: string; expiraEm: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiraEm = new Date(Date.now() + dias * 86_400_000);
  await db.insert(sessoes).values({
    id: hashToken(token), usuarioId, expiraEm,
    ip: info.ip?.slice(0, 64), userAgent: info.userAgent?.slice(0, 300),
  });
  return { token, expiraEm };
}

export type UsuarioSessao = {
  /** `lojaId` = empresa EM USO nesta sessão; `lojaOrigemId` = a do cadastro do usuário (o administrador pode trocar de empresa). */
  id: string; lojaId: string; lojaOrigemId: string; nome: string; email: string;
  perfil: Perfil; podeVerCustos: boolean | null; descontoMaxPct: string | null;
  /** 0.0.115: permissão por usuário de LEITURA do #Financeiro no chat (ligada pelo Presidente na Equipe). */
  lerAvisosFinanceiros: boolean;
  deveTrocarSenha: boolean;
  /** 0.0.98: Modo Auditoria ativo (Funcionário digitou o código de 6 dígitos há menos de 5 min). */
  modoAuditoria: boolean;
};

/** Devolve o usuário da sessão válida (não expirada, usuário ativo) e renova o prazo. */
export async function lerSessao(db: Banco, token: string, dias: number, trocaEmpresa = false): Promise<UsuarioSessao | null> {
  const id = hashToken(token);
  const [linha] = await db
    .select({
      id: usuarios.id, lojaOrigemId: usuarios.lojaId, lojaAtivaId: sessoes.lojaAtivaId, nome: usuarios.nome, email: usuarios.email,
      perfil: usuarios.perfil, podeVerCustos: usuarios.podeVerCustos, descontoMaxPct: usuarios.descontoMaxPct, lerAvisosFinanceiros: usuarios.lerAvisosFinanceiros,
      deveTrocarSenha: usuarios.deveTrocarSenha, modoAuditoria: sql<boolean>`COALESCE(${usuarios.auditoriaAte} > NOW(), false)`, ultimoUsoEm: sessoes.ultimoUsoEm, ultimoAcessoEm: usuarios.ultimoAcessoEm,
    })
    .from(sessoes)
    .innerJoin(usuarios, eq(usuarios.id, sessoes.usuarioId))
    .where(and(eq(sessoes.id, id), gt(sessoes.expiraEm, sql`NOW()`), eq(usuarios.ativo, true)));
  if (!linha) return null;
  // Renova no máximo 1x por hora para não escrever a cada requisição.
  if (Date.now() - linha.ultimoUsoEm.getTime() > 3_600_000) {
    await db.update(sessoes)
      .set({ ultimoUsoEm: new Date(), expiraEm: new Date(Date.now() + dias * 86_400_000) })
      .where(eq(sessoes.id, id));
  }
  // Presença online: marca o uso no máximo 1x por minuto.
  if (!linha.ultimoAcessoEm || Date.now() - linha.ultimoAcessoEm.getTime() > 60_000) {
    await db.update(usuarios).set({ ultimoAcessoEm: new Date() }).where(eq(usuarios.id, linha.id));
  }
  const { ultimoUsoEm: _, ultimoAcessoEm: __, lojaAtivaId, ...resto } = linha;
  // Só o administrador troca de empresa; o vendedor fica sempre na empresa do cadastro dele.
  let lojaId = resto.lojaOrigemId;
  // Separação de logins (13/12/2026): a troca de empresa fica desligada; o login vale só para a empresa do cadastro.
  if (trocaEmpresa && ehAdminOuGerente(resto) && lojaAtivaId && lojaAtivaId !== lojaId) {
    const [l] = await db.select({ id: lojas.id }).from(lojas).where(and(eq(lojas.id, lojaAtivaId), eq(lojas.ativo, true)));
    if (l) lojaId = l.id;
  }
  return { ...resto, lojaId };
}

export async function encerrarSessao(db: Banco, token: string): Promise<void> {
  // Sair do sistema = offline na hora (se não houver outra sessão aberta, o sinal de uso é apagado).
  const [s] = await db.select({ usuarioId: sessoes.usuarioId }).from(sessoes).where(eq(sessoes.id, hashToken(token)));
  if (s) await db.update(usuarios).set({ ultimoAcessoEm: null }).where(eq(usuarios.id, s.usuarioId));
  await db.delete(sessoes).where(eq(sessoes.id, hashToken(token)));
}

export async function encerrarSessoesDoUsuario(db: Banco, usuarioId: string, excetoToken?: string): Promise<void> {
  const cond = excetoToken
    ? and(eq(sessoes.usuarioId, usuarioId), sql`${sessoes.id} <> ${hashToken(excetoToken)}`)
    : eq(sessoes.usuarioId, usuarioId);
  await db.delete(sessoes).where(cond);
}

export async function limparSessoesExpiradas(db: Banco): Promise<void> {
  await db.delete(sessoes).where(lt(sessoes.expiraEm, sql`NOW()`));
}

/** O administrador escolhe a empresa em uso nesta sessão. */
export async function trocarEmpresaDaSessao(db: Banco, token: string, lojaId: string): Promise<void> {
  await db.update(sessoes).set({ lojaAtivaId: lojaId }).where(eq(sessoes.id, hashToken(token)));
}
