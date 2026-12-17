import type { FastifyInstance, FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { mensagemErro } from '../cadastros/campos.js';
import type { Banco } from '../db/conexao.js';
import { conteudoConfere, DIAS_ARQUIVO_ANTIGO, NOMES_STATUS, REDES, STATUS, TIPOS_ARQUIVO, type Extensao } from '../social/regras.js';
import {
  arquivoTela, COLS_POSTAGEM, corpoPostagem, criarPostagem, DE_POSTAGEM, dataIso, detalhePostagem, editarPostagem, ErroSocial, mudarStatusPostagem, postagemTela,
} from '../social/servico.js';

/**
 * Social Mídia (Gabriel, 09/12/2026): calendário de postagens, banco de conteúdo, pacote para o Presidente e campanhas.
 * Os ARQUIVOS ficam em disco (pasta SOCIAL_PASTA, padrão /dados/social, no volume do Easypanel), nunca no banco.
 * O envio é o próprio arquivo no corpo (application/octet-stream), gravado aos poucos, com limite por tipo.
 * Só o Administrador marca "Publicado". O Gerente Geral só consulta (o filtro de só-leitura fica em auth/plugin.ts).
 */
type Linha = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const linhas = async (db: Banco, q: ReturnType<typeof sql>): Promise<Linha[]> => (await db.execute(q)).rows as Linha[];
const uuid = z.uuid();
const pastaBase = () => process.env.SOCIAL_PASTA || '/dados/social';
const caminhoArquivo = (lojaId: string, id: string, ext: string) => join(pastaBase(), lojaId, `${id}.${ext}`);

const texto = (max: number) => z.string().trim().max(max);

const corpoCampanha = z.object({
  nome: texto(120).min(1, 'Informe o nome da campanha.'),
  meta: texto(2000).default(''),
  inicio: dataIso.nullable().optional(),
  fim: dataIso.nullable().optional(),
  alcance: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  curtidas: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  mensagens: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  resultados: texto(4000).default(''),
});

export async function rotasSocial(app: FastifyInstance) {
  const db = app.db;
  const ver = { preHandler: exigir('social.ver') };
  const editar = { preHandler: exigir('social.editar') };
  const publicar = { preHandler: exigir('social.publicar') };

  // O arquivo chega "cru" no corpo; a rota grava aos poucos no disco (não carrega na memória).
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  const detalhe = (lojaId: string, id: string) => detalhePostagem(db as unknown as Banco, lojaId, id);
  /** Erro de regra (tela e API compartilham social/servico.ts) vira a resposta de sempre: { erro }. */
  const falhar = (res: FastifyReply, e: unknown) => {
    if (e instanceof ErroSocial) return res.code(e.status).send({ erro: e.message });
    throw e;
  };

  // ---------- Calendário de postagens ----------
  app.get('/api/social/postagens', ver, async (req, res) => {
    const u = req.usuario!;
    const q = z.object({
      de: dataIso.optional(), ate: dataIso.optional(), status: z.enum(STATUS).optional(), rede: z.enum(REDES).optional(), campanha: uuid.optional(),
    }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: mensagemErro(q.error) });
    const f = q.data;
    const rows = await linhas(db, sql`SELECT ${COLS_POSTAGEM} ${DE_POSTAGEM} WHERE p.loja_id = ${u.lojaId}
      ${f.status ? sql`AND p.status = ${f.status}` : sql``} ${f.rede ? sql`AND p.rede = ${f.rede}` : sql``}
      ${f.campanha ? sql`AND p.campanha_id = ${f.campanha}` : sql``}
      ${f.de ? sql`AND (p.data_postagem >= ${f.de} OR p.data_postagem IS NULL)` : sql``}
      ${f.ate ? sql`AND (p.data_postagem <= ${f.ate} OR p.data_postagem IS NULL)` : sql``}
      ORDER BY p.data_postagem NULLS FIRST, p.horario NULLS FIRST, p.criado_em LIMIT 500`);
    return { postagens: rows.map(postagemTela) };
  });

  app.get('/api/social/postagens/:id', ver, async (req, res) => {
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success) return res.code(404).send({ erro: 'Postagem não encontrada.' });
    const p = await detalhe(req.usuario!.lojaId, id);
    return p ? { postagem: p } : res.code(404).send({ erro: 'Postagem não encontrada.' });
  });

  app.post('/api/social/postagens', editar, async (req, res) => {
    const u = req.usuario!;
    const c = corpoPostagem.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const id = await criarPostagem(db as unknown as Banco, u, { ...c.data, arquivos: c.data.arquivos ?? [] });
      return res.code(201).send({ postagem: await detalhe(u.lojaId, id) });
    } catch (e) { return falhar(res, e); }
  });

  app.put('/api/social/postagens/:id', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const c = corpoPostagem.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      const { voltouParaProducao } = await editarPostagem(db as unknown as Banco, u, id, { ...c.data, arquivos: c.data.arquivos ?? [] });
      return { postagem: await detalhe(u.lojaId, id), voltouParaProducao };
    } catch (e) { return falhar(res, e); }
  });

  app.post('/api/social/postagens/:id/status', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const c = z.object({ status: z.enum(STATUS, { message: 'Status inválido.' }) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    try {
      await mudarStatusPostagem(db as unknown as Banco, u, id, c.data.status);
      return { postagem: await detalhe(u.lojaId, id), status: c.data.status, statusNome: NOMES_STATUS[c.data.status] };
    } catch (e) { return falhar(res, e); }
  });

  app.delete('/api/social/postagens/:id', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const [p] = uuid.safeParse(id).success ? await linhas(db, sql`SELECT status, titulo FROM social_postagens WHERE id = ${id} AND loja_id = ${u.lojaId}`) : [];
    if (!p) return res.code(404).send({ erro: 'Postagem não encontrada.' });
    if (p.status === 'PUBLICADO' && !pode(u, 'social.publicar')) return res.code(403).send({ erro: 'Postagem já publicada: só o Presidente exclui.' });
    await db.execute(sql`DELETE FROM social_postagens WHERE id = ${id}`);
    return { ok: true, titulo: p.titulo };
  });

  // ---------- Banco de conteúdo (arquivos) ----------
  app.get('/api/social/arquivos', ver, async (req, res) => {
    const u = req.usuario!;
    const q = z.object({ q: z.string().max(80).optional(), tipo: z.enum(['FOTO', 'VIDEO', 'ZIP']).optional() }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: mensagemErro(q.error) });
    const busca = q.data.q?.trim() ? `%${q.data.q.trim().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
    const rows = await linhas(db, sql`SELECT a.*, (SELECT COUNT(*) FROM social_postagem_arquivos pa WHERE pa.arquivo_id = a.id) AS usos
      FROM social_arquivos a WHERE a.loja_id = ${u.lojaId} AND a.apagado_em IS NULL
      ${q.data.tipo ? sql`AND a.tipo = ${q.data.tipo}` : sql``}
      ${busca ? sql`AND (a.nome ILIKE ${busca} OR a.produto ILIKE ${busca} OR a.ambiente ILIKE ${busca})` : sql``}
      ORDER BY a.enviado_em DESC LIMIT 300`);
    return { arquivos: rows.map(arquivoTela) };
  });

  const consultaEnvio = z.object({ nome: z.string().trim().min(1).max(200), produto: texto(120).default(''), ambiente: texto(120).default('') });
  app.post('/api/social/arquivos', editar, async (req, res) => {
    const u = req.usuario!;
    const q = consultaEnvio.safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Informe o nome do arquivo.' });
    const ext = (q.data.nome.split('.').pop() ?? '').toLowerCase();
    const regra = TIPOS_ARQUIVO[ext as Extensao];
    if (!regra) return res.code(400).send({ erro: 'Tipo de arquivo não aceito. Use foto (JPG, PNG, WEBP), vídeo (MP4, MOV) ou .zip.' });
    const corpo = req.body as NodeJS.ReadableStream | undefined;
    if (!corpo || typeof (corpo as { pipe?: unknown }).pipe !== 'function') return res.code(400).send({ erro: 'Arquivo não recebido.' });
    const id = randomUUID();
    const destino = caminhoArquivo(u.lojaId, id, ext);
    await mkdir(join(pastaBase(), u.lojaId), { recursive: true });
    let total = 0; let inicio = Buffer.alloc(0); let motivo = null as string | null;
    // Em vez de derrubar a conexão ao achar problema, o resto do envio é descartado (a resposta de erro sai normalmente).
    const conta = new Transform({
      transform(parte: Buffer, _enc, cb) {
        if (motivo) return cb();
        total += parte.length;
        if (total > regra.max) { motivo = `Arquivo grande demais (máximo ${Math.round(regra.max / 1024 / 1024)} MB para este tipo).`; return cb(); }
        if (inicio.length < 16) {
          inicio = Buffer.concat([inicio, parte]).subarray(0, 16);
          if (inicio.length >= 12 && !conteudoConfere(ext as Extensao, inicio)) { motivo = 'O conteúdo não confere com o tipo do arquivo.'; return cb(); }
        }
        cb(null, parte);
      },
    });
    try {
      await pipeline(corpo, conta, createWriteStream(destino));
    } catch {
      await rm(destino, { force: true });
      return res.code(400).send({ erro: 'Não foi possível receber o arquivo. Tente de novo.' });
    }
    const msg = motivo as string | null;
    if (msg) {
      await rm(destino, { force: true });
      return res.code(msg.startsWith('Arquivo grande') ? 413 : 400).send({ erro: msg });
    }
    if (total === 0 || !conteudoConfere(ext as Extensao, inicio)) {
      await rm(destino, { force: true });
      return res.code(400).send({ erro: 'O conteúdo não confere com o tipo do arquivo.' });
    }
    const [a] = await linhas(db, sql`INSERT INTO social_arquivos (id, loja_id, nome, extensao, tipo, tamanho, produto, ambiente, enviado_por)
      VALUES (${id}, ${u.lojaId}, ${q.data.nome}, ${ext}, ${regra.tipo}, ${total}, ${q.data.produto}, ${q.data.ambiente}, ${u.nome}) RETURNING *`);
    return res.code(201).send({ arquivo: arquivoTela(a!) });
  });

  app.patch('/api/social/arquivos/:id', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const c = z.object({ produto: texto(120).default(''), ambiente: texto(120).default('') }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const r = uuid.safeParse(id).success
      ? await linhas(db, sql`UPDATE social_arquivos SET produto = ${c.data.produto}, ambiente = ${c.data.ambiente} WHERE id = ${id} AND loja_id = ${u.lojaId} AND apagado_em IS NULL RETURNING *`)
      : [];
    return r[0] ? { arquivo: arquivoTela(r[0]) } : res.code(404).send({ erro: 'Arquivo não encontrado.' });
  });

  app.get('/api/social/arquivos/:id/baixar', ver, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const [a] = uuid.safeParse(id).success ? await linhas(db, sql`SELECT * FROM social_arquivos WHERE id = ${id} AND loja_id = ${u.lojaId} AND apagado_em IS NULL`) : [];
    if (!a) return res.code(404).send({ erro: 'Arquivo não encontrado.' });
    const caminho = caminhoArquivo(u.lojaId, a.id, a.extensao);
    const info = await stat(caminho).catch(() => null);
    if (!info) return res.code(404).send({ erro: 'O arquivo não está mais no servidor.' });
    const regra = TIPOS_ARQUIVO[a.extensao as Extensao];
    const miniatura = (req.query as { ver?: string }).ver === '1' && a.tipo === 'FOTO';
    const nomeSeguro = encodeURIComponent(a.nome);
    return res
      .header('content-type', regra.mime).header('content-length', info.size).header('x-content-type-options', 'nosniff').header('cache-control', 'private, max-age=3600')
      .header('content-disposition', `${miniatura ? 'inline' : 'attachment'}; filename*=UTF-8''${nomeSeguro}`)
      .send(createReadStream(caminho));
  });

  async function apagarDoDisco(lojaId: string, a: Linha) {
    await rm(caminhoArquivo(lojaId, a.id, a.extensao), { force: true });
    await db.execute(sql`UPDATE social_arquivos SET apagado_em = NOW() WHERE id = ${a.id}`);
    await db.execute(sql`DELETE FROM social_postagem_arquivos WHERE arquivo_id = ${a.id}`);
  }

  app.delete('/api/social/arquivos/:id', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const [a] = uuid.safeParse(id).success ? await linhas(db, sql`SELECT * FROM social_arquivos WHERE id = ${id} AND loja_id = ${u.lojaId} AND apagado_em IS NULL`) : [];
    if (!a) return res.code(404).send({ erro: 'Arquivo não encontrado.' });
    // Arquivo de postagem que já está com o Presidente ou foi publicada só o Presidente apaga.
    const [uso] = await linhas(db, sql`SELECT COUNT(*) AS n FROM social_postagem_arquivos pa JOIN social_postagens p ON p.id = pa.postagem_id
      WHERE pa.arquivo_id = ${id} AND p.status IN ('ENVIADO', 'PUBLICADO')`);
    if (Number(uso!.n) > 0 && !pode(u, 'social.publicar')) return res.code(409).send({ erro: 'Este arquivo está num pacote enviado ao Presidente. Peça para ele devolver a postagem antes.' });
    await apagarDoDisco(u.lojaId, a);
    return { ok: true, nome: a.nome };
  });

  // Limpeza manual (só o Presidente): arquivos que só pertencem a postagens publicadas há mais de 90 dias.
  const antigos = (lojaId: string) => linhas(db, sql`SELECT a.* FROM social_arquivos a
    WHERE a.loja_id = ${lojaId} AND a.apagado_em IS NULL
      AND EXISTS (SELECT 1 FROM social_postagem_arquivos pa JOIN social_postagens p ON p.id = pa.postagem_id WHERE pa.arquivo_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM social_postagem_arquivos pa JOIN social_postagens p ON p.id = pa.postagem_id
        WHERE pa.arquivo_id = a.id AND (p.status <> 'PUBLICADO' OR p.publicado_em > NOW() - make_interval(days => ${DIAS_ARQUIVO_ANTIGO})))`);
  app.get('/api/social/arquivos-antigos', publicar, async (req) => {
    const rows = await antigos(req.usuario!.lojaId);
    return { dias: DIAS_ARQUIVO_ANTIGO, quantidade: rows.length, tamanho: rows.reduce((s, r) => s + Number(r.tamanho), 0) };
  });
  app.post('/api/social/arquivos-antigos/apagar', publicar, async (req) => {
    const u = req.usuario!;
    const rows = await antigos(u.lojaId);
    for (const a of rows) await apagarDoDisco(u.lojaId, a);
    return { apagados: rows.length };
  });

  // ---------- Campanhas e metas ----------
  const campanhaTela = (c: Linha) => ({
    id: c.id as string, nome: c.nome as string, meta: c.meta as string, inicio: (c.inicio_iso as string | null) ?? null, fim: (c.fim_iso as string | null) ?? null,
    alcance: c.alcance as number | null, curtidas: c.curtidas as number | null, mensagens: c.mensagens as number | null, resultados: c.resultados as string,
    postagens: Number(c.postagens ?? 0), criadoPor: c.criado_por as string,
  });
  const COLS_CAMP = sql`c.*, to_char(c.inicio, 'YYYY-MM-DD') AS inicio_iso, to_char(c.fim, 'YYYY-MM-DD') AS fim_iso,
    (SELECT COUNT(*) FROM social_postagens p WHERE p.campanha_id = c.id) AS postagens`;

  app.get('/api/social/campanhas', ver, async (req) => {
    const rows = await linhas(db, sql`SELECT ${COLS_CAMP} FROM social_campanhas c WHERE c.loja_id = ${req.usuario!.lojaId} ORDER BY c.inicio DESC NULLS FIRST, c.criado_em DESC`);
    return { campanhas: rows.map(campanhaTela) };
  });
  app.post('/api/social/campanhas', editar, async (req, res) => {
    const u = req.usuario!;
    const c = corpoCampanha.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const d = c.data;
    if (d.inicio && d.fim && d.fim < d.inicio) return res.code(400).send({ erro: 'A data final não pode ser antes da inicial.' });
    const [n] = await linhas(db, sql`INSERT INTO social_campanhas (loja_id, nome, meta, inicio, fim, alcance, curtidas, mensagens, resultados, criado_por)
      VALUES (${u.lojaId}, ${d.nome}, ${d.meta}, ${d.inicio ?? null}, ${d.fim ?? null}, ${d.alcance ?? null}, ${d.curtidas ?? null}, ${d.mensagens ?? null}, ${d.resultados}, ${u.nome}) RETURNING id`);
    const [r] = await linhas(db, sql`SELECT ${COLS_CAMP} FROM social_campanhas c WHERE c.id = ${n!.id}`);
    return res.code(201).send({ campanha: campanhaTela(r!) });
  });
  app.put('/api/social/campanhas/:id', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const c = corpoCampanha.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: mensagemErro(c.error) });
    const d = c.data;
    if (d.inicio && d.fim && d.fim < d.inicio) return res.code(400).send({ erro: 'A data final não pode ser antes da inicial.' });
    const ok = uuid.safeParse(id).success
      ? await linhas(db, sql`UPDATE social_campanhas SET nome = ${d.nome}, meta = ${d.meta}, inicio = ${d.inicio ?? null}, fim = ${d.fim ?? null}, alcance = ${d.alcance ?? null},
          curtidas = ${d.curtidas ?? null}, mensagens = ${d.mensagens ?? null}, resultados = ${d.resultados}, atualizado_em = NOW() WHERE id = ${id} AND loja_id = ${u.lojaId} RETURNING id`)
      : [];
    if (!ok[0]) return res.code(404).send({ erro: 'Campanha não encontrada.' });
    const [r] = await linhas(db, sql`SELECT ${COLS_CAMP} FROM social_campanhas c WHERE c.id = ${id}`);
    return { campanha: campanhaTela(r!) };
  });
  app.delete('/api/social/campanhas/:id', editar, async (req, res) => {
    const u = req.usuario!;
    const id = (req.params as { id: string }).id;
    const r = uuid.safeParse(id).success ? await linhas(db, sql`DELETE FROM social_campanhas WHERE id = ${id} AND loja_id = ${u.lojaId} RETURNING nome`) : [];
    return r[0] ? { ok: true, nome: r[0].nome } : res.code(404).send({ erro: 'Campanha não encontrada.' });
  });

  // Resumo para a tela inicial do setor.
  app.get('/api/social/resumo', ver, async (req) => {
    const u = req.usuario!;
    const rows = await linhas(db, sql`SELECT status, COUNT(*) AS n FROM social_postagens WHERE loja_id = ${u.lojaId} GROUP BY status`);
    const por = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    return { porStatus: por, podePublicar: pode(u, 'social.publicar'), podeEditar: pode(u, 'social.editar') };
  });
}
