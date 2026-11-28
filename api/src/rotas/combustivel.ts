import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro, textoOpcional } from '../cadastros/campos.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { TIPOS_VIAGEM, type TipoViagem } from '../combustivel/calculo.js';
import {
  apagarViagem, calcularViagem, combustivelDoCliente, combustivelDoPedido, criarViagem, definirKmTrecho, editarViagem,
  ErroCombustivel, lerConfigCombustivel, relatorioMes, salvarConfigCombustivel, viagensPendentes,
} from '../combustivel/servico.js';
import type { ServicoMapas } from '../combustivel/mapas.js';

/**
 * Custo de combustível por cliente. INTERNO E CONFIDENCIAL: tudo aqui exige financeiro.gerenciar,
 * que só o administrador tem. O vendedor nunca recebe estes dados.
 */

const uuid = z.uuid();
const dataTxt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).');
const numeroTxt = (rotulo: string, min: number, max: number) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  const t = String(v).trim();
  const s = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^\d+(\.\d{1,2})?$/.test(s) || Number(s) < min || Number(s) > max) {
    ctx.addIssue({ code: 'custom', message: `${rotulo}: valor inválido` });
    return z.NEVER;
  }
  return s;
});
const TIPOS_MANUAIS = ['VISITA', 'RETORNO', 'BUSCA_MATERIAL', 'INSTALACAO', 'MEDICAO', 'OUTRA'] as const;

export function servicoMapas(app: FastifyInstance): ServicoMapas {
  return { chave: app.config.chaveMapas, fetch: app.config.fetchMapas };
}

export async function rotasCombustivel(app: FastifyInstance) {
  const admin = { preHandler: exigir('financeiro.gerenciar') };
  const mapas = servicoMapas(app);

  function falhar(res: FastifyReply, e: unknown) {
    if (e instanceof ErroCombustivel) return res.code(e.status).send({ erro: e.message });
    throw e;
  }
  const corpoOu400 = <T extends z.ZodType>(esquema: T, req: FastifyRequest, res: FastifyReply): z.infer<T> | null => {
    const r = esquema.safeParse(req.body ?? {});
    if (!r.success) { res.code(400).send({ erro: mensagemErro(r.error) }); return null; }
    return r.data;
  };
  const idOk = (id: string, res: FastifyReply, nome = 'Viagem') => {
    if (uuid.safeParse(id).success) return true;
    res.code(404).send({ erro: `${nome} não encontrada.` });
    return false;
  };

  // ---------------------------------------------------------------- configuração
  app.get('/api/combustivel/config', admin, async (req) => ({
    config: await lerConfigCombustivel(app.db, req.usuario!.lojaId),
    mapaConfigurado: Boolean(mapas.chave),
    tipos: Object.entries(TIPOS_VIAGEM).map(([id, t]) => ({ id, nome: t.nome })),
  }));

  app.put('/api/combustivel/config', admin, async (req, res) => {
    const e = corpoOu400(z.object({
      enderecoBase: z.string().trim().min(8, 'Endereço da base muito curto').max(250),
      nomeFabrica: z.string().trim().min(2).max(100),
      enderecoFabrica: z.string().trim().min(8, 'Endereço da fábrica muito curto').max(250),
      kmPorLitro: numeroTxt('Km por litro', 1, 50),
      precoLitro: numeroTxt('Preço do litro', 0.5, 50),
    }), req, res);
    if (!e) return;
    await salvarConfigCombustivel(app.db, req.usuario!.lojaId, req.usuario!.id, e);
    return { config: await lerConfigCombustivel(app.db, req.usuario!.lojaId) };
  });

  // ---------------------------------------------------------------- consultas
  app.get<{ Params: { id: string } }>('/api/combustivel/pedidos/:id', admin, async (req, res) => {
    if (!idOk(req.params.id, res, 'Pedido')) return;
    return { combustivel: await combustivelDoPedido(app.db, req.usuario!.lojaId, req.params.id) };
  });

  app.get<{ Params: { id: string } }>('/api/combustivel/clientes/:id', admin, async (req, res) => {
    if (!idOk(req.params.id, res, 'Cliente')) return;
    const [c] = (await app.db.execute<{ nome: string }>(sql`
      SELECT nome_completo AS nome FROM clientes WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId}`)).rows;
    if (!c) return res.code(404).send({ erro: 'Cliente não encontrado.' });
    return { cliente: { id: req.params.id, nome: c.nome }, ...(await combustivelDoCliente(app.db, req.usuario!.lojaId, req.params.id)) };
  });

  app.get('/api/combustivel/relatorio', admin, async (req, res) => {
    const q = z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido (AAAA-MM).').default(hojeLoja().slice(0, 7)) })
      .safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: mensagemErro(q.error) });
    const lojaId = req.usuario!.lojaId;
    return { relatorio: await relatorioMes(app.db, lojaId, q.data.mes), pendentes: await viagensPendentes(app.db, lojaId), mapaConfigurado: Boolean(mapas.chave) };
  });

  // ---------------------------------------------------------------- viagens
  app.post('/api/combustivel/viagens', admin, async (req, res) => {
    const e = corpoOu400(z.object({
      clienteId: uuid.optional(),
      pedidoId: uuid.nullish(),
      tipo: z.enum(TIPOS_MANUAIS),
      data: dataTxt,
      observacao: textoOpcional(250),
      kmManual: numeroTxt('Km', 0, 5000).nullish(),
    }), req, res);
    if (!e) return;
    const lojaId = req.usuario!.lojaId;
    let clienteId = e.clienteId;
    if (e.pedidoId) {
      const [p] = (await app.db.execute<{ clienteId: string }>(sql`
        SELECT cliente_id AS "clienteId" FROM pedidos WHERE id = ${e.pedidoId} AND loja_id = ${lojaId}`)).rows;
      if (!p) return res.code(404).send({ erro: 'Pedido não encontrado.' });
      clienteId = p.clienteId;
    }
    if (!clienteId) return res.code(400).send({ erro: 'Informe o cliente ou o pedido.' });
    const [c] = (await app.db.execute(sql`SELECT 1 FROM clientes WHERE id = ${clienteId} AND loja_id = ${lojaId}`)).rows;
    if (!c) return res.code(404).send({ erro: 'Cliente não encontrado.' });
    if (e.tipo === 'OUTRA' && !e.kmManual) return res.code(400).send({ erro: 'Informe o km da ida e volta.' });
    if (e.data > hojeLoja()) return res.code(400).send({ erro: 'A viagem não pode ser no futuro.' });
    const id = await criarViagem(app.db, {
      lojaId, clienteId, pedidoId: e.pedidoId ?? null, tipo: e.tipo as TipoViagem, data: e.data,
      observacao: e.observacao ?? null, kmManual: e.kmManual ?? null, usuarioId: req.usuario!.id,
    });
    return res.code(201).send({ viagem: await calcularViagem(app.db, mapas, lojaId, id) });
  });

  app.post<{ Params: { id: string } }>('/api/combustivel/viagens/:id/calcular', admin, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    const refazer = z.object({ refazer: z.boolean().default(false) }).safeParse(req.body ?? {});
    try { return { viagem: await calcularViagem(app.db, mapas, req.usuario!.lojaId, req.params.id, refazer.success && refazer.data.refazer) }; }
    catch (e) { return falhar(res, e); }
  });

  app.post<{ Params: { id: string } }>('/api/combustivel/viagens/:id/km', admin, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    const e = corpoOu400(z.object({ trecho: z.number().int().min(0).max(10), km: numeroTxt('Km', 0, 5000) }), req, res);
    if (!e) return;
    try { return { viagem: await definirKmTrecho(app.db, req.usuario!.lojaId, req.params.id, e.trecho, e.km) }; }
    catch (err) { return falhar(res, err); }
  });

  app.put<{ Params: { id: string } }>('/api/combustivel/viagens/:id', admin, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    const e = corpoOu400(z.object({ data: dataTxt.optional(), observacao: z.string().trim().max(250).nullish() }), req, res);
    if (!e) return;
    if (e.observacao === '') e.observacao = null;
    if (e.data && e.data > hojeLoja()) return res.code(400).send({ erro: 'A viagem não pode ser no futuro.' });
    try { await editarViagem(app.db, req.usuario!.lojaId, req.params.id, e); return { ok: true }; }
    catch (err) { return falhar(res, err); }
  });

  app.delete<{ Params: { id: string } }>('/api/combustivel/viagens/:id', admin, async (req, res) => {
    if (!idOk(req.params.id, res)) return;
    try { await apagarViagem(app.db, req.usuario!.lojaId, req.params.id); return { ok: true }; }
    catch (e) { return falhar(res, e); }
  });
}
