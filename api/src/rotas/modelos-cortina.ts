import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { aprovacaoDoNovo, COLUNAS_APROVACAO, exigirDonoOuAprovador, filtroListagem, rotaAprovar } from './modelos-aprovacao.js';
import { mensagemErro } from '../cadastros/campos.js';
import { acessorioModelo } from '../orcamentos/esquemas.js';

/**
 * Modelos prontos de cortina (Gabriel, 28/11/2026). O ADMIN monta o modelo (tecido primário,
 * secundário opcional, trilho, acessórios de cada tecido e da cortina, mão de obra) e o vendedor
 * puxa o modelo no orçamento. Fica em /api/catalogo/* para o service worker guardar (uso offline).
 * O item do orçamento guarda uma cópia: editar ou excluir o modelo não muda orçamento já feito.
 */

const sku = z.string().trim().toUpperCase().min(2).max(30);
const skuOpcional = z.string().trim().toUpperCase().max(30).nullish().transform((v) => v || null);
const fator = z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(String(v).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 1 || n > 5) { ctx.addIssue({ code: 'custom', message: 'Fator de franzimento: entre 1 e 5 (ex.: 2,8).' }); return z.NEVER; }
  return n.toFixed(2);
});

const corpoModelo = z.object({
  nome: z.string().trim().min(3, 'Dê um nome ao modelo (ex.: Cortina Wave Linho + Forro).').max(160),
  /** Título de identificação (Gabriel, 01/12/2026): só interno, nunca vai para a proposta. */
  titulo: z.string().trim().max(60, 'O título de identificação tem no máximo 60 letras.').nullish().transform((v) => v || null),
  confeccao: z.enum(['WAVE', 'PREGA', 'FRANZIDO']),
  tecidoSku: sku,
  tecidoFator: fator,
  secundarioSku: skuOpcional,
  secundarioFator: fator,
  trilhoSku: sku,
  /** Trilho motorizado do tecido secundário (Stander). Obrigatório em modelo motorizado com forro. */
  trilhoSecundarioSku: skuOpcional,
  acessorios: z.array(acessorioModelo).max(30).default([]),
  maoObraSku: skuOpcional,
  instalacaoSku: skuOpcional,
  ativo: z.boolean().default(true),
});

type Linha = {
  id: string; nome: string; titulo: string | null; confeccao: string; tecidoSku: string; tecidoFator: string | null;
  secundarioSku: string | null; secundarioFator: string | null; trilhoSku: string; trilhoSecundarioSku: string | null; acessorios: unknown[];
  maoObraSku: string | null; instalacaoSku: string | null; ativo: boolean; atualizadoEm: string;
};

const SELECT = sql`SELECT id, nome, titulo, confeccao, tecido_sku AS "tecidoSku", tecido_fator AS "tecidoFator",
  secundario_sku AS "secundarioSku", secundario_fator AS "secundarioFator", trilho_sku AS "trilhoSku", trilho_secundario_sku AS "trilhoSecundarioSku", acessorios,
  mao_obra_sku AS "maoObraSku", instalacao_sku AS "instalacaoSku",
  ativo, atualizado_em AS "atualizadoEm"${COLUNAS_APROVACAO} FROM modelos_cortina`;

export async function rotasModelosCortina(app: FastifyInstance) {
  const editar = { preHandler: exigir('modelos.criar') };
  const editarProprio = { preHandler: exigirDonoOuAprovador(app, 'modelos_cortina') };

  /** Todo SKU do modelo precisa existir no Catálogo (ativo ou não). */
  async function skusFaltando(lojaId: string, m: z.infer<typeof corpoModelo>): Promise<string[]> {
    const todos = [m.tecidoSku, m.secundarioSku, m.trilhoSku, m.trilhoSecundarioSku, m.maoObraSku, m.instalacaoSku, ...m.acessorios.map((a) => a.sku)]
      .filter((x): x is string => Boolean(x));
    const unicos = [...new Set(todos)];
    const { rows } = await app.db.execute(sql`SELECT sku FROM produtos WHERE loja_id = ${lojaId} AND sku IN (${sql.join(unicos.map((s) => sql`${s}`), sql`, `)})`);
    const achados = new Set((rows as { sku: string }[]).map((r) => r.sku));
    return unicos.filter((s) => !achados.has(s));
  }

  function validar(m: z.infer<typeof corpoModelo>): string | null {
    if (m.secundarioSku && m.secundarioSku === m.tecidoSku) return 'O tecido secundário é igual ao primário.';
    if (!m.secundarioSku && m.acessorios.some((a) => a.aplica === 'SECUNDARIO')) return 'Há acessórios do tecido secundário, mas o modelo não tem tecido secundário.';
    if (m.acessorios.some((a) => a.regra === 'ENTRETELA' && (a.aplica !== 'PRIMARIO' || m.confeccao !== 'WAVE'))) {
      return 'Entretela só vale para cortina Wave e só no tecido primário.';
    }
    return null;
  }

  /**
   * Trilho motorizado no modelo (Gabriel, 01/12/2026): 1 trilho motorizado para cada TECIDO.
   * Wave usa o trilho WAVE (botão) no tecido principal; prega e franzido, o STANDER (franzida).
   * Com tecido secundário (forro) entra um 2º trilho, sempre STANDER (o forro é franzido).
   */
  async function trilhoMotorizadoErrado(lojaId: string, m: z.infer<typeof corpoModelo>): Promise<string | null> {
    const tipoDe = async (skuTrilho: string | null) => {
      if (!skuTrilho) return null;
      const { rows } = await app.db.execute(sql`SELECT metadata_tecnica->>'modelo' AS modelo FROM produtos
        WHERE loja_id = ${lojaId} AND sku = ${skuTrilho} AND metadata_tecnica->>'trilho_motorizado' = 'true'`);
      return (rows[0] as { modelo: string | null } | undefined)?.modelo ?? null;
    };
    const tipo = await tipoDe(m.trilhoSku);
    if (!tipo) {
      return m.trilhoSecundarioSku ? 'O trilho do forro só vale para cortina motorizada: escolha um trilho motorizado no tecido principal.' : null;
    }
    const precisa = m.confeccao === 'WAVE' ? 'WAVE' : 'FRANZIDA';
    if (tipo !== precisa) {
      return m.confeccao === 'WAVE'
        ? 'Cortina Wave usa o trilho motorizado WAVE (botão) no tecido principal. Troque o trilho ou a confecção.'
        : 'Cortina prega macho ou franzida usa o trilho motorizado STANDER (franzida). Troque o trilho ou a confecção.';
    }
    if (!m.secundarioSku) return m.trilhoSecundarioSku ? 'Há trilho do forro, mas o modelo não tem tecido secundário.' : null;
    if (!m.trilhoSecundarioSku) return 'Cortina motorizada com tecido secundário (forro) usa 2 trilhos: 1 Wave no principal e 1 Stander no forro. Escolha o trilho motorizado do forro.';
    const tipoF = await tipoDe(m.trilhoSecundarioSku);
    if (tipoF !== 'FRANZIDA') return 'O trilho do forro deve ser motorizado modelo STANDER (franzida), porque o forro é sempre franzido.';
    return null;
  }

  app.get('/api/catalogo/modelos-cortina', { preHandler: exigir('catalogo.ver') }, async (req) => {
    const { rows } = await app.db.execute(sql`${SELECT} WHERE ${filtroListagem(req.usuario!, req.query as { inativos?: string; meus?: string })} ORDER BY nome`);
    return { modelos: rows as Linha[] };
  });

  app.post('/api/catalogo/modelos-cortina', editar, async (req, res) => {
    const c = corpoModelo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const m = c.data;
    const erro = validar(m);
    if (erro) return res.code(400).send({ erro });
    const faltam = await skusFaltando(req.usuario!.lojaId, m);
    if (faltam.length) return res.code(400).send({ erro: `Não achei no Catálogo: ${faltam.join(', ')}.` });
    const erroMotor = await trilhoMotorizadoErrado(req.usuario!.lojaId, m);
    if (erroMotor) return res.code(400).send({ erro: erroMotor });
    const { rows } = await app.db.execute(sql`INSERT INTO modelos_cortina (nome, titulo, confeccao, tecido_sku, tecido_fator, secundario_sku, secundario_fator,
        trilho_sku, trilho_secundario_sku, acessorios, mao_obra_sku, instalacao_sku, ativo, loja_id, aprovacao, criado_por_id)
      VALUES (${m.nome}, ${m.titulo}, ${m.confeccao}, ${m.tecidoSku}, ${m.tecidoFator}, ${m.secundarioSku}, ${m.secundarioFator},
        ${m.trilhoSku}, ${m.trilhoSecundarioSku}, ${JSON.stringify(m.acessorios)}::jsonb, ${m.maoObraSku}, ${m.instalacaoSku}, ${m.ativo}, ${req.usuario!.lojaId}, ${aprovacaoDoNovo(req.usuario!)}, ${req.usuario!.id})
      RETURNING id`);
    return res.code(201).send({ id: (rows[0] as { id: string }).id, aprovacao: aprovacaoDoNovo(req.usuario!) });
  });

  app.put<{ Params: { id: string } }>('/api/catalogo/modelos-cortina/:id', editarProprio, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const c = corpoModelo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const m = c.data;
    const erro = validar(m);
    if (erro) return res.code(400).send({ erro });
    const faltam = await skusFaltando(req.usuario!.lojaId, m);
    if (faltam.length) return res.code(400).send({ erro: `Não achei no Catálogo: ${faltam.join(', ')}.` });
    const erroMotor = await trilhoMotorizadoErrado(req.usuario!.lojaId, m);
    if (erroMotor) return res.code(400).send({ erro: erroMotor });
    const { rows } = await app.db.execute(sql`UPDATE modelos_cortina SET nome = ${m.nome}, titulo = ${m.titulo}, confeccao = ${m.confeccao},
        tecido_sku = ${m.tecidoSku}, tecido_fator = ${m.tecidoFator}, secundario_sku = ${m.secundarioSku}, secundario_fator = ${m.secundarioFator},
        trilho_sku = ${m.trilhoSku}, trilho_secundario_sku = ${m.trilhoSecundarioSku}, acessorios = ${JSON.stringify(m.acessorios)}::jsonb, mao_obra_sku = ${m.maoObraSku},
        instalacao_sku = ${m.instalacaoSku}, ativo = ${m.ativo}, atualizado_em = NOW()
      WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING id`);
    if (rows.length === 0) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    return { id: req.params.id };
  });

  app.delete<{ Params: { id: string } }>('/api/catalogo/modelos-cortina/:id', editarProprio, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const { rows } = await app.db.execute(sql`DELETE FROM modelos_cortina WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING id`);
    if (rows.length === 0) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    return { ok: true };
  });

  rotaAprovar(app, 'modelos_cortina', '/api/catalogo/modelos-cortina');
}
