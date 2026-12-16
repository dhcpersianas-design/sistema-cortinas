import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { ErroXml, lerNotaXml } from '../notas-fiscais/leitor-xml.js';
import {
  ErroNota, excluirNota, importarNota, lerNota, listarNotas, notaPorChave, pedidoPorNumero, sugerirVinculo, vincularNota, xmlOriginal,
} from '../notas-fiscais/servico.js';

/**
 * Importação de nota fiscal (XML) para consulta (Solicitação 4, 16/12/2026). A nota é emitida no portal do governo;
 * aqui só é importada, lida e vinculada ao pedido/cliente. Mesma permissão do Financeiro; sempre da empresa do login.
 */
const uuid = z.uuid();
const MAX_JSON = 3_000_000;

export async function rotasNotasFiscais(app: FastifyInstance) {
  const pre = { preHandler: exigir('financeiro.gerenciar') };
  const comCorpo = { ...pre, bodyLimit: MAX_JSON };

  function falhar(res: FastifyReply, e: unknown) {
    if (e instanceof ErroNota) return res.code(e.status).send({ erro: e.message, ...e.extra });
    if (e instanceof ErroXml) return res.code(400).send({ erro: e.message });
    throw e;
  }
  const idOk = (req: FastifyRequest<{ Params: { id: string } }>, res: FastifyReply) => {
    if (uuid.safeParse(req.params.id).success) return true;
    res.code(404).send({ erro: 'Nota não encontrada.' });
    return false;
  };
  const corpoXml = z.object({ xml: z.string().min(20).max(2_500_000), pedidoId: uuid.nullish(), clienteId: uuid.nullish() });

  // Lê e valida o arquivo sem gravar: mostra os dados, avisa duplicidade e sugere o vínculo.
  app.post('/api/notas-fiscais/ler', comCorpo, async (req, res) => {
    const c = corpoXml.pick({ xml: true }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Envie o arquivo XML da nota.' });
    try {
      const nota = lerNotaXml(c.data.xml);
      const lojaId = req.usuario!.lojaId;
      return { nota, duplicada: await notaPorChave(app.db, lojaId, nota.chave), sugestoes: await sugerirVinculo(app.db, lojaId, nota) };
    } catch (e) { return falhar(res, e); }
  });

  app.post('/api/notas-fiscais', comCorpo, async (req, res) => {
    const c = corpoXml.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const nota = lerNotaXml(c.data.xml);
      const id = await importarNota(app.db, req.usuario!.lojaId, req.usuario!.id, nota, c.data.xml, c.data.pedidoId ?? null, c.data.clienteId ?? null);
      return res.code(201).send({ nota: await lerNota(app.db, req.usuario!.lojaId, id) });
    } catch (e) { return falhar(res, e); }
  });

  app.get<{ Querystring: { q?: string; de?: string; ate?: string; pedidoId?: string; clienteId?: string } }>('/api/notas-fiscais', pre, async (req, res) => {
    const f = z.object({
      q: z.string().max(80).optional(), de: z.iso.date().optional(), ate: z.iso.date().optional(),
      pedidoId: uuid.optional(), clienteId: uuid.optional(),
    }).safeParse(req.query);
    if (!f.success) return res.code(400).send({ erro: 'Filtro inválido.' });
    return { notas: await listarNotas(app.db, req.usuario!.lojaId, f.data) };
  });

  app.get<{ Params: { id: string } }>('/api/notas-fiscais/:id', pre, async (req, res) => {
    if (!idOk(req, res)) return;
    const n = await lerNota(app.db, req.usuario!.lojaId, req.params.id);
    return n ? { nota: n } : res.code(404).send({ erro: 'Nota não encontrada.' });
  });

  app.get<{ Params: { id: string } }>('/api/notas-fiscais/:id/xml', pre, async (req, res) => {
    if (!idOk(req, res)) return;
    const x = await xmlOriginal(app.db, req.usuario!.lojaId, req.params.id);
    if (!x) return res.code(404).send({ erro: 'Nota não encontrada.' });
    return res.header('content-type', 'application/xml; charset=utf-8')
      .header('content-disposition', `attachment; filename="${x.tipo === 'NFE' ? 'NF-e' : 'NFS-e'}-${x.numero.replace(/[^\w-]/g, '')}.xml"`)
      .header('cache-control', 'private, no-store').send(x.xml);
  });

  // Ajuste manual: pelo id do pedido ou pelo número (PED-AAAA-NNNN); sem nada, só desvincula.
  app.post<{ Params: { id: string } }>('/api/notas-fiscais/:id/vinculo', pre, async (req, res) => {
    if (!idOk(req, res)) return;
    const c = z.object({ pedidoId: uuid.nullish(), pedidoNumero: z.string().trim().max(30).nullish(), clienteId: uuid.nullish() }).safeParse(req.body ?? {});
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      let pedidoId = c.data.pedidoId ?? null;
      if (!pedidoId && c.data.pedidoNumero) {
        pedidoId = await pedidoPorNumero(app.db, req.usuario!.lojaId, c.data.pedidoNumero);
        if (!pedidoId) return res.code(404).send({ erro: 'Pedido não encontrado nesta empresa.' });
      }
      await vincularNota(app.db, req.usuario!.lojaId, req.usuario!.id, req.params.id, pedidoId, c.data.clienteId ?? null);
      return { nota: await lerNota(app.db, req.usuario!.lojaId, req.params.id) };
    } catch (e) { return falhar(res, e); }
  });

  // Exclusão só com confirmação explícita; fica no log de auditoria. Não apaga o pedido nem o cliente.
  app.post<{ Params: { id: string } }>('/api/notas-fiscais/:id/excluir', pre, async (req, res) => {
    if (!idOk(req, res)) return;
    if (!z.object({ confirmar: z.literal(true) }).safeParse(req.body).success) return res.code(400).send({ erro: 'Confirme a exclusão da nota importada.' });
    try { await excluirNota(app.db, req.usuario!.lojaId, req.params.id); return { ok: true }; }
    catch (e) { return falhar(res, e); }
  });
}
