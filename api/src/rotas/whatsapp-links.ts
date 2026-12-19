import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { lerLogo } from '../empresas/identidade.js';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { ambienteDaConversa, ErroWa } from '../whatsapp/servico.js';
import { categoriaDaChave, ehChaveLink, nomeDaChave, type ChaveLink } from '../whatsapp/links/chaves.js';
import { ESTADOS, garantirLinks, lerConfigLinks, lerLinks, relatorioLinks, salvarConfigLinks, salvarLink, testarLink, type LinkCadastro } from '../whatsapp/links/cadastro.js';

/**
 * Painel dos links do site no robô do WhatsApp (0.0.151, Gabriel 19/12/2026). Só o Presidente (permissão 'gerente.permissoes',
 * a mesma do painel do WhatsApp), sempre da empresa do usuário. Nada de segredo sai daqui.
 */
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function paraTela(l: LinkCadastro) {
  const cat = categoriaDaChave(l.chave);
  return {
    chave: l.chave, nome: nomeDaChave(l.chave), tipo: cat ? 'MODELO' : 'GERAL', categoria: cat,
    urlOficial: l.urlOficial, urlTeste: l.urlTeste, ativoOficial: l.ativoOficial, ativoTeste: l.ativoTeste, fotosReais: l.fotosReais,
    oficial: l.of, teste: l.te, atualizadoPor: l.atualizadoPor, atualizadoEm: l.atualizadoEm,
  };
}

export async function rotasWhatsappLinks(app: FastifyInstance) {
  /** Logo da empresa para o cartão do Instagram (a Meta busca a imagem sem login). Público, só a logo, nada mais. */
  app.get('/api/whatsapp/logo-cartao/:lojaId', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, res) => {
    const { lojaId } = req.params as { lojaId: string };
    if (!/^[0-9a-f-]{36}$/i.test(lojaId)) return res.code(404).send({ erro: 'Não encontrada.' });
    const l = await lerLogo(app.db, lojaId);
    if (!l) return res.code(404).send({ erro: 'Não encontrada.' });
    return res.header('content-type', l.tipo).header('cache-control', 'public, max-age=86400').send(l.dados);
  });

  const adm = { preHandler: exigir('gerente.permissoes') };
  const loja = (req: { usuario: { lojaId: string } | null }) => req.usuario!.lojaId;
  const falhar = (res: FastifyReply, e: unknown) => {
    if (e instanceof ErroWa) return res.code(e.status).send({ erro: e.message });
    throw e;
  };
  const chaveDe = (v: string): ChaveLink | null => (ehChaveLink(v) ? v : null);

  const painel = async (l: string) => {
    await garantirLinks(app.db, l);
    const c = await lerConfigLinks(app.db, l);
    const phone = app.config.whatsapp?.phoneNumberId;
    return {
      estado: c.estado, dominioOficial: c.dominioOficial, dominioTeste: c.dominioTeste, instagramEmpresa: c.instagramEmpresa,
      // o número que o servidor usa agora é de teste? (só diz sim/não; os ids nunca saem do servidor)
      numeroAtualETeste: ambienteDaConversa(phone, { numerosTeste: app.config.whatsapp?.numerosTeste }) === 'TESTE',
      links: (await lerLinks(app.db, l)).map(paraTela),
    };
  };

  app.get('/api/whatsapp/links', adm, async (req) => painel(loja(req)));

  app.put('/api/whatsapp/links/config', adm, async (req, res) => {
    const c = z.object({
      estado: z.enum(ESTADOS as [string, ...string[]]), dominioOficial: z.string().trim().max(120).nullable(), dominioTeste: z.string().trim().max(120).nullable(),
    }).partial().safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      await salvarConfigLinks(app.db, loja(req), req.usuario!.id, c.data as Parameters<typeof salvarConfigLinks>[3]);
    } catch (e) { return falhar(res, e); }
    return painel(loja(req));
  });

  app.get('/api/whatsapp/links/relatorio', adm, async (req, res) => {
    const q = z.object({ ambiente: z.enum(['TESTE', 'REAL']), desde: dia.optional(), ate: dia.optional() }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Informe o ambiente (TESTE ou REAL) e, se quiser, desde/ate no formato AAAA-MM-DD.' });
    return relatorioLinks(app.db, loja(req), q.data);
  });

  app.put<{ Params: { chave: string } }>('/api/whatsapp/links/:chave', adm, async (req, res) => {
    const chave = chaveDe(req.params.chave);
    if (!chave) return res.code(404).send({ erro: 'Link não encontrado.' });
    const c = z.object({
      urlOficial: z.string().trim().max(400).nullable(), urlTeste: z.string().trim().max(400).nullable(),
      fotosReais: z.boolean(), ativoOficial: z.boolean(), ativoTeste: z.boolean(),
    }).partial().strict().safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const l = await salvarLink(app.db, loja(req), req.usuario!.id, chave, c.data);
      return { link: paraTela(l) };
    } catch (e) { return falhar(res, e); }
  });

  /** Confere AGORA as URLs preenchidas (a conferência chama o site: limite baixo por minuto). */
  app.post<{ Params: { chave: string } }>('/api/whatsapp/links/:chave/testar', { ...adm, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, res) => {
    const chave = chaveDe(req.params.chave);
    if (!chave) return res.code(404).send({ erro: 'Link não encontrado.' });
    await garantirLinks(app.db, loja(req));
    const r = await testarLink(app.db, loja(req), chave);
    return { oficial: r.oficial ?? null, teste: r.teste ?? null, link: paraTela(r.link) };
  });
}
