import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { ErroToken, gerarToken, listarTokens, revogarToken } from '../api-externa/tokens.js';

/**
 * Tela do Presidente para gerar e revogar o token da API (17/12/2026). Só o Presidente (usuarios.gerenciar + perfil ADMIN).
 * O token aparece UMA vez, na resposta da criação; depois só o prefixo. Nunca vai para o log de auditoria.
 */
export async function rotasApiTokens(app: FastifyInstance) {
  const soPresidente = { preHandler: [exigir('usuarios.gerenciar'), async (req: import('fastify').FastifyRequest, res: import('fastify').FastifyReply) => {
    if (req.usuario?.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Só o Presidente gerencia os tokens da API.' });
  }] };

  app.get('/api/api-tokens', soPresidente, async (req) => {
    const { rows } = await app.db.execute(sql`SELECT id, nome, perfil::text AS perfil FROM usuarios
      WHERE loja_id = ${req.usuario!.lojaId} AND ativo AND excluido_em IS NULL AND perfil NOT IN ('ADMIN', 'GERENTE') ORDER BY nome`);
    return { tokens: await listarTokens(app.db, req.usuario!.lojaId), usuarios: rows };
  });

  app.post('/api/api-tokens', soPresidente, async (req, res) => {
    const c = z.object({ usuarioId: z.uuid({ error: 'Escolha o usuário.' }), nome: z.string().trim().min(2, 'Dê um nome ao token.').max(80) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const t = await gerarToken(app.db, req.usuario!, c.data.usuarioId, c.data.nome);
      res.header('cache-control', 'no-store');
      return res.code(201).send({ id: t.id, prefixo: t.prefixo, token: t.token, aviso: 'Copie agora: o token não será mostrado de novo.' });
    } catch (e) {
      if (e instanceof ErroToken) return res.code(e.status).send({ erro: e.message });
      throw e;
    }
  });

  app.post<{ Params: { id: string } }>('/api/api-tokens/:id/revogar', soPresidente, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Token não encontrado.' });
    const ok = await revogarToken(app.db, req.usuario!, req.params.id);
    if (!ok) return res.code(404).send({ erro: 'Token não encontrado ou já revogado.' });
    return { ok: true };
  });
}
