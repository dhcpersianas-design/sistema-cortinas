import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { baixarServicoTerceirizado, estornarServicoTerceirizado } from '../financeiro/servico.js';
import { mensagemErro } from '../cadastros/campos.js';
import { cancelarDuplicatas, listarDuplicatas } from '../terceirizados/duplicatas.js';
import { COLUNAS, corpoServico as corpo, criarServico, data, editarServico, ErroServico, type Extra } from '../terceirizados/servico.js';
import { relatorioPdf, relatorioXlsx } from '../relatorios/exportar.js';
import type { Coluna, Linha, Relatorio } from '../relatorios/tipos.js';

/**
 * Serviços terceirizados (Gabriel, 08/12/2026): instalações de persianas feitas para OUTRA empresa.
 * Módulo independente (sem ligação com orçamentos, markup ou financeiro). Só administrador (`financeiro.gerenciar`).
 * Relatório "A receber": serviços com data dentro do período (inclusive as duas pontas), com o total somado.
 */
const statusQ = z.enum(['A_RECEBER', 'RECEBIDO', 'TODOS']).default('A_RECEBER');
const periodo = z.object({ de: data, ate: data, status: statusQ });

/** Filtro por status: A receber e Todos usam a data do serviço; Recebidos usam a data do recebimento (a baixa entra nos ganhos nessa data). */
const filtroStatus = (status: z.infer<typeof statusQ>, de: string, ate: string) =>
  status === 'RECEBIDO' ? sql`status = 'RECEBIDO' AND data_recebimento BETWEEN ${de}::date AND ${ate}::date`
  : status === 'A_RECEBER' ? sql`status = 'A_RECEBER' AND situacao <> 'CANCELADO' AND data_servico BETWEEN ${de}::date AND ${ate}::date`
  : sql`data_servico BETWEEN ${de}::date AND ${ate}::date`;

/** Colunas possíveis do relatório (a ordem aqui é a ordem no arquivo). Padrão: Cliente | Pedido | Produto | Total a receber. */
const TODAS: (Coluna & { campo: string })[] = [
  { chave: 'data', campo: 'dataServico', titulo: 'Data', tipo: 'data', peso: 0.8 },
  { chave: 'cliente', campo: 'cliente', titulo: 'Cliente', tipo: 'texto', peso: 1.4 },
  { chave: 'pedido', campo: 'pedido', titulo: 'Pedido', tipo: 'texto', peso: 0.7 },
  { chave: 'endereco', campo: 'endereco', titulo: 'Endereço', tipo: 'texto', peso: 1.6 },
  { chave: 'numero', campo: 'numero', titulo: 'Número', tipo: 'texto', peso: 0.6 },
  { chave: 'produto', campo: 'produto', titulo: 'Produto', tipo: 'texto', peso: 1.4 },
  { chave: 'quantidade', campo: 'quantidade', titulo: 'Quantidade', tipo: 'int', peso: 0.7 },
  { chave: 'total', campo: 'totalReceber', titulo: 'Total a receber', tipo: 'moeda', peso: 1 },
  { chave: 'recebimento', campo: 'dataRecebimento', titulo: 'Recebido em', tipo: 'data', peso: 0.8 },
];
const consulta = z.object({
  de: data, ate: data,
  colunas: z.string().max(200).optional(),
  formato: z.enum(['pdf', 'xlsx']).default('pdf'),
  status: statusQ,
});

export async function rotasServicosTerceirizados(app: FastifyInstance) {
  const admin = { preHandler: exigir('terceirizados.gerenciar') };
  const MSG_BAIXADO = 'Este serviço já foi recebido. Estorne a baixa antes de alterar ou excluir.';
  const jaBaixado = async (id: string, lojaId: string) =>
    (await app.db.execute(sql`SELECT 1 FROM servicos_terceirizados WHERE id = ${id} AND loja_id = ${lojaId} AND status = 'RECEBIDO'`)).rows.length > 0;

  app.get('/api/servicos-terceirizados', admin, async (req, res) => {
    const p = periodo.safeParse(req.query);
    if (!p.success) return res.code(400).send({ erro: 'Informe a data inicial e a data final.' });
    if (p.data.de > p.data.ate) return res.code(400).send({ erro: 'A data inicial não pode ser depois da data final.' });
    const lojaId = req.usuario!.lojaId;
    const { rows } = await app.db.execute(sql`SELECT ${COLUNAS} FROM servicos_terceirizados
      WHERE loja_id = ${lojaId} AND ${filtroStatus(p.data.status, p.data.de, p.data.ate)}
      ORDER BY data_servico, criado_em`);
    const { rows: t } = await app.db.execute(sql`SELECT COALESCE(SUM(total_receber), 0)::text AS total, COALESCE(SUM(quantidade), 0)::int AS pecas
      FROM servicos_terceirizados WHERE loja_id = ${lojaId} AND situacao <> 'CANCELADO' AND ${filtroStatus(p.data.status, p.data.de, p.data.ate)}`);
    const r = t[0] as { total: string; pecas: number };
    return { servicos: rows, total: r.total, pecas: r.pecas };
  });

  /** Relatório "A receber" em PDF ou XLSX: linha por linha, colunas escolhidas, total no fim. */
  app.get('/api/servicos-terceirizados/relatorio', admin, async (req, res) => {
    const p = consulta.safeParse(req.query);
    if (!p.success) return res.code(400).send({ erro: 'Informe a data inicial e a data final.' });
    const { de, ate, formato, status } = p.data;
    if (de > ate) return res.code(400).send({ erro: 'A data inicial não pode ser depois da data final.' });
    const recebidos = status === 'RECEBIDO';
    const pedidas = (p.data.colunas ?? (recebidos ? 'cliente,pedido,produto,recebimento,total' : 'cliente,pedido,produto,total')).split(',').map((x) => x.trim());
    const cols = TODAS.filter((c) => pedidas.includes(c.chave) && (recebidos || c.chave !== 'recebimento'));
    if (!cols.length) return res.code(400).send({ erro: 'Marque pelo menos uma coluna.' });
    const lojaId = req.usuario!.lojaId;
    const { rows } = await app.db.execute<Record<string, string | number>>(sql`SELECT ${COLUNAS} FROM servicos_terceirizados
      WHERE loja_id = ${lojaId} AND situacao <> 'CANCELADO' AND ${filtroStatus(status, de, ate)} ORDER BY data_servico, criado_em`);
    const { rows: t } = await app.db.execute<{ total: string; pecas: number }>(sql`SELECT COALESCE(SUM(total_receber), 0)::text AS total, COALESCE(SUM(quantidade), 0)::int AS pecas
      FROM servicos_terceirizados WHERE loja_id = ${lojaId} AND situacao <> 'CANCELADO' AND ${filtroStatus(status, de, ate)}`);
    const soma = t[0]!;
    const colunas: Coluna[] = cols.map(({ campo: _c, ...c }) => c);
    // Produto no relatório: principal + serviços adicionais ("Taxa de retorno (1x)").
    const produtoCom = (r: Record<string, string | number>) => {
      const ex = (r.extras ?? []) as unknown as Extra[];
      return [String(r.produto), ...ex.map((e) => `${e.descricao} (${e.quantidade}x)`)].join(' + ');
    };
    const linhas: Linha[] = rows.map((r) => Object.fromEntries(cols.map((c) => [c.chave, c.campo === 'produto' ? produtoCom(r) : (r[c.campo] as string | number)])));
    const totalLinha: Linha = Object.fromEntries(cols.map((c) => [c.chave, null]));
    totalLinha[cols[0]!.chave] = 'TOTAL';
    const temTotal = cols.some((c) => c.chave === 'total');
    if (temTotal) totalLinha.total = soma.total;
    const br = (d: string) => d.split('-').reverse().join('/');
    const rel: Relatorio = {
      tipo: 'servicos-terceirizados', titulo: recebidos ? 'Serviços terceirizados - Recebidos' : status === 'TODOS' ? 'Serviços terceirizados - Todos' : 'Serviços terceirizados - A receber', periodo: `${br(de)} a ${br(ate)}`,
      geradoEm: new Date().toISOString(),
      resumo: [
        { rotulo: 'Serviços', valor: String(rows.length), tipo: 'int' }, { rotulo: 'Peças', valor: String(soma.pecas), tipo: 'int' },
        { rotulo: recebidos ? 'Total recebido' : 'Total a receber', valor: soma.total, tipo: 'moeda' },
      ],
      tabelas: [{ colunas, linhas, total: temTotal ? totalLinha : undefined, vazio: 'Nenhum serviço neste período.' }],
      observacoes: [],
    };
    const [loja] = (await app.db.execute<{ nome: string }>(sql`SELECT nome FROM lojas WHERE id = ${lojaId}`)).rows;
    const nome = `${recebidos ? 'recebidos' : status === 'TODOS' ? 'todos' : 'a-receber'}-${de}-a-${ate}`;
    res.header('cache-control', 'no-store');
    if (formato === 'pdf') {
      return res.header('content-type', 'application/pdf').header('content-disposition', `inline; filename="${nome}.pdf"`)
        .send(await relatorioPdf(rel, loja?.nome ?? 'Loja'));
    }
    return res.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="${nome}.xlsx"`).send(relatorioXlsx(rel, loja?.nome ?? 'Loja'));
  });

  /** Baixa (uma ou várias): cria a receita liquidada no Financeiro na data do recebimento. */
  app.post('/api/servicos-terceirizados/baixa', admin, async (req, res) => {
    const c = z.object({
      ids: z.array(z.uuid()).min(1, 'Marque pelo menos um serviço.').max(200, 'No máximo 200 serviços por baixa.'),
      dataRecebimento: data,
    }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const u = req.usuario!;
    const r = await app.db.transaction((tx) => baixarServicoTerceirizado(tx, u.lojaId, u.id, [...new Set(c.data.ids)], c.data.dataRecebimento));
    if (!r.baixados) return res.code(409).send({ erro: 'Nenhum dos serviços marcados está A receber.' });
    return r;
  });

  /** Estorno: volta para A receber e remove a receita gerada. */
  app.post<{ Params: { id: string } }>('/api/servicos-terceirizados/:id/estornar', admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    const u = req.usuario!;
    const ok = await app.db.transaction((tx) => estornarServicoTerceirizado(tx, u.lojaId, req.params.id));
    if (!ok) return res.code(409).send({ erro: 'Este serviço não está recebido.' });
    return { ok: true };
  });

  // Reuniões manuais que repetem um serviço (prévia sem alterar nada + cancelamento das marcadas).
  app.get('/api/servicos-terceirizados/duplicatas', admin, async (req) => ({ duplicatas: await listarDuplicatas(app.db, req.usuario!.lojaId) }));
  app.post('/api/servicos-terceirizados/duplicatas/cancelar', admin, async (req, res) => {
    const c = z.object({ itens: z.array(z.object({ reuniaoId: z.string().uuid(), servicoId: z.string().uuid() })).min(1, 'Marque ao menos uma reunião.').max(200) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    return cancelarDuplicatas(app.db, req.usuario!.lojaId, c.data.itens);
  });

  const falha = (e: unknown, res: import('fastify').FastifyReply) => {
    if (e instanceof ErroServico) return res.code(e.status).send({ erro: e.message, ...e.extra });
    throw e;
  };

  app.post('/api/servicos-terceirizados', admin, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return res.code(201).send({ servico: await criarServico(app.db, req.usuario!, c.data) }); } catch (e) { return falha(e, res); }
  });

  app.put<{ Params: { id: string } }>('/api/servicos-terceirizados/:id', admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try { return { servico: await editarServico(app.db, req.usuario!, req.params.id, c.data) }; } catch (e) { return falha(e, res); }
  });

  app.delete<{ Params: { id: string } }>('/api/servicos-terceirizados/:id', admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    const { rows } = await app.db.execute(sql`DELETE FROM servicos_terceirizados WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} AND status = 'A_RECEBER' RETURNING id`);
    if (!rows.length) {
      const baixado = await jaBaixado(req.params.id, req.usuario!.lojaId);
      return res.code(baixado ? 409 : 404).send({ erro: baixado ? MSG_BAIXADO : 'Serviço não encontrado.' });
    }
    return { ok: true };
  });
}
