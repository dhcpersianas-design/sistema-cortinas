import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { pode } from '../auth/permissoes.js';
import { MSG_SEM_ACESSO } from '../auth/plugin.js';
import type { UsuarioSessao } from '../auth/sessao.js';

/**
 * Aprovação de modelos prontos de cortina e de persiana (Gabriel, 09/12/2026).
 * - Quem tem `catalogo.editar` (Administrador; Gerente Geral conforme os interruptores) cria já APROVADO e aprova os dos outros.
 * - Quem só tem `modelos.criar` (Master Vendas) cria PENDENTE ("Aguardando aprovação do administrador"): o modelo NÃO aparece no seletor
 *   do orçamento (a listagem normal só devolve APROVADO) e o servidor recusa item de orçamento que use um modelo pendente.
 * - O Master só edita e exclui os PRÓPRIOS modelos ainda pendentes; modelo aprovado é do administrador.
 */
export type TabelaModelo = 'modelos_cortina' | 'modelos_persiana';
const ehAprovador = (u: UsuarioSessao) => pode(u, 'catalogo.editar');

export const aprovacaoDoNovo = (u: UsuarioSessao): 'APROVADO' | 'PENDENTE' => (ehAprovador(u) ? 'APROVADO' : 'PENDENTE');

/** Colunas extras para o SELECT de listagem. */
export const COLUNAS_APROVACAO = sql`, aprovacao, criado_por_id AS "criadoPorId", aprovado_em AS "aprovadoEm"`;

/**
 * Filtro da listagem: aprovador com `?inativos=1` vê tudo (inclui pendentes para aprovar); Master com `?meus=1` vê os aprovados
 * ativos mais os próprios pendentes (tela de modelos); o seletor do orçamento (sem parâmetro) só recebe APROVADO e ativo.
 */
export function filtroListagem(u: UsuarioSessao, q: { inativos?: string; meus?: string }): SQL {
  if (q.inativos === '1' && ehAprovador(u)) return sql`loja_id = ${u.lojaId}`;
  if (q.meus === '1' && pode(u, 'modelos.criar') && !ehAprovador(u)) {
    return sql`loja_id = ${u.lojaId} AND ((ativo AND aprovacao = 'APROVADO') OR (aprovacao = 'PENDENTE' AND criado_por_id = ${u.id}))`;
  }
  return sql`loja_id = ${u.lojaId} AND ativo AND aprovacao = 'APROVADO'`;
}

/** preHandler de PUT/DELETE: aprovador livre; Master só o próprio modelo ainda pendente. */
export function exigirDonoOuAprovador(app: FastifyInstance, tabela: TabelaModelo) {
  return async (req: FastifyRequest, res: FastifyReply) => {
    const u = req.usuario;
    if (!u) return res.code(401).send({ erro: 'Faça login para continuar.' });
    if (ehAprovador(u)) return;
    if (!pode(u, 'modelos.criar')) return res.code(403).send({ erro: MSG_SEM_ACESSO });
    const id = (req.params as { id?: string }).id ?? '';
    if (!z.uuid().safeParse(id).success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const { rows } = await app.db.execute(sql`SELECT 1 FROM ${sql.raw(tabela)} WHERE id = ${id} AND loja_id = ${u.lojaId} AND aprovacao = 'PENDENTE' AND criado_por_id = ${u.id}`);
    if (rows.length === 0) return res.code(403).send({ erro: 'Modelo já aprovado ou de outra pessoa: só o administrador altera.' });
  };
}

/** POST <caminho>/:id/aprovar (só quem tem `catalogo.editar`). */
export function rotaAprovar(app: FastifyInstance, tabela: TabelaModelo, caminho: string) {
  app.post<{ Params: { id: string } }>(`${caminho}/:id/aprovar`, async (req, res) => {
    const u = req.usuario;
    if (!u) return res.code(401).send({ erro: 'Faça login para continuar.' });
    if (!ehAprovador(u)) return res.code(403).send({ erro: MSG_SEM_ACESSO });
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const { rows } = await app.db.execute(sql`UPDATE ${sql.raw(tabela)} SET aprovacao = 'APROVADO', aprovado_por_id = ${u.id}, aprovado_em = NOW(), atualizado_em = NOW()
      WHERE id = ${req.params.id} AND loja_id = ${u.lojaId} AND aprovacao = 'PENDENTE' RETURNING id`);
    if (rows.length === 0) return res.code(404).send({ erro: 'Modelo não encontrado ou já aprovado.' });
    return { id: req.params.id, aprovacao: 'APROVADO' };
  });
}
