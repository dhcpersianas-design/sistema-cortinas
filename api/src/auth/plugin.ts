import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { COOKIE_SESSAO, lerSessao, type UsuarioSessao } from './sessao.js';
import { pode, type Permissao } from './permissoes.js';
import { atualizarSeVelho } from './interruptores.js';
import { atualizarPermissoesCargoSeVelho } from './permissoes-cargo.js';

declare module 'fastify' {
  interface FastifyRequest {
    usuario: UsuarioSessao | null;
  }
}

export const MSG_SEM_ACESSO = 'Acesso não autorizado para o seu perfil';
const METODOS_LEITURA = new Set(['GET', 'HEAD', 'OPTIONS']);
/**
 * Com o interruptor "Alterar produtos, preços, markup e taxas" DESLIGADO, o Gerente Geral só CONSULTA tabela de preço:
 * catálogo, taxas do financeiro, parâmetros e tabela de instalação (gravação recusada aqui). Ligado (padrão): livre.
 */
const ROTAS_SO_CONSULTA_GERENTE = ['/api/catalogo', '/api/financeiro/taxas', '/api/financeiro/parametros', '/api/tabela-instalacao'];
/** Lê o cookie de sessão em toda requisição e preenche `request.usuario`. */
export const pluginAutenticacao = fp(async (app: FastifyInstance) => {
  app.decorateRequest('usuario', null);
  app.addHook('onRequest', async (req) => {
    await atualizarSeVelho(app.db); // interruptores do Gerente Geral: valem na próxima ação
    await atualizarPermissoesCargoSeVelho(app.db); // permissões do Atendente por empresa: idem
    const token = req.cookies[COOKIE_SESSAO];
    req.usuario = token ? await lerSessao(app.db, token, app.config.sessaoDias, !!app.config.trocaEmpresaAtiva) : null;
  });
  app.addHook('preHandler', async (req, res) => {
    if (req.usuario?.perfil !== 'GERENTE' || METODOS_LEITURA.has(req.method)) return;
    if (pode(req.usuario, 'precos.editar')) return;
    if (ROTAS_SO_CONSULTA_GERENTE.some((r) => req.url.startsWith(r))) return res.code(403).send({ erro: MSG_SEM_ACESSO });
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
