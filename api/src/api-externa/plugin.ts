import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { resolverToken } from './tokens.js';

declare module 'fastify' {
  interface FastifyRequest { apiTokenId?: string }
}

export const PREFIXO_ROTAS_API = '/api/v1/';

/** HTTPS de ponta a ponta: o proxy (Traefik) manda X-Forwarded-Proto; cada salto pode acrescentar ("https,http"), vale o primeiro (o do cliente). */
export function ehHttps(req: { protocol: string; headers: Record<string, string | string[] | undefined> }): boolean {
  if (req.protocol === 'https') return true;
  const h = req.headers['x-forwarded-proto'];
  return String(Array.isArray(h) ? h[0] : h ?? '').split(',')[0]!.trim().toLowerCase() === 'https';
}

/**
 * Autenticação da API (/api/v1/*): só Bearer. O cookie de sessão NÃO vale nesse prefixo e o token NÃO vale fora dele.
 * Exige HTTPS (X-Forwarded-Proto vindo do proxy; trustProxy está ligado). O usuário carregado tem as mesmas permissões do cadastro
 * (mesmo `pode()` da tela); o nome vai para a auditoria como "Nome (API)".
 * Registrar DEPOIS de pluginAutenticacao (este zera o usuário lido do cookie nas rotas da API).
 */
export const pluginApiExterna = fp(async (app: FastifyInstance) => {
  app.addHook('onRequest', async (req, res) => {
    const url = req.url.split('?')[0] ?? '';
    if (!url.startsWith(PREFIXO_ROTAS_API)) return;
    req.usuario = null;
    if (app.config.apiExigirHttps !== false && !ehHttps(req)) {
      return res.code(403).send({ erro: 'A API só aceita HTTPS.', codigo: 'HTTPS_OBRIGATORIO' });
    }
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!m) return res.code(401).send({ erro: 'Token ausente. Envie Authorization: Bearer <token>.', codigo: 'NAO_AUTENTICADO' });
    const r = await resolverToken(app.db, m[1]!);
    if (!r) return res.code(401).send({ erro: 'Token inválido, revogado ou usuário inativo.', codigo: 'NAO_AUTENTICADO' });
    req.usuario = { ...r.usuario, nome: `${r.usuario.nome} (API)` };
    req.apiTokenId = r.tokenId;
  });
});
