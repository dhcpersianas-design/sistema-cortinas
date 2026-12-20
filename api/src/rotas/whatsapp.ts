import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { carregarManual } from '../whatsapp/robo/manual.js';
import { usuarioDoRobo } from '../whatsapp/robo/ferramentas.js';
import { listarPropostasRobo, resumoDiarioPropostasRobo } from '../whatsapp/robo/proposta.js';
import { assinaturaValida, verifyTokenValido } from '../whatsapp/meta.js';
import {
  enviarTexto, ErroWa, lerConfigPainel, lerConversa, lerMidia, listarConversas, listarLog, marcarComoLida, MODOS, MODOS_PROPOSTA, pausarConversa, pausarGeral, resetarConversaTeste,
  processarWebhook, resumoUso, retomarConversa, retomarGeral, salvarConfigPainel, type PayloadMeta,
} from '../whatsapp/servico.js';

/**
 * WhatsApp com IA, base (0.0.136).
 *  - Webhook da Meta: PÚBLICO, mas só aceita corpo com assinatura X-Hub-Signature-256 válida (App Secret). Responde 200 só depois de gravar.
 *    Fica em /api/whatsapp/webhook para passar pelo mesmo domínio e proxy do sistema (sem rota nova no Easypanel).
 *  - Painel (conversas, controles, log): só o Presidente (permissão 'gerente.permissoes', a mesma do Token da API).
 * Segredos só em variáveis de ambiente; nada disso vai para a tela, o log ou o banco.
 */
const uuid = z.uuid();
const decimal = (min: number, max: number) => z.string().trim().regex(/^\d+([.,]\d{1,4})?$/, 'Número inválido').transform((v) => v.replace(',', '.'))
  .refine((v) => Number(v) >= min && Number(v) <= max, `Use um valor entre ${min} e ${max}`);

declare module 'fastify' {
  interface FastifyRequest { corpoCru?: Buffer }
}

export async function rotasWhatsapp(app: FastifyInstance) {
  // ── Webhook (escopo próprio: só aqui o JSON é lido como bytes crus para conferir a assinatura) ──
  await app.register(async (wh) => {
    wh.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 2 * 1024 * 1024 }, (req, corpo, feito) => {
      req.corpoCru = corpo as Buffer;
      try { feito(null, corpo.length ? JSON.parse(corpo.toString('utf8')) : {}); } catch { feito(null, null); }
    });

    /** Verificação do cadastro do webhook na Meta (GET com hub.challenge). */
    wh.get('/api/whatsapp/webhook', async (req, res) => {
      const c = app.config.whatsapp;
      if (!c?.verifyToken) return res.code(503).send({ erro: 'WhatsApp não configurado.' });
      const q = req.query as Record<string, string | undefined>;
      if (q['hub.mode'] !== 'subscribe' || !verifyTokenValido(q['hub.verify_token'], c.verifyToken) || !q['hub.challenge']) return res.code(403).send({ erro: 'Verificação recusada.' });
      return res.type('text/plain').send(String(q['hub.challenge']).slice(0, 200));
    });

    wh.post('/api/whatsapp/webhook', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, res) => {
      const c = app.config.whatsapp;
      if (!c?.appSecret || !c.phoneNumberId) return res.code(503).send({ erro: 'WhatsApp não configurado.' });
      const cru = req.corpoCru;
      if (!cru || !assinaturaValida(cru, req.headers['x-hub-signature-256'] as string | undefined, c.appSecret)) {
        app.log.warn({ ip: req.ip }, 'whatsapp: webhook recusado (assinatura ausente ou inválida)');
        return res.code(401).send({ erro: 'Assinatura inválida.' });
      }
      if (!req.body || typeof req.body !== 'object') return res.code(400).send({ erro: 'Corpo inválido.' });
      const r = await processarWebhook(app.db, c, req.body as PayloadMeta);
      return { ok: true, ...r };
    });
  });

  // ── Painel (Presidente) ──
  const adm = { preHandler: exigir('gerente.permissoes') };
  const falhar = (res: FastifyReply, e: unknown) => {
    if (e instanceof ErroWa) return res.code(e.status).send({ erro: e.message });
    throw e;
  };
  const loja = (req: { usuario: { lojaId: string } | null }) => req.usuario!.lojaId;
  const idValido = (id: string) => uuid.safeParse(id).success;

  app.get('/api/whatsapp/painel', adm, async (req) => {
    const c = app.config.whatsapp;
    const l = loja(req);
    return {
      config: await lerConfigPainel(app.db, l), uso: await resumoUso(app.db, l),
      manual: { versaoEmVigor: carregarManual().versao },
      // só se existem; os valores nunca saem do servidor
      servidor: { chaveIa: !!c?.anthropicKey, usuarioRobo: !!c && !!(await usuarioDoRobo({ db: app.db, cfg: c, lojaId: l })), token: !!c?.token, appSecret: !!c?.appSecret, verifyToken: !!c?.verifyToken, phoneNumberId: !!c?.phoneNumberId, lojaConfigurada: c?.lojaId === l, caminhoWebhook: '/api/whatsapp/webhook' },
    };
  });

  app.put('/api/whatsapp/config', adm, async (req, res) => {
    const c = z.object({
      modo: z.enum(MODOS), horaInicio: z.number().int().min(0).max(23), horaFim: z.number().int().min(1).max(24),
      tetoMensalBrl: decimal(1, 100000), cambioUsdBrl: decimal(1, 50), modeloIa: z.string().trim().regex(/^claude-[a-z0-9.-]{2,50}$/, 'Nome de modelo inválido'),
      precoEntradaUsd: decimal(0, 1000), precoSaidaUsd: decimal(0, 1000), precoCacheUsd: decimal(0, 1000), modoPropostaRobo: z.enum(MODOS_PROPOSTA),
    }).partial().safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return { config: await salvarConfigPainel(app.db, loja(req), req.usuario!.id, c.data), uso: await resumoUso(app.db, loja(req)) }; } catch (e) { return falhar(res, e); }
  });

  app.post('/api/whatsapp/pausar', adm, async (req) => {
    const c = z.object({ motivo: z.string().trim().max(300).optional() }).safeParse(req.body ?? {});
    await pausarGeral(app.db, loja(req), (c.success && c.data.motivo) || 'Pausado pelo Presidente', req.usuario!.id);
    return { config: await lerConfigPainel(app.db, loja(req)) };
  });

  app.post('/api/whatsapp/retomar', adm, async (req, res) => {
    try { await retomarGeral(app.db, loja(req), req.usuario!.id); } catch (e) { return falhar(res, e); }
    return { config: await lerConfigPainel(app.db, loja(req)) };
  });

  app.get('/api/whatsapp/conversas', adm, async (req) => {
    const q = z.object({ status: z.enum(['ROBO', 'PAUSADA', 'AGUARDANDO_GABRIEL', 'AGUARDANDO_APROVACAO', 'ENCERRADA']).optional(), busca: z.string().trim().max(60).optional() }).safeParse(req.query);
    return { conversas: await listarConversas(app.db, loja(req), q.success ? q.data : {}) };
  });

  app.get<{ Params: { id: string } }>('/api/whatsapp/conversas/:id', adm, async (req, res) => {
    if (!idValido(req.params.id)) return res.code(404).send({ erro: 'Conversa não encontrada.' });
    const r = await lerConversa(app.db, loja(req), req.params.id);
    if (!r) return res.code(404).send({ erro: 'Conversa não encontrada.' });
    await marcarComoLida(app.db, loja(req), req.params.id);
    return r;
  });

  app.post<{ Params: { id: string } }>('/api/whatsapp/conversas/:id/pausar', adm, async (req, res) => {
    if (!idValido(req.params.id)) return res.code(404).send({ erro: 'Conversa não encontrada.' });
    try { await pausarConversa(app.db, loja(req), req.params.id, req.usuario!.id, 'Pausada pelo Presidente'); } catch (e) { return falhar(res, e); }
    return (await lerConversa(app.db, loja(req), req.params.id))!;
  });

  app.post<{ Params: { id: string } }>('/api/whatsapp/conversas/:id/retomar', adm, async (req, res) => {
    if (!idValido(req.params.id)) return res.code(404).send({ erro: 'Conversa não encontrada.' });
    try { await retomarConversa(app.db, loja(req), req.params.id, req.usuario!.id); } catch (e) { return falhar(res, e); }
    return (await lerConversa(app.db, loja(req), req.params.id))!;
  });

  /** Zera a conversa para testar de novo (só modo Teste). Apaga mensagens e sugestões dela; o log fica. */
  app.post<{ Params: { id: string } }>('/api/whatsapp/conversas/:id/resetar', adm, async (req, res) => {
    if (!idValido(req.params.id)) return res.code(404).send({ erro: 'Conversa não encontrada.' });
    try { await resetarConversaTeste(app.db, loja(req), req.params.id, req.usuario!); } catch (e) { return falhar(res, e); }
    return (await lerConversa(app.db, loja(req), req.params.id))!;
  });

  /** Gabriel responde pelo sistema. Só texto; fora da janela de 24h a Meta não deixa (mensagem modelo vem depois). */
  app.post<{ Params: { id: string } }>('/api/whatsapp/conversas/:id/mensagens', { ...adm, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, res) => {
    if (!idValido(req.params.id)) return res.code(404).send({ erro: 'Conversa não encontrada.' });
    const c = z.object({ texto: z.string().trim().min(1, 'Escreva a mensagem').max(4096) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      return await enviarTexto(app.db, app.config.whatsapp!, { lojaId: loja(req), conversaId: req.params.id, texto: c.data.texto, origem: 'HUMANO', usuarioId: req.usuario!.id });
    } catch (e) { return falhar(res, e); }
  });

  /** Foto/áudio/PDF guardado. Só tipos conhecidos, sempre como anexo e sem adivinhação de tipo pelo navegador. */
  app.get<{ Params: { id: string } }>('/api/whatsapp/mensagens/:id/midia', adm, async (req, res) => {
    if (!idValido(req.params.id)) return res.code(404).send({ erro: 'Arquivo não encontrado.' });
    const m = await lerMidia(app.db, loja(req), req.params.id);
    if (!m) return res.code(404).send({ erro: 'Arquivo não encontrado.' });
    return res.header('Content-Type', m.tipo).header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', m.tipo.startsWith('image/') ? 'inline' : 'attachment').send(m.dados);
  });

  app.get('/api/whatsapp/log', adm, async (req, res) => {
    const q = z.object({ conversaId: z.uuid().optional(), clienteId: z.uuid().optional(), antes: z.iso.datetime({ offset: true }).optional() }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Filtro inválido.' });
    return { acoes: await listarLog(app.db, loja(req), q.data) };
  });

  /** Propostas do robô (PR C, 19/12/2026): lista + resumo diário, só leitura. Nada aqui dispara envio. */
  app.get('/api/whatsapp/propostas-robo', adm, async (req) => {
    const l = loja(req);
    return { propostas: await listarPropostasRobo(app.db, l), resumoDiario: await resumoDiarioPropostasRobo(app.db, l) };
  });
}
