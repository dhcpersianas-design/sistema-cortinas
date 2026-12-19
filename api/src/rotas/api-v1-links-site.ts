import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { Banco } from '../db/conexao.js';
import { registrar } from '../auditoria/servico.js';
import { ErroWa } from '../whatsapp/servico.js';
import { categoriaDaChave, ehChaveLink, nomeDaChave } from '../whatsapp/links/chaves.js';
import { garantirLinks, lerConfigLinks, lerLinks, relatorioLinks, salvarLink, type LinkCadastro } from '../whatsapp/links/cadastro.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly: links do site no robô do WhatsApp (0.0.151, Gabriel 19/12/2026). Mesmas regras de validação do painel (domínio da empresa,
 * https, sem encurtador, sem rascunho no campo oficial, Instagram só no campo dele).
 * A API só CADASTRA a URL: trocar a URL deixa aquele ambiente INATIVO (e limpa a conferência). Ativar, marcar "fotos reais" e mudar o estado do
 * recurso são só do Presidente, no painel. Sem DELETE. Permissão: a do Social Mídia (social.ver lê, social.editar grava), a que a Gabrielly já tem.
 */
export function registrarLinksSite(x: DepsFase2) {
  const { app, r, ErroApi, ler, u } = x;
  const db = app.db as unknown as Banco;
  const ver = { preHandler: exigir('social.ver') };
  const editar = { preHandler: exigir('social.editar') };
  const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).');

  const conferencia = (c: LinkCadastro['of']) => ({
    conferidoEm: c.conferidoEm, respondeu: c.ok, previaCompleta: c.previaOk, erro: c.erro, foraDeCirculacao: c.foraCirculacao, falhasSeguidas: c.falhas,
  });
  const paraApi = (l: LinkCadastro) => ({
    chave: l.chave, nome: nomeDaChave(l.chave), tipo: categoriaDaChave(l.chave) ? 'MODELO' : 'GERAL', categoria: categoriaDaChave(l.chave),
    urlOficial: l.urlOficial, urlTeste: l.urlTeste, ativoOficial: l.ativoOficial, ativoTeste: l.ativoTeste, fotosReais: l.fotosReais,
    conferenciaOficial: conferencia(l.of), conferenciaTeste: conferencia(l.te), atualizadoPor: l.atualizadoPor, atualizadoEm: l.atualizadoEm,
  });
  const resumo = (l: LinkCadastro) => ({ chave: l.chave, urlOficial: l.urlOficial, urlTeste: l.urlTeste, ativoOficial: l.ativoOficial, ativoTeste: l.ativoTeste });

  r.get('/api/v1/links-site', ver, async (req) => {
    const loja = u(req).lojaId;
    await garantirLinks(db, loja);
    const c = await lerConfigLinks(db, loja);
    const links = (await lerLinks(db, loja)).map(paraApi);
    return { estado: c.estado, dominioOficial: c.dominioOficial, dominioTeste: c.dominioTeste, total: links.length, links };
  });

  /** Modelos pedidos pelo cliente e sem página ativa no ambiente (padrão: REAL), o mais pedido primeiro. Rota fixa, antes de /:chave. */
  r.get('/api/v1/links-site/lacunas', ver, async (req) => {
    const q = ler(z.object({ desde: dia.optional(), ate: dia.optional(), ambiente: z.enum(['REAL', 'TESTE']).default('REAL') }), req.query);
    if (q.desde && q.ate && q.ate < q.desde) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
    const rel = await relatorioLinks(db, u(req).lojaId, { ambiente: q.ambiente, desde: q.desde, ate: q.ate });
    return { ambiente: rel.ambiente, desde: rel.desde, ate: rel.ate, total: rel.lacunas.length, lacunas: rel.lacunas };
  });

  /** Só as URLs. Trocar a URL deixa aquele ambiente inativo e sem conferência; nada é ativado nem marcado como "fotos reais" por aqui. */
  r.put<{ Params: { chave: string } }>('/api/v1/links-site/:chave', editar, async (req) => {
    const chave = req.params.chave;
    if (!ehChaveLink(chave)) throw new ErroApi('Link não encontrado. Use uma das chaves da lista (GET /api/v1/links-site).', 404, 'NAO_ENCONTRADO');
    const b = ler(z.object({ urlOficial: z.string().trim().max(400).nullable(), urlTeste: z.string().trim().max(400).nullable() }).partial().strict(), req.body);
    if (b.urlOficial === undefined && b.urlTeste === undefined) throw new ErroApi('Envie urlOficial e/ou urlTeste.', 400, 'VALIDACAO');
    const loja = u(req).lojaId;
    await garantirLinks(db, loja);
    const antes = (await lerLinks(db, loja)).find((l) => l.chave === chave)!;
    let depois: LinkCadastro;
    try {
      depois = await salvarLink(db, loja, u(req).id, chave, { urlOficial: b.urlOficial, urlTeste: b.urlTeste });
    } catch (e) {
      if (e instanceof ErroWa) throw new ErroApi(e.message, e.status, e.status === 409 ? 'CONFLITO' : e.status === 404 ? 'NAO_ENCONTRADO' : 'VALIDACAO');
      throw e;
    }
    await registrar(db, { tipo: 'SISTEMA', acao: 'Link do site no robô editado (API)', alvo: nomeDaChave(chave), detalhes: { antes: resumo(antes), depois: resumo(depois) }, usuario: u(req), ip: req.ip }, app.log);
    return { link: paraApi(depois) };
  });
}
