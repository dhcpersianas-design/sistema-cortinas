import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { mensagemErro } from '../cadastros/campos.js';
import {
  ajustarSaldo, avisoDoOrcamento, avisoDoPedido, candidatos, configurarItem, ErroEstoque, estornarMovimento, listarEstoque, listarMovimentos,
  LOCAIS, MOMENTOS, previaDoPedido, registrarEntrada,
} from '../estoque/servico.js';
import { lerCabecalho, noEscopo } from '../orcamentos/servico.js';
import { lerPedido, pedidoNoEscopo } from '../pedidos/servico.js';

/**
 * Estoque de insumos (Gabriel, 17/12/2026). Ver, entrada, ajuste e inventário: quem gerencia compras (Presidente e Funcionário);
 * a entrada também exige o Financeiro (ela lança a conta a pagar). Marcar um produto como "controla estoque": só quem edita o catálogo.
 * Custo médio e custo dos movimentos só aparecem com "Pode ver custos". Regras e contas em estoque/servico.ts.
 */
const uuid = z.uuid();
const numero = z.string().trim().regex(/^-?\d+([.,]\d{1,4})?$/, 'Número inválido').transform((v) => v.replace(',', '.'));
const positivo = numero.refine((v) => Number(v) > 0, 'Informe um valor maior que zero');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');

export async function rotasEstoque(app: FastifyInstance) {
  const gerir = { preHandler: exigir('compras.gerenciar') };
  const falhar = (res: FastifyReply, e: unknown) => {
    if (e instanceof ErroEstoque) return res.code(e.status).send({ erro: e.message });
    throw e;
  };
  const semCusto = <T extends Record<string, unknown>>(req: { usuario: Parameters<typeof pode>[0] | null }, x: T): T => {
    if (pode(req.usuario!, 'custos.ver')) return x;
    const y: Record<string, unknown> = { ...x };
    for (const k of ['custoMedio', 'custoUnitario', 'custoTotal']) delete y[k];
    return y as T;
  };

  app.get('/api/estoque', gerir, async (req) => {
    const todos = await listarEstoque(app.db, req.usuario!.lojaId, { incluirDesligados: true });
    const ativos = todos.filter((i) => i.ativo);
    return {
      itens: todos.map((i) => semCusto(req, i)),
      alertas: ativos.filter((i) => i.situacao !== 'OK').length,
      podeConfigurar: pode(req.usuario!, 'catalogo.editar'), podeComprar: pode(req.usuario!, 'financeiro.gerenciar'), vendoCustos: pode(req.usuario!, 'custos.ver'),
    };
  });

  app.get('/api/estoque/candidatos', { preHandler: exigir('catalogo.editar') }, async (req, res) => {
    const q = z.object({ busca: z.string().trim().min(2).max(60) }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Digite ao menos 2 letras para buscar.' });
    return { produtos: await candidatos(app.db, req.usuario!.lojaId, q.data.busca) };
  });

  app.get<{ Params: { produtoId: string } }>('/api/estoque/:produtoId/movimentos', gerir, async (req, res) => {
    if (!uuid.safeParse(req.params.produtoId).success) return res.code(404).send({ erro: 'Item não encontrado.' });
    const lista = await listarMovimentos(app.db, req.usuario!.lojaId, req.params.produtoId, 200);
    return { movimentos: lista.map((m) => semCusto(req, m)) };
  });

  app.put<{ Params: { produtoId: string } }>('/api/estoque/itens/:produtoId', { preHandler: exigir('catalogo.editar') }, async (req, res) => {
    if (!uuid.safeParse(req.params.produtoId).success) return res.code(404).send({ erro: 'Produto não encontrado.' });
    const c = z.object({
      embalagem: z.string().trim().min(1).max(30).default('pacote'), fatorEmbalagem: positivo, local: z.enum(LOCAIS),
      minimo: numero.refine((v) => Number(v) >= 0, 'O mínimo não pode ser negativo').default('0'), baixaEm: z.enum(MOMENTOS), ativo: z.boolean().default(true),
    }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return semCusto(req, await configurarItem(app.db, req.usuario!, req.params.produtoId, c.data) as unknown as Record<string, unknown>); } catch (e) { return falhar(res, e); }
  });

  app.post('/api/estoque/entradas', { preHandler: [exigir('compras.gerenciar'), exigir('financeiro.gerenciar')] }, async (req, res) => {
    const c = z.object({
      produtoId: uuid, data: dia, embalagens: positivo.optional(), quantidade: positivo.optional(), custoTotal: positivo,
      fornecedorId: uuid.nullish(), vencimento: dia.nullish(), pago: z.boolean().default(false), contaFinanceiraId: uuid.nullish(),
      observacoes: z.string().trim().max(300).optional(),
    }).refine((x) => !!x.embalagens || !!x.quantidade, 'Informe quantos pacotes/rolos foram comprados.').safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return await registrarEntrada(app.db, req.usuario!, c.data); } catch (e) { return falhar(res, e); }
  });

  app.post('/api/estoque/ajustes', gerir, async (req, res) => {
    const c = z.object({ produtoId: uuid, contagem: numero.optional(), diferenca: numero.optional(), motivo: z.string().trim().min(3, 'Informe o motivo').max(300), data: dia.optional() }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return await ajustarSaldo(app.db, req.usuario!, c.data); } catch (e) { return falhar(res, e); }
  });

  app.post<{ Params: { id: string } }>('/api/estoque/movimentos/:id/estornar', gerir, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Movimento não encontrado.' });
    const c = z.object({ motivo: z.string().trim().min(3, 'Informe o motivo').max(300) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return await estornarMovimento(app.db, req.usuario!, req.params.id, c.data.motivo); } catch (e) { return falhar(res, e); }
  });

  // Prévia da baixa do pedido (o que sai do estoque) e aviso de saldo: quem vê o pedido/orçamento.
  app.get<{ Params: { id: string } }>('/api/pedidos/:id/estoque', { preHandler: exigir('pedidos.proprios') }, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Pedido não encontrado.' });
    const p = await lerPedido(app.db, req.params.id);
    if (!p || !pedidoNoEscopo(req.usuario!, p)) return res.code(404).send({ erro: 'Pedido não encontrado.' });
    const q = z.object({ momento: z.enum(['COSTURA', 'INSTALACAO']).optional() }).safeParse(req.query);
    const linhas = await previaDoPedido(app.db, p.lojaId, p.id, q.success ? q.data.momento : undefined);
    return { linhas, aviso: await avisoDoPedido(app.db, p.lojaId, p.id) };
  });

  app.get<{ Params: { id: string } }>('/api/orcamentos/:id/estoque', { preHandler: exigir('orcamentos.proprios') }, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const c = await lerCabecalho(app.db, req.params.id);
    if (!c || !noEscopo(req.usuario!, c)) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    return { aviso: await avisoDoOrcamento(app.db, c.lojaId, c.id) };
  });
}
