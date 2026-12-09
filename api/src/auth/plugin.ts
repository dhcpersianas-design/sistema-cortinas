import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { COOKIE_SESSAO, lerSessao, type UsuarioSessao } from './sessao.js';
import { pode, type Permissao } from './permissoes.js';

declare module 'fastify' {
  interface FastifyRequest {
    usuario: UsuarioSessao | null;
  }
}

export const MSG_SEM_ACESSO = 'Acesso não autorizado para o seu perfil';
/** Lê o cookie de sessão em toda requisição e preenche `request.usuario`. */
export const pluginAutenticacao = fp(async (app: FastifyInstance) => {
  app.decorateRequest('usuario', null);
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[COOKIE_SESSAO];
    req.usuario = token ? await lerSessao(app.db, token, app.config.sessaoDias) : null;
  });
  // Gerente Geral não tem mais bloqueio de gravação (09/12/2026): só não envia pelo WhatsApp (permissão whatsapp.enviar).
});

/** preHandler: exige login e, opcionalmente, uma permissão. */
export function exigir(permissao?: Permissao) {
  return async (req: FastifyRequest, res: FastifyReply) => {
    if (!req.usuario) return res.code(401).send({ erro: 'Faça login para continuar.' });
    if (permissao && !pode(req.usuario, permissao)) {
      return res.code(403).send({ erro: MSG_SEM_ACESSO });
    }
  };
}
