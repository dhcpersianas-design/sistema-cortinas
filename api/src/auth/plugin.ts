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
const METODOS_LEITURA = new Set(['GET', 'HEAD', 'OPTIONS']);
const ROTAS_LIVRES_GERENTE = ['/api/auth/', '/api/preferencias', '/api/calculo', '/api/chat/'];

/** Lê o cookie de sessão em toda requisição e preenche `request.usuario`. */
export const pluginAutenticacao = fp(async (app: FastifyInstance) => {
  app.decorateRequest('usuario', null);
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[COOKIE_SESSAO];
    req.usuario = token ? await lerSessao(app.db, token, app.config.sessaoDias) : null;
  });
  // Gerente Geral: só visualiza. Qualquer gravação é recusada aqui, em todas as rotas (criar/editar/excluir, preço,
  // usuário, liberação de margem). Ficam livres (o chat é só conversa, não altera dados do negócio): sair, pingar, trocar a própria senha, preferências de menu e o cálculo (não grava).
  app.addHook('preHandler', async (req, res) => {
    if (req.usuario?.perfil !== 'GERENTE' || METODOS_LEITURA.has(req.method)) return;
    if (ROTAS_LIVRES_GERENTE.some((r) => req.url.startsWith(r))) return;
    return res.code(403).send({ erro: MSG_SEM_ACESSO });
  });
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
