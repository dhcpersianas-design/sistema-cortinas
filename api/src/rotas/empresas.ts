import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { COOKIE_SESSAO, trocarEmpresaDaSessao } from '../auth/sessao.js';
import { idUuid, mensagemErro, textoOpcional } from '../cadastros/campos.js';
import { duplicarCadastro } from '../empresas/duplicar.js';
import { dimensoesDaImagem, lerEmpresa, lerLogo, lerMuseFoto, tipoDaImagem } from '../empresas/identidade.js';

const identidade = z.object({
  nome: z.string().trim().min(2, 'Informe o nome da empresa.').max(120),
  cnpj: textoOpcional(18),
  telefone: textoOpcional(20),
  email: textoOpcional(120),
  instagram: textoOpcional(60),
  site: textoOpcional(200),
  endereco: textoOpcional(250),
});
const codigoNumeracao = z.string().trim().regex(/^[0-9A-Za-z]{2,12}$/, 'O código da numeração tem de 2 a 12 letras ou números (ex.: 062006).');
const corpoCriar = identidade.extend({
  /** Código da numeração desta empresa (ORC-<código>.1, PED-<código>.1...). Vazio = gerado sozinho. */
  codigoNumeracao: codigoNumeracao.nullish(),
  /** Empresa de onde o cadastro é copiado (vazio = a que está em uso). */
  copiarDe: idUuid.optional(),
});
const hex = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Cor inválida.');
const corpoCor = z.object({ modo: z.enum(['DHC', 'PERSONALIZADA']), fundo: hex, destaque: hex });
const corpoLogo = z.object({ dados: z.string().min(20).max(2_800_000) });
const corpoObs = z.object({ texto: z.string().max(2000, 'O texto passa de 2000 letras.').transform((t) => t.trim() || null) });
const corpoPagamento = z.object({
  pixChave: textoOpcional(140),
  pixNome: textoOpcional(25),
  pixCidade: textoOpcional(15),
  infinitepayTag: textoOpcional(60).transform((t) => (t ? t.replace(/^\$/, '') : t)),
});
const corpoMuse = z.object({
  url: z.string().trim().max(300).transform((t) => t || null)
    .refine((t) => t === null || /^https?:\/\/[^\s]+\.[^\s]+$/i.test(t), 'Informe o link completo da Muse, começando com https://'),
});
const LIMITE_LOGO = 2_000_000;

export async function rotasEmpresas(app: FastifyInstance) {
  const admin = { preHandler: exigir('usuarios.gerenciar') };
  // Separação de logins (13/12/2026): listar, trocar e criar empresas ficam desligados (só com TROCA_EMPRESA_ATIVA=true).
  const desligado = { erro: 'Recurso desativado: cada login acessa só a sua empresa.' };

  /** Empresa em uso (qualquer usuário): nome, contatos, site e se tem logo. */
  app.get('/api/empresa', { preHandler: exigir() }, async (req) => ({ empresa: await lerEmpresa(app.db, req.usuario!.lojaId) }));

  /** Cor do sistema desta empresa (só o administrador). DHC = visual original areia/laranja. */
  app.put('/api/empresa/cor', admin, async (req, res) => {
    const c = corpoCor.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    await app.db.execute(sql`UPDATE lojas SET cor_modo = ${c.data.modo}, cor_fundo = ${c.data.fundo}, cor_destaque = ${c.data.destaque} WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  /** Texto padrão das Observações internas dos orçamentos novos desta empresa (só o administrador). */
  app.put('/api/empresa/obs-internas', admin, async (req, res) => {
    const c = corpoObs.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    await app.db.execute(sql`UPDATE lojas SET obs_internas_padrao = ${c.data.texto} WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  /** Chave PIX, recebedor e InfiniteTag do bloco de pagamento do PDF (só o administrador). */
  app.put('/api/empresa/pagamento', admin, async (req, res) => {
    const c = corpoPagamento.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const v = c.data;
    await app.db.execute(sql`UPDATE lojas SET pix_chave = ${v.pixChave}, pix_nome = ${v.pixNome}, pix_cidade = ${v.pixCidade}, infinitepay_tag = ${v.infinitepayTag},
      pagamento_pdf_desde = CASE WHEN ${!!(v.pixChave || v.infinitepayTag)} THEN COALESCE(pagamento_pdf_desde, NOW()) ELSE pagamento_pdf_desde END WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  app.put('/api/empresa', admin, async (req, res) => {
    const c = identidade.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const v = c.data;
    await app.db.execute(sql`UPDATE lojas SET nome = ${v.nome}, cnpj = ${v.cnpj}, telefone = ${v.telefone}, email = ${v.email},
      instagram = ${v.instagram}, site = ${v.site}, endereco = ${v.endereco} WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  /** Imagem do logo da empresa em uso (PNG ou JPEG). */
  app.get('/api/empresa/logo', { preHandler: exigir() }, async (req, res) => {
    const l = await lerLogo(app.db, req.usuario!.lojaId);
    if (!l) return res.code(404).send({ erro: 'Esta empresa ainda não tem logo.' });
    return res.header('content-type', l.tipo).header('cache-control', 'private, no-cache').send(l.dados);
  });

  app.put('/api/empresa/logo', { ...admin, bodyLimit: 3_500_000 }, async (req, res) => {
    const c = corpoLogo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Escolha uma imagem PNG ou JPG de até 2 MB.' });
    const bytes = Buffer.from(c.data.dados, 'base64');
    if (bytes.length > LIMITE_LOGO) return res.code(400).send({ erro: 'A imagem passa de 2 MB. Use uma menor.' });
    const tipo = tipoDaImagem(bytes);
    if (!tipo) return res.code(400).send({ erro: 'Use uma imagem PNG ou JPG.' });
    const dim = dimensoesDaImagem(bytes);
    if (!dim || !dim.width || !dim.height) return res.code(400).send({ erro: 'Não consegui ler esta imagem. Tente outra.' });
    await app.db.execute(sql`UPDATE lojas SET logo_dados = ${bytes}, logo_tipo = ${tipo}, logo_origem = 'ENVIADO', logo_atualizado_em = NOW() WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  app.delete('/api/empresa/logo', admin, async (req) => {
    await app.db.execute(sql`UPDATE lojas SET logo_dados = NULL, logo_tipo = NULL, logo_origem = NULL, logo_atualizado_em = NOW() WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  /** Link da Muse desta empresa (só o administrador). Vazio = padrão https://muse.ai/. */
  app.put('/api/empresa/muse', admin, async (req, res) => {
    const c = corpoMuse.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    await app.db.execute(sql`UPDATE lojas SET muse_url = ${c.data.url} WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  /** Foto do agente no botão da Muse (só desta empresa). */
  app.get('/api/empresa/muse-foto', { preHandler: exigir() }, async (req, res) => {
    const l = await lerMuseFoto(app.db, req.usuario!.lojaId);
    if (!l) return res.code(404).send({ erro: 'Esta empresa ainda não tem foto do agente.' });
    return res.header('content-type', l.tipo).header('cache-control', 'private, no-cache').send(l.dados);
  });

  app.put('/api/empresa/muse-foto', { ...admin, bodyLimit: 3_500_000 }, async (req, res) => {
    const c = corpoLogo.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Escolha uma imagem PNG ou JPG de até 2 MB.' });
    const bytes = Buffer.from(c.data.dados, 'base64');
    if (bytes.length > LIMITE_LOGO) return res.code(400).send({ erro: 'A imagem passa de 2 MB. Use uma menor.' });
    const tipo = tipoDaImagem(bytes);
    if (!tipo) return res.code(400).send({ erro: 'Use uma imagem PNG ou JPG.' });
    const dim = dimensoesDaImagem(bytes);
    if (!dim || !dim.width || !dim.height) return res.code(400).send({ erro: 'Não consegui ler esta imagem. Tente outra.' });
    await app.db.execute(sql`UPDATE lojas SET muse_foto_dados = ${bytes}, muse_foto_tipo = ${tipo}, muse_foto_atualizado_em = NOW() WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  app.delete('/api/empresa/muse-foto', admin, async (req) => {
    await app.db.execute(sql`UPDATE lojas SET muse_foto_dados = NULL, muse_foto_tipo = NULL, muse_foto_atualizado_em = NOW() WHERE id = ${req.usuario!.lojaId}`);
    return { empresa: await lerEmpresa(app.db, req.usuario!.lojaId) };
  });

  /** Todas as empresas (só o administrador, para o seletor do topo). */
  app.get('/api/empresas', admin, async (req) => {
    const { rows } = await app.db.execute(sql`SELECT id, nome, cnpj, (logo_dados IS NOT NULL) AS "temLogo", (id = ${req.usuario!.lojaId}) AS "emUso"
      FROM lojas WHERE ativo ${app.config.trocaEmpresaAtiva ? sql`` : sql`AND id = ${req.usuario!.lojaId}`} ORDER BY criada_em, id`);
    return { empresas: rows };
  });

  /** Escolhe a empresa em uso nesta sessão (só o administrador). */
  app.post('/api/auth/empresa', admin, async (req, res) => {
    if (!app.config.trocaEmpresaAtiva) return res.code(404).send(desligado);
    const c = z.object({ lojaId: idUuid }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Escolha a empresa.' });
    const [l] = (await app.db.execute(sql`SELECT id FROM lojas WHERE id = ${c.data.lojaId} AND ativo`)).rows;
    if (!l) return res.code(404).send({ erro: 'Empresa não encontrada.' });
    await trocarEmpresaDaSessao(app.db, req.cookies[COOKIE_SESSAO]!, c.data.lojaId);
    return { empresa: await lerEmpresa(app.db, c.data.lojaId) };
  });

  /**
   * Cria a empresa nova (outro CNPJ) COPIANDO o cadastro da empresa em uso (ou de `copiarDe`): produtos, categorias
   * e markup, preços de barra, modelos, fornecedores, mensagens rápidas, parâmetros, taxas e plano de contas.
   * Depois disso as duas empresas são totalmente independentes. Não copia clientes, orçamentos, pedidos nem financeiro.
   */
  app.post('/api/empresas', admin, async (req, res) => {
    if (!app.config.trocaEmpresaAtiva) return res.code(404).send(desligado);
    const c = corpoCriar.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const { copiarDe, codigoNumeracao: codigoInformado, ...v } = c.data;
    const origem = copiarDe ?? req.usuario!.lojaId;
    const [o] = (await app.db.execute(sql`SELECT id FROM lojas WHERE id = ${origem}`)).rows;
    if (!o) return res.code(400).send({ erro: 'Empresa de origem não encontrada.' });
    const [repetida] = (await app.db.execute(sql`SELECT id FROM lojas WHERE LOWER(nome) = LOWER(${v.nome}) OR (${v.cnpj}::text IS NOT NULL AND cnpj = ${v.cnpj})`)).rows;
    if (repetida) return res.code(409).send({ erro: 'Já existe uma empresa com este nome ou CNPJ.' });
    let codigo = codigoInformado?.trim() || null;
    if (codigo) {
      const [uso] = (await app.db.execute(sql`SELECT id FROM lojas WHERE LOWER(codigo_numeracao) = LOWER(${codigo})`)).rows;
      if (uso) return res.code(409).send({ erro: 'Já existe uma empresa com este código de numeração.' });
    } else {
      // Sem código informado: o primeiro número de 6 dígitos livre (000002, 000003...).
      for (let i = 2; !codigo; i++) {
        const cand = String(i).padStart(6, '0');
        if (!(await app.db.execute(sql`SELECT 1 FROM lojas WHERE codigo_numeracao = ${cand}`)).rows.length) codigo = cand;
      }
    }
    const resultado = await app.db.transaction(async (tx) => {
      const [nova] = (await tx.execute(sql`INSERT INTO lojas (nome, cnpj, telefone, email, instagram, site, endereco, codigo_numeracao)
        VALUES (${v.nome}, ${v.cnpj}, ${v.telefone}, ${v.email}, ${v.instagram}, ${v.site}, ${v.endereco}, ${codigo}) RETURNING id`)).rows as { id: string }[];
      const resumo = await duplicarCadastro(tx, origem, nova!.id);
      // Selo do PDF com as letras da empresa nova (a cópia trouxe as da original).
      await tx.execute(sql`UPDATE config_pdf SET sigla = UPPER(LEFT(REGEXP_REPLACE(SPLIT_PART(TRIM(${v.nome}), ' ', 1), '[^A-Za-z0-9&]', '', 'g'), 6))
        WHERE loja_id = ${nova!.id}`);
      return { id: nova!.id, resumo };
    });
    return res.code(201).send({ ...resultado, empresa: await lerEmpresa(app.db, resultado.id) });
  });
}
