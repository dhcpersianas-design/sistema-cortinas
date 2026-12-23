import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { clientes, usuarios } from '../db/schema.js';
import { exigir } from '../auth/plugin.js';
import { registrar } from '../auditoria/servico.js';
import { excluirClienteComHistorico, senhaConfere, vinculosDoCliente } from '../orcamentos/exclusao.js';
import { pode } from '../auth/permissoes.js';
import { mensagemErro, termoLike } from '../cadastros/campos.js';
import { soDigitos } from '../cadastros/validacao.js';
import { buscarCliente, colunas, corpoCriar, corpoEditar, criarCliente, editarCliente, escopoDeClientes, publico } from '../clientes/servico.js';

/**
 * CRM de clientes (especificação v1.1, seção 10).
 * - VENDEDOR vê e edita só os clientes dos quais é responsável (decisão do Gabriel).
 *   Quem cadastra vira o responsável; só o ADMIN transfere ou inativa.
 * - Busca tolerante a acentos por nome, telefone, e-mail, CPF/CNPJ, bairro/cidade
 *   e produtos comprados (descrição dos itens dos pedidos).
 * - O app offline gera o UUID no aparelho: reenviar o mesmo POST não duplica.
 */

const filtrosLista = z.object({
  q: z.string().trim().max(100).optional(),
  inativos: z.enum(['0', '1']).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
});

export async function rotasClientes(app: FastifyInstance) {
  /** Restrição de escopo: VENDEDOR só enxerga os próprios clientes. */
  function escopo(req: FastifyRequest): SQL {
    return escopoDeClientes(req.usuario!);
  }

  async function buscarUm(req: FastifyRequest, id: string) {
    return buscarCliente(app.db, req.usuario!, id);
  }

  // ---------------------------------------------------------------- lista e busca
  app.get('/api/clientes', { preHandler: exigir('clientes.ver') }, async (req, res) => {
    const f = filtrosLista.safeParse(req.query);
    if (!f.success) return res.code(400).send({ erro: mensagemErro(f.error) });
    const { q, inativos, limite } = f.data;
    const condicoes: (SQL | undefined)[] = [escopo(req)];
    // Na busca por texto os inativos também aparecem (com a etiqueta "inativo"): senão o cliente some da busca mas bloqueia o cadastro (WhatsApp/CPF único).
    if (inativos !== '1' && !q) condicoes.push(eq(clientes.ativo, true));
    let ordem: SQL = sql`${clientes.nomeBusca} ASC`;
    if (q) {
      const termo = sql`f_busca(${q})`;
      const like = termoLike(q);
      const digitos = soDigitos(q);
      const ou: SQL[] = [
        sql`${clientes.nomeBusca} LIKE f_busca(${like})`,
        sql`f_busca(COALESCE(${clientes.email}, '')) LIKE f_busca(${like})`,
        sql`f_busca(COALESCE(${clientes.bairro}, '') || ' ' || COALESCE(${clientes.cidade}, '')) LIKE f_busca(${like})`,
        // Produtos comprados: descrição comercial dos itens dos pedidos do cliente.
        sql`EXISTS (SELECT 1 FROM pedidos p JOIN orcamento_itens_compostos i ON i.orcamento_id = p.orcamento_id
             WHERE p.cliente_id = ${clientes.id} AND p.status_operacional <> 'CANCELADO'
               AND f_busca(i.descricao_comercial) LIKE f_busca(${like}))`,
      ];
      if (q.length >= 3) ou.push(sql`${clientes.nomeBusca} % ${termo}`); // erro de digitação (trigrama)
      if (digitos.length >= 4) {
        ou.push(sql`regexp_replace(${clientes.telefoneWhatsapp}, '\\D', '', 'g') LIKE ${'%' + digitos + '%'}`);
        ou.push(sql`regexp_replace(COALESCE(${clientes.telefoneSecundario}, ''), '\\D', '', 'g') LIKE ${'%' + digitos + '%'}`);
        ou.push(sql`${clientes.cpfCnpj} LIKE ${digitos + '%'}`);
      }
      condicoes.push(sql`(${sql.join(ou, sql` OR `)})`);
      ordem = sql`similarity(${clientes.nomeBusca}, ${termo}) DESC, ${clientes.nomeBusca} ASC`;
    }
    const linhas = await app.db.select(colunas).from(clientes)
      .leftJoin(usuarios, eq(usuarios.id, clientes.vendedorResponsavelId))
      .where(and(...condicoes)).orderBy(ordem).limit(limite);
    return { clientes: linhas.map(publico) };
  });

  /**
   * Pacote para uso offline: todos os clientes ativos do vendedor (ou da loja,
   * para o ADMIN), para busca e consulta no aparelho sem internet.
   */
  app.get('/api/clientes/pacote-offline', { preHandler: exigir('clientes.ver') }, async (req) => {
    const linhas = await app.db.select(colunas).from(clientes)
      .leftJoin(usuarios, eq(usuarios.id, clientes.vendedorResponsavelId))
      .where(and(escopo(req), eq(clientes.ativo, true))).orderBy(asc(clientes.nomeBusca));
    return { geradoEm: new Date().toISOString(), clientes: linhas.map(publico) };
  });

  // ---------------------------------------------------------------- ficha
  app.get<{ Params: { id: string } }>('/api/clientes/:id', { preHandler: exigir('clientes.ver') }, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Cliente não encontrado.' });
    const cliente = await buscarUm(req, req.params.id);
    if (!cliente) return res.code(404).send({ erro: 'Cliente não encontrado.' });

    const presencial = req.usuario!.perfil === 'PRESENCIAL';
    // Histórico de compras e instalações: um pedido por linha (vw_clientes_historico_pesquisa).
    type LinhaPedido = {
      pedidoId: string; numeroPedido: string; dataCompra: string; dataInstalacao: string | null;
      formaPagamento: string | null; valorTotal: string; status: string; produtos: string | null;
    };
    const { rows: pedidos } = await app.db.execute<LinhaPedido>(sql`
      SELECT pedido_id AS "pedidoId", numero_pedido AS "numeroPedido", data_compra AS "dataCompra",
             data_instalacao AS "dataInstalacao", forma_pagamento AS "formaPagamento",
             valor_total_final AS "valorTotal", status_operacional AS "status", produtos_comprados AS "produtos"
        FROM vw_clientes_historico_pesquisa
       WHERE cliente_id = ${cliente.id} AND pedido_id IS NOT NULL
         AND (${!presencial}::boolean OR pedido_id IN (SELECT id FROM pedidos WHERE vendedor_id = ${req.usuario!.id}))
       ORDER BY data_compra DESC`);
    // Presencial (23/12/2026): vê todos os clientes, mas só os pedidos DELE e sem forma de pagamento.
    if (presencial) for (const p of pedidos) p.formaPagamento = null;
    const veTodos = pode(req.usuario!, 'orcamentos.todos');
    const { rows: orcamentos } = await app.db.execute(sql`
      SELECT id, codigo_sequencial AS "codigo", versao, status, data_criacao AS "dataCriacao",
             valor_total_venda AS "valorTotal"
        FROM orcamentos
       WHERE cliente_id = ${cliente.id} AND (${veTodos}::boolean OR vendedor_id = ${req.usuario!.id})
       ORDER BY data_criacao DESC`);
    const instalacoes = pedidos.filter((p) => p.dataInstalacao).map((p) => ({
      pedidoId: p.pedidoId, numeroPedido: p.numeroPedido, dataInstalacao: p.dataInstalacao, produtos: p.produtos,
    }));
    return { cliente, historico: { pedidos, instalacoes, orcamentos } };
  });

  // ---------------------------------------------------------------- criar
  app.post('/api/clientes', { preHandler: exigir('clientes.editar') }, async (req, res) => {
    const corpo = corpoCriar.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    const r = await criarCliente(app.db, req.usuario!, corpo.data);
    return res.code(r.status).send(r.corpo);
  });

  // ---------------------------------------------------------------- editar
  app.patch<{ Params: { id: string } }>('/api/clientes/:id', { preHandler: exigir('clientes.editar') }, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Cliente não encontrado.' });
    const corpo = corpoEditar.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    const r = await editarCliente(app.db, req.usuario!, req.params.id, corpo.data);
    return res.code(r.status).send(r.corpo);
  });

  /**
   * Exclusão definitiva (Gabriel, 12/12/2026): só o Presidente (ADMIN), com a senha de exclusão
   * (SENHA_EXCLUSAO_PEDIDO). Sem vínculo: apaga direto. Com histórico: devolve o resumo do que será
   * apagado (409 exigeNome) e só exclui em cascata quando vier o nome do cliente digitado.
   */
  app.delete<{ Params: { id: string } }>('/api/clientes/:id', {
    preHandler: exigir('clientes.editar'),
    config: { rateLimit: { max: app.config.limiteLoginPorMinuto, timeWindow: '1 minute' } },
  }, async (req, res) => {
    const u = req.usuario!;
    if (u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Só o administrador exclui clientes.' });
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Cliente não encontrado.' });
    const corpo = z.object({ senha: z.string().max(200).optional(), nomeConfirmacao: z.string().max(300).optional() }).safeParse(req.body ?? {});
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    const atual = await buscarUm(req, req.params.id);
    if (!atual) return res.code(404).send({ erro: 'Cliente não encontrado.' });
    if (!senhaConfere(corpo.data.senha, app.config.senhaExclusaoPedido ?? '1234')) {
      return res.code(403).send({ erro: 'Senha de exclusão incorreta.' });
    }
    const id = atual.id;
    const v = await vinculosDoCliente(app.db, id);
    const NOMES: Record<string, string> = {
      orcamentos: 'orçamento(s)', pedidos: 'pedido(s) (com compras, produção e pós-venda)',
      financeiro_aberto: 'lançamento(s) financeiro(s) em aberto', medicoes: 'medição(ões)/instalação(ões)',
      reunioes: 'reunião(ões)', combustivel: 'viagem(ns) de combustível',
    };
    const itens = Object.entries(v).filter(([k, n]) => Number(n) > 0 && k !== 'financeiro_pago');
    const resumo = itens.map(([k, n]) => `${n} ${NOMES[k] ?? k}`);
    const pagos = Number(v.financeiro_pago ?? 0);
    if (pagos) resumo.push(`${pagos} lançamento(s) já pago(s)/recebido(s) ficam no financeiro, sem o nome do cliente`);
    const norm = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase();
    if (itens.length) {
      if (!corpo.data.nomeConfirmacao || norm(corpo.data.nomeConfirmacao) !== norm(atual.nomeCompleto)) {
        return res.code(409).send({
          erro: `Excluir apaga também: ${resumo.join('; ')}. Digite o nome do cliente para confirmar.`,
          exigeNome: true, nome: atual.nomeCompleto, vinculos: v, resumo,
        });
      }
      try { await excluirClienteComHistorico(app.db, u, id); } catch (e) {
        app.log.error(e);
        return res.code(409).send({ erro: 'Não foi possível excluir: algum registro ligado ao cliente não pôde ser removido. Nada foi apagado.' });
      }
    } else {
      try {
        await app.db.delete(clientes).where(and(eq(clientes.id, id), eq(clientes.lojaId, u.lojaId)));
      } catch {
        return res.code(409).send({ erro: 'Este cliente tem registros ligados a ele. Nada foi apagado.' });
      }
    }
    await registrar(app.db, {
      tipo: 'CLIENTE', acao: 'Cliente excluído', alvo: `Cliente ${atual.nomeCompleto}`,
      detalhes: { nome: atual.nomeCompleto, documento: atual.cpfCnpj ?? null, apagado: resumo.length ? resumo.join('; ') : 'só o cadastro' }, usuario: u, ip: req.ip,
    }, app.log);
    return { excluido: true, id };
  });

  // Lista curta de vendedores ativos para o ADMIN escolher o responsável.
  app.get('/api/clientes-vendedores', { preHandler: exigir('clientes.todos') }, async (req) => ({
    vendedores: await app.db.select({ id: usuarios.id, nome: usuarios.nome, perfil: usuarios.perfil }).from(usuarios)
      .where(and(eq(usuarios.lojaId, req.usuario!.lojaId), eq(usuarios.ativo, true))).orderBy(asc(usuarios.nome)),
  }));
}
