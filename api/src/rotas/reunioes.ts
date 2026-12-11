import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro, textoOpcional } from '../cadastros/campos.js';
import { cancelarReuniao, concluirReuniao, editarReuniao, ErroReuniao, lerReuniao, marcarReuniao } from '../reunioes/servico.js';

/** Reuniões da agenda única. A listagem vem junto de GET /api/agenda. */
const uuid = z.uuid();
const horas = z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d)?$/.test(s) || Number(s) <= 0 || Number(s) > 24) { ctx.addIssue({ code: 'custom', message: 'Duração inválida (em horas).' }); return z.NEVER; }
  return s;
});
const corpoReuniao = z.object({
  titulo: z.string().trim().min(2, 'Informe o assunto da reunião.').max(120),
  dataInicio: z.iso.datetime({ offset: true, message: 'Data/hora inválida.' }),
  duracaoHoras: horas, local: textoOpcional(200), observacoes: textoOpcional(1000),
  clienteId: uuid.nullish().transform((v) => v ?? null), responsavelId: uuid.nullish(),
});

export async function rotasReunioes(app: FastifyInstance) {
  const ver = { preHandler: exigir('medicoes.proprias') };
  const falha = (e: unknown, res: FastifyReply) => {
    if (e instanceof ErroReuniao) return res.code(e.status).send({ erro: e.message });
    throw e;
  };
  const idOk = (id: string, res: FastifyReply) => uuid.safeParse(id).success || (res.code(404).send({ erro: 'Reunião não encontrada.' }), false);

  app.post('/api/reunioes', ver, async (req, res) => {
    const c = corpoReuniao.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return await marcarReuniao(app.db, req.usuario!, c.data); } catch (e) { return falha(e, res); }
  });
  app.get<{ Params: { id: string } }>('/api/reunioes/:id', ver, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    try { return { reuniao: await lerReuniao(app.db, req.usuario!, req.params.id) }; } catch (e) { return falha(e, res); }
  });
  app.put<{ Params: { id: string } }>('/api/reunioes/:id', ver, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    const c = corpoReuniao.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return await editarReuniao(app.db, req.usuario!, req.params.id, c.data); } catch (e) { return falha(e, res); }
  });
  app.post<{ Params: { id: string } }>('/api/reunioes/:id/cancelar', ver, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    const c = z.object({ motivo: z.string().trim().min(3, 'Diga o motivo do cancelamento.').max(200) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { await cancelarReuniao(app.db, req.usuario!, req.params.id, c.data.motivo); return { ok: true }; } catch (e) { return falha(e, res); }
  });
  app.post<{ Params: { id: string } }>('/api/reunioes/:id/concluir', ver, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    try { await concluirReuniao(app.db, req.usuario!, req.params.id); return { ok: true }; } catch (e) { return falha(e, res); }
  });
}
