import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';
import { relatorioPdf, relatorioXlsx } from '../relatorios/exportar.js';
import type { Coluna, Linha, Relatorio } from '../relatorios/tipos.js';

/**
 * Serviços terceirizados (Gabriel, 08/12/2026): instalações de persianas feitas para OUTRA empresa.
 * Módulo independente (sem ligação com orçamentos, markup ou financeiro). Só administrador (`financeiro.gerenciar`).
 * Relatório "A receber": serviços com data dentro do período (inclusive as duas pontas), com o total somado.
 */
const texto = (nome: string, max: number) =>
  z.string().trim().min(1, `Preencha ${nome}.`).max(max, `${nome[0]!.toUpperCase()}${nome.slice(1)} tem no máximo ${max} letras.`);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.').refine((d) => !Number.isNaN(Date.parse(d)), 'Data inválida.');
const centavos = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
/** Serviços adicionais do mesmo registro (ex.: taxa de retorno, outras instalações). `valor` = valor total da linha. */
const extra = z.object({
  descricao: texto('a descrição do serviço adicional', 120),
  quantidade: z.number({ error: 'Informe a quantidade do serviço adicional.' }).int('A quantidade deve ser um número inteiro.').min(1, 'A quantidade deve ser pelo menos 1.').max(9999),
  valor: z.number({ error: 'Informe o valor do serviço adicional.' }).min(0, 'O valor não pode ser negativo.').max(9_999_999.99).refine(centavos, 'Use no máximo 2 casas decimais.'),
});
type Extra = z.infer<typeof extra>;
const somaTotal = (principal: number, extras: Extra[]) => Math.round((principal * 100) + extras.reduce((a, e) => a + Math.round(e.valor * 100), 0)) / 100;
const corpo = z.object({
  dataServico: data,
  cliente: texto('o cliente', 120),
  endereco: texto('o endereço', 200),
  numero: texto('o número', 20),
  produto: texto('o produto', 120),
  quantidade: z.number({ error: 'Informe a quantidade.' }).int('A quantidade deve ser um número inteiro.').min(1, 'A quantidade deve ser pelo menos 1.').max(9999),
  totalReceber: z.number({ error: 'Informe o total a receber.' }).min(0, 'O total a receber não pode ser negativo.').max(9_999_999.99)
    .refine(centavos, 'Use no máximo 2 casas decimais.'),
  /** Valor do serviço principal; o total gravado = este valor + soma dos adicionais. */
  extras: z.array(extra).max(30, 'No máximo 30 serviços adicionais.').default([]),
});
const periodo = z.object({ de: data, ate: data });

const COLUNAS = sql`id, to_char(data_servico, 'YYYY-MM-DD') AS "dataServico", cliente, pedido, endereco, numero, produto,
  quantidade, total_receber::text AS "totalReceber", extras`;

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
];
const consulta = z.object({
  de: data, ate: data,
  colunas: z.string().max(200).optional(),
  formato: z.enum(['pdf', 'xlsx']).default('pdf'),
});

export async function rotasServicosTerceirizados(app: FastifyInstance) {
  const admin = { preHandler: exigir('terceirizados.gerenciar') };

  app.get('/api/servicos-terceirizados', admin, async (req, res) => {
    const p = periodo.safeParse(req.query);
    if (!p.success) return res.code(400).send({ erro: 'Informe a data inicial e a data final.' });
    if (p.data.de > p.data.ate) return res.code(400).send({ erro: 'A data inicial não pode ser depois da data final.' });
    const lojaId = req.usuario!.lojaId;
    const { rows } = await app.db.execute(sql`SELECT ${COLUNAS} FROM servicos_terceirizados
      WHERE loja_id = ${lojaId} AND data_servico BETWEEN ${p.data.de}::date AND ${p.data.ate}::date
      ORDER BY data_servico, criado_em`);
    const { rows: t } = await app.db.execute(sql`SELECT COALESCE(SUM(total_receber), 0)::text AS total, COALESCE(SUM(quantidade), 0)::int AS pecas
      FROM servicos_terceirizados WHERE loja_id = ${lojaId} AND data_servico BETWEEN ${p.data.de}::date AND ${p.data.ate}::date`);
    const r = t[0] as { total: string; pecas: number };
    return { servicos: rows, total: r.total, pecas: r.pecas };
  });

  /** Relatório "A receber" em PDF ou XLSX: linha por linha, colunas escolhidas, total no fim. */
  app.get('/api/servicos-terceirizados/relatorio', admin, async (req, res) => {
    const p = consulta.safeParse(req.query);
    if (!p.success) return res.code(400).send({ erro: 'Informe a data inicial e a data final.' });
    const { de, ate, formato } = p.data;
    if (de > ate) return res.code(400).send({ erro: 'A data inicial não pode ser depois da data final.' });
    const pedidas = (p.data.colunas ?? 'cliente,pedido,produto,total').split(',').map((x) => x.trim());
    const cols = TODAS.filter((c) => pedidas.includes(c.chave));
    if (!cols.length) return res.code(400).send({ erro: 'Marque pelo menos uma coluna.' });
    const lojaId = req.usuario!.lojaId;
    const { rows } = await app.db.execute<Record<string, string | number>>(sql`SELECT ${COLUNAS} FROM servicos_terceirizados
      WHERE loja_id = ${lojaId} AND data_servico BETWEEN ${de}::date AND ${ate}::date ORDER BY data_servico, criado_em`);
    const { rows: t } = await app.db.execute<{ total: string; pecas: number }>(sql`SELECT COALESCE(SUM(total_receber), 0)::text AS total, COALESCE(SUM(quantidade), 0)::int AS pecas
      FROM servicos_terceirizados WHERE loja_id = ${lojaId} AND data_servico BETWEEN ${de}::date AND ${ate}::date`);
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
      tipo: 'servicos-terceirizados', titulo: 'Serviços terceirizados - A receber', periodo: `${br(de)} a ${br(ate)}`,
      geradoEm: new Date().toISOString(),
      resumo: [
        { rotulo: 'Serviços', valor: String(rows.length), tipo: 'int' }, { rotulo: 'Peças', valor: String(soma.pecas), tipo: 'int' },
        { rotulo: 'Total a receber', valor: soma.total, tipo: 'moeda' },
      ],
      tabelas: [{ colunas, linhas, total: temTotal ? totalLinha : undefined, vazio: 'Nenhum serviço neste período.' }],
      observacoes: [],
    };
    const [loja] = (await app.db.execute<{ nome: string }>(sql`SELECT nome FROM lojas WHERE id = ${lojaId}`)).rows;
    const nome = `a-receber-${de}-a-${ate}`;
    res.header('cache-control', 'no-store');
    if (formato === 'pdf') {
      return res.header('content-type', 'application/pdf').header('content-disposition', `inline; filename="${nome}.pdf"`)
        .send(await relatorioPdf(rel, loja?.nome ?? 'Loja'));
    }
    return res.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="${nome}.xlsx"`).send(relatorioXlsx(rel, loja?.nome ?? 'Loja'));
  });

  app.post('/api/servicos-terceirizados', admin, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const d = c.data;
    const total = somaTotal(d.totalReceber, d.extras);
    if (total > 9_999_999.99) return res.code(400).send({ erro: 'O total a receber é grande demais.' });
    // Pedido automático: o contador da empresa sobe +1 e o serviço nasce no mesmo comando (atômico; o UPSERT trava a linha,
    // então dois cadastros ao mesmo tempo nunca repetem o número).
    const { rows } = await app.db.execute(sql`WITH n AS (
        INSERT INTO servicos_terceirizados_contador (loja_id, ultimo) VALUES (${req.usuario!.lojaId}, 1)
        ON CONFLICT (loja_id) DO UPDATE SET ultimo = servicos_terceirizados_contador.ultimo + 1 RETURNING ultimo)
      INSERT INTO servicos_terceirizados
      (loja_id, data_servico, cliente, numero_pedido, pedido, endereco, numero, produto, quantidade, total_receber, extras)
      SELECT ${req.usuario!.lojaId}, ${d.dataServico}::date, ${d.cliente}, n.ultimo, lpad(n.ultimo::text, 4, '0'), ${d.endereco}, ${d.numero}, ${d.produto}, ${d.quantidade}, ${total}, ${JSON.stringify(d.extras)}::jsonb
      FROM n
      RETURNING ${COLUNAS}`);
    return res.code(201).send({ servico: rows[0] });
  });

  app.put<{ Params: { id: string } }>('/api/servicos-terceirizados/:id', admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const d = c.data;
    const total = somaTotal(d.totalReceber, d.extras);
    if (total > 9_999_999.99) return res.code(400).send({ erro: 'O total a receber é grande demais.' });
    const { rows } = await app.db.execute(sql`UPDATE servicos_terceirizados SET data_servico = ${d.dataServico}::date, cliente = ${d.cliente},
      endereco = ${d.endereco}, numero = ${d.numero}, produto = ${d.produto}, quantidade = ${d.quantidade},
      total_receber = ${total}, extras = ${JSON.stringify(d.extras)}::jsonb, atualizado_em = NOW()
      WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING ${COLUNAS}`);
    if (!rows.length) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    return { servico: rows[0] };
  });

  app.delete<{ Params: { id: string } }>('/api/servicos-terceirizados/:id', admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    const { rows } = await app.db.execute(sql`DELETE FROM servicos_terceirizados WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING id`);
    if (!rows.length) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    return { ok: true };
  });
}
