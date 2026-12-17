import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import {
  ajustarPino, ajustarPinoBase, ErroLogistica, gerarSugestoes, lerConfig, lerLocal, recusarPar, remarcarComConfirmacao, rotaDoDia, salvarConfig, salvarLocal, situacaoDaSemana,
  sugestoesDoCompromisso, exigirPresidente,
} from '../logistica/servico.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';

/**
 * Logística da Agenda por proximidade (0.0.123). Tudo por empresa. Base, rota e sugestões: só o Presidente (as regras estão em logistica/servico.ts).
 * O sistema SUGERE; nada é remarcado sem POST /api/logistica/remarcar com `confirmar: true`.
 */
const uuid = z.uuid();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.');
const tipo = z.enum(['MEDICAO', 'INSTALACAO', 'REUNIAO', 'TERCEIRIZADO']);
const texto = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const endereco = z.object({ cep: texto(10), logradouro: texto(160), numero: texto(20), bairro: texto(100), cidade: texto(100), uf: texto(2) });
const numeroOpc = (min: number, max: number) => z.number().min(min).max(max);
const ponto = z.object({ lat: z.number(), lon: z.number() });
const ref = z.object({ tipo, id: uuid });

export async function rotasLogistica(app: FastifyInstance) {
  const pre = { preHandler: exigir('medicoes.proprias') };
  const falha = (e: unknown, res: FastifyReply) => {
    if (e instanceof ErroLogistica) return res.code(e.status).send({ erro: e.message, ...(e.extra ?? {}) });
    throw e;
  };
  const tentar = async <T>(res: FastifyReply, fn: () => Promise<T>) => { try { return await fn(); } catch (e) { return falha(e, res); } };

  // Configurações (base, raio, combustível): só o Presidente. Funcionário e Atendente nem veem que a base existe.
  app.get('/api/logistica/config', pre, async (req, res) => tentar(res, async () => { exigirPresidente(req.usuario!); return lerConfig(app.db, req.usuario!.lojaId); }));
  app.put('/api/logistica/config', pre, async (req, res) => {
    const c = z.object({
      base: endereco.nullish(), raioKm: numeroOpc(1, 200).optional(), economiaMinKm: numeroOpc(0, 200).optional(), economiaMinMin: z.number().int().min(0).max(600).optional(),
      consumoKmL: numeroOpc(1, 60).nullish(), precoCombustivel: numeroOpc(0.1, 30).nullish(),
    }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return tentar(res, () => salvarConfig(app.db, req.usuario!, c.data));
  });
  app.put('/api/logistica/config/pino', pre, async (req, res) => {
    const c = z.object({ pino: ponto.nullable() }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return tentar(res, () => ajustarPinoBase(app.db, req.usuario!, c.data.pino));
  });

  // Oportunidades de agrupar (bloco da semana): usa SÓ o que já está guardado, sem consultar provedor.
  app.get('/api/logistica/oportunidades', pre, async (req, res) => {
    const f = z.object({ de: dia, ate: dia }).safeParse(req.query);
    if (!f.success) return res.code(400).send({ erro: mensagemErro(f.error) });
    return tentar(res, async () => {
      exigirPresidente(req.usuario!);
      return { ...(await gerarSugestoes(app.db, { lojaId: req.usuario!.lojaId, de: f.data.de, ate: f.data.ate, modo: 'CACHE' })), situacao: await situacaoDaSemana(app.db, req.usuario!, f.data.de, f.data.ate) };
    });
  });
  // Ao criar/editar: localiza o compromisso (ação do usuário) e sugere.
  app.get('/api/logistica/sugestoes', pre, async (req, res) => {
    const f = z.object({ tipo, id: uuid }).safeParse(req.query);
    if (!f.success) return res.code(400).send({ erro: mensagemErro(f.error) });
    return tentar(res, () => sugestoesDoCompromisso(app.db, req.usuario!, f.data.tipo, f.data.id));
  });
  app.post('/api/logistica/recusar', pre, async (req, res) => {
    const c = z.object({ a: ref, b: ref }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return tentar(res, async () => { await recusarPar(app.db, req.usuario!, c.data.a, c.data.b); return { ok: true }; });
  });
  // Aceitar: revalida conflito, 2h30 e visita antes da instalação. Só grava com confirmar = true (o clique do Presidente).
  app.post('/api/logistica/remarcar', pre, async (req, res) => {
    const c = z.object({ tipo, id: uuid, dia, hora: z.string().regex(/^\d{2}:\d{2}$/).nullish(), periodo: z.enum(['MANHA', 'TARDE', 'DIA_TODO']).nullish(), confirmar: z.boolean() }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return tentar(res, async () => {
      const r = await remarcarComConfirmacao(app.db, req.usuario!, c.data);
      return r.ok || !c.data.confirmar ? r : res.code(409).send({ erro: 'Não foi possível remarcar: ' + r.problemas.map((p) => p.texto).join(' '), ...r });
    });
  });

  // Mapa do dia (rota na ordem, saindo da base).
  app.get('/api/logistica/rota', pre, async (req, res) => {
    const f = z.object({ dia: dia.default(() => hojeLoja()), responsavel: uuid.optional() }).safeParse(req.query);
    if (!f.success) return res.code(400).send({ erro: mensagemErro(f.error) });
    return tentar(res, () => rotaDoDia(app.db, req.usuario!, f.data.dia, f.data.responsavel ?? null));
  });

  // Endereço próprio e pino de cada compromisso.
  app.get('/api/logistica/local/:tipo/:id', pre, async (req, res) => {
    const p = z.object({ tipo, id: uuid }).safeParse(req.params);
    if (!p.success) return res.code(404).send({ erro: 'Compromisso não encontrado.' });
    return tentar(res, () => lerLocal(app.db, req.usuario!, p.data.tipo, p.data.id));
  });
  app.put('/api/logistica/local/:tipo/:id', pre, async (req, res) => {
    const p = z.object({ tipo, id: uuid }).safeParse(req.params);
    const c = z.object({ endereco: endereco.nullable() }).safeParse(req.body);
    if (!p.success) return res.code(404).send({ erro: 'Compromisso não encontrado.' });
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return tentar(res, () => salvarLocal(app.db, req.usuario!, p.data.tipo, p.data.id, c.data.endereco));
  });
  app.put('/api/logistica/local/:tipo/:id/pino', pre, async (req, res) => {
    const p = z.object({ tipo, id: uuid }).safeParse(req.params);
    const c = z.object({ pino: ponto.nullable() }).safeParse(req.body);
    if (!p.success) return res.code(404).send({ erro: 'Compromisso não encontrado.' });
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return tentar(res, () => ajustarPino(app.db, req.usuario!, p.data.tipo, p.data.id, c.data.pino));
  });
}
