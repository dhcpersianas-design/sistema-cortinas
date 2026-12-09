import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { acionamentosDoModelo, adicionaisDoModelo, adicionalAutomatico, bandosDoModelo, type Produto } from '@sistema/motor-calculo';
import { exigir } from '../auth/plugin.js';
import { aprovacaoDoNovo, COLUNAS_APROVACAO, exigirDonoOuAprovador, filtroListagem, rotaAprovar } from './modelos-aprovacao.js';
import { mensagemErro } from '../cadastros/campos.js';
import { extraPersiana } from '../orcamentos/esquemas.js';

/**
 * Modelos prontos de PERSIANA (Gabriel, 01/12/2026). O ADMIN monta o modelo (produto, acionamento,
 * lado e altura do comando, cor dos componentes, bandô, opcionais e itens obrigatórios/recomendados);
 * o vendedor escolhe o modelo no orçamento e só digita largura, altura e cor.
 * Fica em /api/catalogo/* para o service worker guardar (uso offline).
 */

const sku = z.string().trim().toUpperCase().min(2).max(30);
const skuOpcional = z.string().trim().toUpperCase().max(30).nullish().transform((v) => v || null);
const textoOpcional = (max: number, msg: string) => z.string().trim().max(max, msg).nullish().transform((v) => v || null);

const corpoModelo = z.object({
  nome: z.string().trim().min(3, 'Dê um nome ao modelo (ex.: Rolô Screen 1% manual com bandô).').max(160),
  titulo: textoOpcional(60, 'O título de identificação tem no máximo 60 letras.'),
  sku,
  acionamento: z.enum(['MANUAL', 'MOTORIZADO']),
  modeloAcionamento: z.string().trim().toUpperCase().max(10).nullish().transform((v) => v || null),
  ladoComando: z.enum(['DIREITO', 'ESQUERDO']).default('DIREITO'),
  sentidoEnrolamento: z.enum(['NORMAL', 'REVERSO']).default('NORMAL'),
  alturaComandoM: z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
    if (v == null || String(v).trim() === '') return null;
    const n = Number(String(v).trim().replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0 || n > 10) { ctx.addIssue({ code: 'custom', message: 'Altura do comando: em metros, de 0,10 a 10 (ex.: 1,50). Em branco = padrão da fábrica.' }); return z.NEVER; }
    return n.toFixed(2);
  }),
  corComponentes: textoOpcional(40, 'Cor dos componentes: no máximo 40 letras.'),
  cor: textoOpcional(60, 'Cor do tecido: no máximo 60 letras.'),
  modoMedida: z.enum(['PRODUCAO', 'DENTRO_VAO', 'FORA_VAO', 'TETO']).default('PRODUCAO'),
  possuiBando: z.boolean().default(false),
  skuBando: skuOpcional,
  possuiGuiaLateral: z.boolean().default(false),
  adicionais: z.array(z.string().trim().toUpperCase().min(1).max(40)).max(20).default([]),
  extras: z.array(extraPersiana).max(20).default([]),
  controleSku: skuOpcional,
  ativo: z.boolean().default(true),
});
type Corpo = z.infer<typeof corpoModelo>;

const SELECT = sql`SELECT id, nome, titulo, sku, acionamento, modelo_acionamento AS "modeloAcionamento", lado_comando AS "ladoComando",
  sentido_enrolamento AS "sentidoEnrolamento", altura_comando_m AS "alturaComandoM", cor_componentes AS "corComponentes", cor,
  modo_medida AS "modoMedida", possui_bando AS "possuiBando", sku_bando AS "skuBando", possui_guia_lateral AS "possuiGuiaLateral",
  adicionais, extras, controle_sku AS "controleSku", ativo, atualizado_em AS "atualizadoEm"${COLUNAS_APROVACAO} FROM modelos_persiana`;


export async function rotasModelosPersiana(app: FastifyInstance) {
  const editar = { preHandler: exigir('modelos.criar') };
  const editarProprio = { preHandler: exigirDonoOuAprovador(app, 'modelos_persiana') };

  /** Confere o modelo contra o cadastro do produto (opcionais, bandô e acionamentos da linha). */
  async function erroDoModelo(lojaId: string, m: Corpo): Promise<string | null> {
    const todos = [...new Set([m.sku, m.skuBando, m.controleSku, ...m.extras.map((x) => x.sku)].filter((x): x is string => Boolean(x)))];
    const { rows } = await app.db.execute(sql`SELECT p.sku, p.nome, p.metadata_tecnica AS metadata, c.perfil FROM produtos p
      LEFT JOIN categorias_produto c ON c.id = p.categoria_id WHERE p.loja_id = ${lojaId} AND p.sku IN (${sql.join(todos.map((s) => sql`${s}`), sql`, `)})`);
    const achados = new Map((rows as { sku: string; nome: string; metadata: Record<string, unknown> | null; perfil: string | null }[]).map((r) => [r.sku, r]));
    const faltam = todos.filter((s) => !achados.has(s));
    if (faltam.length) return `Não achei no Catálogo: ${faltam.join(', ')}.`;
    const p = achados.get(m.sku)!;
    const prod = { metadata: p.metadata ?? {} } as Pick<Produto, 'metadata'>;
    if (p.perfil && p.perfil !== 'PERSIANA') return `${p.nome} não é uma persiana. Escolha um produto da categoria Persianas.`;
    const modelos = acionamentosDoModelo(prod);
    if (m.modeloAcionamento && modelos.length && !modelos.includes(m.modeloAcionamento)) {
      return `Modelo de acionamento ${m.modeloAcionamento} não existe para ${p.nome} (use ${modelos.join(', ')}).`;
    }
    const opcionais = adicionaisDoModelo(prod as Produto);
    for (const c of m.adicionais) {
      const a = opcionais.find((x) => x.codigo === c);
      if (!a) return `O opcional ${c} não existe para ${p.nome}.`;
      if (adicionalAutomatico(a)) return `O opcional "${a.rotulo}" entra sozinho pela medida: não precisa marcar no modelo.`;
      if (a.apenas_manual && m.acionamento === 'MOTORIZADO') return `O opcional "${a.rotulo}" só serve no acionamento manual.`;
      if (a.apenas_motorizado && m.acionamento === 'MANUAL') return `O opcional "${a.rotulo}" só serve na motorizada.`;
      if (a.apenas_modelos?.length && !(m.modeloAcionamento && a.apenas_modelos.includes(m.modeloAcionamento))) {
        return `O opcional "${a.rotulo}" só serve no modelo ${a.apenas_modelos.join(' ou ')}.`;
      }
    }
    const bandos = bandosDoModelo(prod);
    if (m.possuiBando && m.skuBando && bandos.length && !bandos.includes(m.skuBando)) {
      return `Esse bandô não serve para ${p.nome} (use ${bandos.join(', ')}).`;
    }
    if (m.possuiBando && m.skuBando && m.acionamento === 'MANUAL' && achados.get(m.skuBando)?.metadata?.['somente_motorizado'] === true) {
      return `${achados.get(m.skuBando)!.nome} é só para persiana motorizada.`;
    }
    if (m.controleSku && !(Number(achados.get(m.controleSku)?.metadata?.['canais']) > 0)) return 'O controle remoto escolhido não é um controle (sem canais no cadastro).';
    if (m.acionamento === 'MANUAL' && m.controleSku) return 'Controle remoto só na persiana motorizada.';
    return null;
  }

  const valores = (m: Corpo) => ({
    ...m,
    skuBando: m.possuiBando ? m.skuBando : null,
    controleSku: m.acionamento === 'MOTORIZADO' ? m.controleSku : null,
    adicionais: JSON.stringify(m.adicionais),
    extras: JSON.stringify(m.extras),
  });

  app.get('/api/catalogo/modelos-persiana', { preHandler: exigir('catalogo.ver') }, async (req) => {
    const { rows } = await app.db.execute(sql`${SELECT} WHERE ${filtroListagem(req.usuario!, req.query as { inativos?: string; meus?: string })} ORDER BY nome`);
    return { modelos: rows };
  });

  app.post('/api/catalogo/modelos-persiana', editar, async (req, res) => {
    const c = corpoModelo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const erro = await erroDoModelo(req.usuario!.lojaId, c.data);
    if (erro) return res.code(400).send({ erro });
    const v = valores(c.data);
    const { rows } = await app.db.execute(sql`INSERT INTO modelos_persiana (nome, titulo, sku, acionamento, modelo_acionamento, lado_comando, sentido_enrolamento,
        altura_comando_m, cor_componentes, cor, modo_medida, possui_bando, sku_bando, possui_guia_lateral, adicionais, extras, controle_sku, ativo, loja_id, aprovacao, criado_por_id)
      VALUES (${v.nome}, ${v.titulo}, ${v.sku}, ${v.acionamento}, ${v.modeloAcionamento}, ${v.ladoComando}, ${v.sentidoEnrolamento},
        ${v.alturaComandoM}, ${v.corComponentes}, ${v.cor}, ${v.modoMedida}, ${v.possuiBando}, ${v.skuBando}, ${v.possuiGuiaLateral},
        ${v.adicionais}::jsonb, ${v.extras}::jsonb, ${v.controleSku}, ${v.ativo}, ${req.usuario!.lojaId}, ${aprovacaoDoNovo(req.usuario!)}, ${req.usuario!.id})
      RETURNING id`);
    return res.code(201).send({ id: (rows[0] as { id: string }).id, aprovacao: aprovacaoDoNovo(req.usuario!) });
  });

  app.put<{ Params: { id: string } }>('/api/catalogo/modelos-persiana/:id', editarProprio, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const c = corpoModelo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const erro = await erroDoModelo(req.usuario!.lojaId, c.data);
    if (erro) return res.code(400).send({ erro });
    const v = valores(c.data);
    const { rows } = await app.db.execute(sql`UPDATE modelos_persiana SET nome = ${v.nome}, titulo = ${v.titulo}, sku = ${v.sku}, acionamento = ${v.acionamento},
        modelo_acionamento = ${v.modeloAcionamento}, lado_comando = ${v.ladoComando}, sentido_enrolamento = ${v.sentidoEnrolamento},
        altura_comando_m = ${v.alturaComandoM}, cor_componentes = ${v.corComponentes}, cor = ${v.cor}, modo_medida = ${v.modoMedida},
        possui_bando = ${v.possuiBando}, sku_bando = ${v.skuBando}, possui_guia_lateral = ${v.possuiGuiaLateral},
        adicionais = ${v.adicionais}::jsonb, extras = ${v.extras}::jsonb, controle_sku = ${v.controleSku}, ativo = ${v.ativo}, atualizado_em = NOW()
      WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING id`);
    if (rows.length === 0) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    return { id: req.params.id };
  });

  app.delete<{ Params: { id: string } }>('/api/catalogo/modelos-persiana/:id', editarProprio, async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    const { rows } = await app.db.execute(sql`DELETE FROM modelos_persiana WHERE id = ${req.params.id} AND loja_id = ${req.usuario!.lojaId} RETURNING id`);
    if (rows.length === 0) return res.code(404).send({ erro: 'Modelo não encontrado.' });
    return { ok: true };
  });

  rotaAprovar(app, 'modelos_persiana', '/api/catalogo/modelos-persiana');
}
