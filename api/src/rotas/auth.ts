import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { usuarios } from '../db/schema.js';
import { conferirSenha, gerarHashSenha, HASH_FALSO, validarForcaSenha } from '../auth/senha.js';
import { COOKIE_SESSAO, criarSessao, encerrarSessao, encerrarSessoesDoUsuario } from '../auth/sessao.js';
import { ehAdminOuGerente, permissoesDe } from '../auth/permissoes.js';
import { exigir } from '../auth/plugin.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { lerEmpresa } from '../empresas/identidade.js';
import { limparLogAcessos, tipoDeIdentificador } from '../auth/login.js';
import { registrar, limparAuditoria } from '../auditoria/servico.js';
import { acessosLog } from '../db/schema.js';

// Entra com o login (nome@) ou, para o administrador antigo, com o e-mail.
const corpoLogin = z.object({
  usuario: z.string().trim().min(1).max(150).optional(),
  email: z.string().trim().min(1).max(150).optional(),
  senha: z.string().min(1).max(200),
}).refine((c) => c.usuario || c.email);
const corpoTrocaSenha = z.object({ senhaAtual: z.string().min(1).max(200), novaSenha: z.string().max(200) });

export function usuarioPublico(u: UsuarioSessao) {
  return {
    id: u.id, nome: u.nome, email: u.email, perfil: u.perfil,
    podeVerCustos: permissoesDe(u).has('custos.ver') || Boolean(u.podeVerCustos),
    descontoMaxPct: u.descontoMaxPct, deveTrocarSenha: u.deveTrocarSenha, modoAuditoria: u.modoAuditoria,
    permissoes: [...permissoesDe(u)].sort(),
  };
}

/** Empresa em uso e (para o administrador) a lista das empresas, para o seletor do topo. */
async function contextoEmpresa(db: Banco, u: UsuarioSessao, trocaEmpresaAtiva = false) {
  const empresa = await lerEmpresa(db, u.lojaId);
  const empresas = (trocaEmpresaAtiva && ehAdminOuGerente(u))
    ? (await db.execute(sql`SELECT id, nome FROM lojas WHERE ativo ORDER BY criada_em, id`)).rows as { id: string; nome: string }[]
    : [];
  return { empresa, empresas };
}

export async function rotasAuth(app: FastifyInstance) {
  const opcoesCookie = (expira: Date) => ({
    path: '/', httpOnly: true, sameSite: 'lax' as const, secure: app.config.cookieSeguro, expires: expira,
  });

  app.post('/api/auth/login', {
    config: { rateLimit: { max: app.config.limiteLoginPorMinuto, timeWindow: '1 minute' } },
  }, async (req, res) => {
    const corpo = corpoLogin.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: 'Informe o login e a senha.' });
    const id = tipoDeIdentificador((corpo.data.usuario ?? corpo.data.email)!);
    const [u] = await app.db.select().from(usuarios).where('login' in id ? eq(usuarios.login, id.login) : eq(usuarios.email, id.email));
    // Confere sempre (mesmo sem usuário) para não revelar quais e-mails existem.
    const ok = await conferirSenha(corpo.data.senha, u?.senhaHash ?? HASH_FALSO);
    if (!u || !ok || !u.ativo) {
      await registrar(app.db, {
        tipo: 'ACESSO', acao: 'Tentativa de login recusada', alvo: 'login' in id ? id.login.slice(0, 60) : 'entrada por e-mail',
        usuario: u ? { id: u.id, nome: u.nome, perfil: u.perfil, lojaId: u.lojaId } : null, nome: u?.nome ?? 'Desconhecido', ip: req.ip,
      }, app.log);
      return res.code(401).send({ erro: 'Login ou senha incorretos.' });
    }

    const { token, expiraEm } = await criarSessao(app.db, u.id, app.config.sessaoDias, {
      ip: req.ip, userAgent: req.headers['user-agent'],
    });
    await app.db.update(usuarios).set({ ultimoLoginEm: new Date(), ultimoAcessoEm: new Date() }).where(eq(usuarios.id, u.id));
    await app.db.insert(acessosLog).values({
      usuarioId: u.id, nome: u.nome, login: u.login ?? u.email, lojaId: u.lojaId,
      ip: req.ip?.slice(0, 64), userAgent: req.headers['user-agent']?.slice(0, 300),
    });
    await limparLogAcessos(app.db);
    await registrar(app.db, { tipo: 'ACESSO', acao: 'Login', usuario: { id: u.id, nome: u.nome, perfil: u.perfil, lojaId: u.lojaId }, ip: req.ip }, app.log);
    await limparAuditoria(app.db).catch((e) => app.log.error(e));
    res.setCookie(COOKIE_SESSAO, token, opcoesCookie(expiraEm));
    const sessao = { ...u, lojaOrigemId: u.lojaId, modoAuditoria: false };
    return { usuario: usuarioPublico(sessao), ...(await contextoEmpresa(app.db, sessao, !!app.config.trocaEmpresaAtiva)) };
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = req.cookies[COOKIE_SESSAO];
    if (token) await encerrarSessao(app.db, token);
    res.clearCookie(COOKIE_SESSAO, { path: '/' });
    return { ok: true };
  });

  // Sinal de presença (o app chama a cada poucos minutos enquanto está aberto).
  app.post('/api/auth/ping', { preHandler: exigir() }, async () => ({ ok: true }));

  app.get('/api/auth/eu', { preHandler: exigir() }, async (req) => ({ usuario: usuarioPublico(req.usuario!), ...(await contextoEmpresa(app.db, req.usuario!, !!app.config.trocaEmpresaAtiva)) }));

  app.post('/api/auth/trocar-senha', { preHandler: exigir() }, async (req, res) => {
    const corpo = corpoTrocaSenha.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: 'Informe a senha atual e a nova.' });
    const fraca = validarForcaSenha(corpo.data.novaSenha);
    if (fraca) return res.code(400).send({ erro: fraca });
    const [u] = await app.db.select().from(usuarios).where(eq(usuarios.id, req.usuario!.id));
    if (!u || !(await conferirSenha(corpo.data.senhaAtual, u.senhaHash))) {
      return res.code(400).send({ erro: 'Senha atual incorreta.' });
    }
    await app.db.update(usuarios)
      .set({ senhaHash: await gerarHashSenha(corpo.data.novaSenha), deveTrocarSenha: false })
      .where(eq(usuarios.id, u.id));
    // Derruba os outros aparelhos; mantém o atual.
    await encerrarSessoesDoUsuario(app.db, u.id, req.cookies[COOKIE_SESSAO]);
    return { ok: true };
  });
}
