import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';

/**
 * Serviços terceirizados (Gabriel, 08/12/2026): instalações de persianas feitas para OUTRA empresa.
 * Módulo independente (sem ligação com orçamentos, markup ou financeiro). Só administrador (`financeiro.gerenciar`).
 * Relatório "A receber": serviços com data dentro do período (inclusive as duas pontas), com o total somado.
 */
const texto = (nome: string, max: number) =>
  z.string().trim().min(1, `Preencha ${nome}.`).max(max, `${nome[0]!.toUpperCase()}${nome.slice(1)} tem no máximo ${max} letras.`);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.').refine((d) => !Number.isNaN(Date.parse(d)), 'Data inválida.');
const corpo = z.object({
  dataServico: data,
  cliente: texto('o cliente', 120),
  endereco: texto('o endereço', 200),
  numero: texto('o número', 20),
  produto: texto('o produto', 120),
  quantidade: z.number({ error: 'Informe a quantidade.' }).int('A quantidade deve ser um número inteiro.').min(1, 'A quantidade deve ser pelo menos 1.').max(9999),
  totalReceber: z.number({ error: 'Informe o total a receber.' }).min(0, 'O total a receber não pode ser negativo.').max(9_999_999.99)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use no máximo 2 casas decimais.'),
});
const periodo = z.object({ de: data, ate: data });

const COLUNAS = sql`id, to_char(data_servico, 'YYYY-MM-DD') AS "dataServico", cliente, pedido, endereco, numero, produto,
  quantidade, total_receber::text AS "totalReceber"`;

export async function rotasServicosTerceirizados(app: FastifyInstance) {
  const admin = { preHandler: exigir('financeiro.gerenciar') };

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

  app.post('/api/servicos-terceirizados', admin, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const d = c.data;
    // Pedido automático: o contador da empresa sobe +1 e o serviço nasce no mesmo comando (atômico; o UPSERT trava a linha,
    // então dois cadastros ao mesmo tempo nunca repetem o número).
    const { rows } = await app.db.execute(sql`WITH n AS (
        INSERT INTO servicos_terceirizados_contador (loja_id, ultimo) VALUES (${req.usuario!.lojaId}, 1)
        ON CONFLICT (loja_id) DO UPDATE SET ultimo = servicos_terceirizados_contador.ultimo + 1 RETURNING ultimo)
      INSERT INTO servicos_terceirizados
      (loja_id, data_servico, cliente, numero_pedido, pedido, endereco, numero, produto, quantidade, total_receber)
      SELECT ${req.usuario!.lojaId}, ${d.dataServico}::date, ${d.cliente}, n.ultimo, lpad(n.ultimo::text, 4, '0'), ${d.endereco}, ${d.numero}, ${d.produto}, ${d.quantidade}, ${d.totalReceber}
      FROM n
      RETURNING ${COLUNAS}`);
    return res.code(201).send({ servico: rows[0] });
  });

  app.put<{ Params: { id: string } }>('/api/servicos-terceirizados/:id', admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Serviço não encontrado.' });
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const d = c.data;
    const { rows } = await app.db.execute(sql`UPDATE servicos_terceirizados SET data_servico = ${d.dataServico}::date, cliente = ${d.cliente},
      endereco = ${d.endereco}, numero = ${d.numero}, produto = ${d.produto}, quantidade = ${d.quantidade},
      total_receber = ${d.totalReceber}, atualizado_em = NOW()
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
