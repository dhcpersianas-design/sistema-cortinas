import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { sql } from 'drizzle-orm';
import { ANTES_PRODUTO, REGRAS, type Regra } from './regras.js';
import { fotoDoAlvo, nomeDoAlvo, registrar } from './servico.js';

interface Estado { regra: Regra; chave: string; alvo: string | null; antes: Record<string, unknown> | null; fotoAntes?: boolean }
declare module 'fastify' {
  interface FastifyRequest { auditoria?: Estado }
}

const METODOS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function pegar(req: FastifyRequest): Estado | null {
  if (!METODOS.has(req.method)) return null;
  const url = req.routeOptions?.url;
  const chave = url ? `${req.method} ${url}` : '';
  const regra = REGRAS[chave];
  return regra ? { regra, chave, alvo: null, antes: null } : null;
}

/** Grava no log de auditoria, sozinho, toda ação da lista (REGRAS) que terminou com sucesso. */
export const pluginAuditoria = fp(async (app: FastifyInstance) => {
  // Antes da ação: guarda o nome do alvo (some depois de excluir) e o preço/custo anterior.
  app.addHook('preHandler', async (req) => {
    const e = pegar(req);
    if (!e || !req.usuario) return;
    req.auditoria = e;
    try {
      const id = (req.params as { id?: string } | undefined)?.id;
      if (e.regra.alvo && id) e.alvo = await nomeDoAlvo(app.db, e.regra.alvo, id);
      if (e.regra.snapshot && id) {
        const f = await fotoDoAlvo(app.db, e.regra.snapshot, id);
        e.antes = f?.dados ?? null; e.alvo = f?.alvo ?? null; e.fotoAntes = true;
      }
      if (ANTES_PRODUTO.has(e.chave) && id && /^[0-9a-f-]{36}$/i.test(id)) {
        const { rows } = await app.db.execute(sql`SELECT preco_venda_unitario AS "precoVendaUnitario", custo_unitario AS "custoUnitario", disponibilidade FROM produtos WHERE id = ${id}`);
        e.antes = (rows[0] as Record<string, unknown>) ?? null;
      }
    } catch (erro) { app.log.error(erro); }
  });

  // Depois da ação (resposta 2xx): grava o registro.
  app.addHook('onSend', async (req, res, payload) => {
    const e = req.auditoria;
    if (!e || !req.usuario || res.statusCode < 200 || res.statusCode >= 300) return payload;
    try {
      const corpo = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      let resp: Record<string, unknown> = {};
      if (typeof payload === 'string' && payload.length < 200_000 && payload.startsWith('{')) {
        try { resp = JSON.parse(payload) as Record<string, unknown>; } catch { /* resposta que não é JSON */ }
      }
      let { tipo } = e.regra;
      let acao: string;
      if (typeof e.regra.acao === 'function') { const r = e.regra.acao(corpo); acao = r.acao; tipo = r.tipo ?? tipo; } else acao = e.regra.acao;

      let alvo = e.alvo;
      if (!alvo && e.regra.alvo) {
        const sub = resp[e.regra.alvo] as { id?: unknown } | undefined;
        alvo = await nomeDoAlvo(app.db, e.regra.alvo, sub?.id ?? resp.id);
      }
      let depoisFoto: Record<string, unknown> | null = null;
      if (e.regra.snapshot) {
        const chaveResp = { servico: 'servico', reuniao: 'compromisso', medicao: 'visita', orcamento: 'orcamento', cliente: 'cliente', postagem: 'postagem', pedido: 'pedido', modelo: 'modelo' }[e.regra.snapshot];
        const idAlvo = (req.params as { id?: string } | undefined)?.id ?? (resp[chaveResp] as { id?: unknown } | undefined)?.id;
        const f = await fotoDoAlvo(app.db, e.regra.snapshot, idAlvo);
        depoisFoto = f?.dados ?? null;
        alvo = f?.alvo ?? alvo;
      }
      const enviado: Record<string, unknown> = {};
      for (const k of e.regra.corpo ?? []) if (corpo[k] !== undefined) enviado[k] = corpo[k];
      // Preço: mostra "antes" e "depois" lado a lado.
      const detalhes: Record<string, unknown> = e.regra.snapshot ? { antes: e.antes, depois: depoisFoto }
        : e.antes ? { antes: e.antes, depois: enviado } : enviado;
      await registrar(app.db, { tipo, acao, alvo, detalhes, usuario: req.usuario, ip: req.ip }, app.log);
    } catch (erro) { app.log.error(erro); }
    return payload;
  });
});
