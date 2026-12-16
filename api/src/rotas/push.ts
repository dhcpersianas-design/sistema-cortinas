import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { chavesVapid, definirReceberTodos, desinscrever, enviarTeste, estadoAparelho, inscrever } from '../push/servico.js';

/** Avisos da Agenda no celular (push). Qualquer pessoa logada ativa o próprio aparelho; "receber de todos" só o Presidente. */
const endpoint = z.url().max(1000).startsWith('https://', 'Endereço de aviso inválido.');
const sub = z.object({
  endpoint, keys: z.object({ p256dh: z.string().min(10).max(300), auth: z.string().min(5).max(100) }), receberTodos: z.boolean().optional(),
});

export async function rotasPush(app: FastifyInstance) {
  const pre = { preHandler: exigir() };
  app.get('/api/push/chave', pre, async () => ({ chave: (await chavesVapid(app.db)).publica }));
  app.get('/api/push/estado', pre, async (req, res) => {
    const e = endpoint.safeParse((req.query as { endpoint?: string }).endpoint);
    if (!e.success) return res.code(400).send({ erro: 'Endereço de aviso inválido.' });
    return estadoAparelho(app.db, req.usuario!.id, e.data);
  });
  app.post('/api/push/inscrever', pre, async (req, res) => {
    const c = sub.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return inscrever(app.db, req.usuario!, { endpoint: c.data.endpoint, p256dh: c.data.keys.p256dh, auth: c.data.keys.auth, receberTodos: c.data.receberTodos,
      agente: String(req.headers['user-agent'] ?? '') || null });
  });
  app.post('/api/push/desinscrever', pre, async (req, res) => {
    const c = z.object({ endpoint }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    await desinscrever(app.db, req.usuario!.id, c.data.endpoint);
    return { ok: true };
  });
  app.post('/api/push/preferencia', pre, async (req, res) => {
    const c = z.object({ endpoint, receberTodos: z.boolean() }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    await definirReceberTodos(app.db, req.usuario!, c.data.endpoint, c.data.receberTodos);
    return estadoAparelho(app.db, req.usuario!.id, c.data.endpoint);
  });
  app.post('/api/push/teste', pre, async (req) => ({ enviados: await enviarTeste(app.db, req.usuario!.id) }));
}
