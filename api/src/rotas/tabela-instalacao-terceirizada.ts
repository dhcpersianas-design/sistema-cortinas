import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { mensagemErro } from '../cadastros/campos.js';

/**
 * Tabela de instalação dos serviços terceirizados (Gabriel, 08/12/2026): Produto | Valor Unidade, por empresa.
 * Independente do motor, do catálogo e da tabela INS. Só administrador (`financeiro.gerenciar`).
 */
const corpo = z.object({
  produto: z.string().trim().min(1, 'Preencha o produto.').max(120, 'O produto tem no máximo 120 letras.'),
  valorUnidade: z.number({ error: 'Informe o valor da unidade.' }).min(0, 'O valor não pode ser negativo.').max(9_999_999.99)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use no máximo 2 casas decimais.'),
});
const COLUNAS = sql`id, produto, valor_unidade::text AS "valorUnidade"`;
const JA_EXISTE = 'Este produto já está na tabela.';
const repetido = (e: unknown) => (e as { code?: string; cause?: { code?: string } })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

export async function rotasTabelaInstalacaoTerceirizada(app: FastifyInstance) {
  const admin = { preHandler: exigir('terceirizados.gerenciar') };
  const URL = '/api/tabela-instalacao';

  app.get(URL, admin, async (req) => {
    const { rows } = await app.db.execute(sql`SELECT ${COLUNAS} FROM tabela_instalacao_terceirizada
      WHERE loja_id = ${req.usuario!.lojaId} ORDER BY lower(produto)`);
    return { itens: rows };
  });

  app.post(URL, admin, async (req, res) => {
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const { rows } = await app.db.execute(sql`INSERT INTO tabela_instalacao_terceirizada (loja_id, produto, valor_unidade)
        VALUES (${req.usuario!.lojaId}, ${c.data.produto}, ${c.data.valorUnidade}) RETURNING ${COLUNAS}`);
      return res.code(201).send({ item: rows[0] });
    } catch (e) {
      if (repetido(e)) return res.code(409).send({ erro: JA_EXISTE });
      throw e;
    }
  });

  app.put<{ Params: { id: string } }>(`${URL}/:id`, admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Item não encontrado.' });
    const c = corpo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const { rows } = await app.db.execute(sql`UPDATE tabela_instalacao_terceirizada SET produto = ${c.data.produto},
        valor_unidade = ${c.data.valorUnidade}, atualizado_em = NOW()
        WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING ${COLUNAS}`);
      if (!rows.length) return res.code(404).send({ erro: 'Item não encontrado.' });
      return { item: rows[0] };
    } catch (e) {
      if (repetido(e)) return res.code(409).send({ erro: JA_EXISTE });
      throw e;
    }
  });

  app.delete<{ Params: { id: string } }>(`${URL}/:id`, admin, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Item não encontrado.' });
    const { rows } = await app.db.execute(sql`DELETE FROM tabela_instalacao_terceirizada WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING id`);
    if (!rows.length) return res.code(404).send({ erro: 'Item não encontrado.' });
    return { ok: true };
  });
}
