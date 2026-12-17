import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { Banco } from '../db/conexao.js';
import { FORMATOS, REDES, STATUS } from '../social/regras.js';
import {
  COLS_POSTAGEM, criarPostagem, DE_POSTAGEM, dataIso, detalhePostagem, editarPostagem, ErroSocial, guardarLink, hora, linkPost, mudarStatusPostagem, postagemTela,
} from '../social/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 2: Social Mídia. Mesmas regras da tela (social/servico.ts): "Publicado" só quem tem social.publicar, pacote completo para
 * "Enviado ao Presidente", editar pacote já enviado volta para "Em produção". Arquivos (fotos, vídeos) ficam para a tela por enquanto. Sem DELETE.
 */
export function registrarSocial(x: DepsFase2) {
  const { app, r, ErroApi, ler, u, criando } = x;
  const db = app.db as unknown as Banco;
  const ver = { preHandler: exigir('social.ver') };
  const editar = { preHandler: exigir('social.editar') };
  const uuid = z.uuid();
  const texto = (max: number) => z.string().trim().max(max);

  /** Regra da tela vira o erro da API (JSON com `codigo`). */
  async function regra<T>(f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      if (e instanceof ErroSocial) throw new ErroApi(e.message, e.status, e.status === 404 ? 'NAO_ENCONTRADO' : e.status === 403 ? 'SEM_PERMISSAO' : e.status === 409 ? 'CONFLITO' : 'VALIDACAO');
      throw e;
    }
  }
  const achar = async (req: { params: unknown }) => {
    const p = await detalhePostagem(db, u(req as never).lojaId, (req.params as { id: string }).id);
    if (!p) throw new ErroApi('Postagem não encontrada.', 404, 'NAO_ENCONTRADO');
    return p;
  };

  r.get('/api/v1/social/postagens', ver, async (req) => {
    const q = ler(z.object({
      de: dataIso.optional(), ate: dataIso.optional(), status: z.enum(STATUS).optional(), rede: z.enum(REDES).optional(), campanha: uuid.optional(),
      limite: z.coerce.number().int().min(1).max(500).default(200),
    }), req.query);
    if (q.de && q.ate && q.ate < q.de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
    const rows = (await db.execute(sql`SELECT ${COLS_POSTAGEM} ${DE_POSTAGEM} WHERE p.loja_id = ${u(req).lojaId}
      ${q.status ? sql`AND p.status = ${q.status}` : sql``} ${q.rede ? sql`AND p.rede = ${q.rede}` : sql``} ${q.campanha ? sql`AND p.campanha_id = ${q.campanha}` : sql``}
      ${q.de ? sql`AND p.data_postagem >= ${q.de}` : sql``} ${q.ate ? sql`AND p.data_postagem <= ${q.ate}` : sql``}
      ORDER BY p.data_postagem NULLS FIRST, p.horario NULLS FIRST, p.criado_em LIMIT ${q.limite}`)).rows as Record<string, unknown>[];
    return { total: rows.length, periodo: { de: q.de ?? null, ate: q.ate ?? null }, postagens: rows.map(postagemTela) };
  });

  r.get<{ Params: { id: string } }>('/api/v1/social/postagens/:id', ver, async (req) => ({ postagem: await achar(req) }));

  const campos = {
    titulo: texto(140).min(1, 'Informe o título da postagem.'),
    rede: z.enum(REDES, { message: 'Escolha a rede.' }),
    formato: z.enum(FORMATOS, { message: 'Tipo de layout: FOTO, CARROSSEL ou VIDEO.' }),
    dataPostagem: dataIso.nullable(), horario: hora.nullable(), legenda: texto(5000), observacao: texto(2000), modelo: texto(120),
    campanhaId: uuid.nullable(),
  };

  r.post('/api/v1/social/postagens', editar, async (req, res) => {
    const b = ler(z.object({ ...campos, formato: campos.formato.default('FOTO') }).partial({ dataPostagem: true, horario: true, legenda: true, observacao: true, modelo: true, campanhaId: true }).strict(), req.body);
    return criando(req, res, req.body, async () => {
      const id = await regra(() => criarPostagem(db, u(req), { legenda: '', observacao: '', ...b } as never));
      return { status: 201, corpo: { postagem: await detalhePostagem(db, u(req).lojaId, id) } };
    });
  });

  /** Edição parcial: o que não vier fica como estava. */
  r.patch<{ Params: { id: string } }>('/api/v1/social/postagens/:id', editar, async (req) => {
    const b = ler(z.object(campos).partial().extend({ linkPublicado: linkPost.nullable().optional() }).strict(), req.body);
    if (!Object.keys(b).length) throw new ErroApi('Nada para alterar.', 400, 'VALIDACAO');
    const p = await achar(req);
    const mesclado = {
      titulo: b.titulo ?? p.titulo, rede: b.rede ?? p.rede, formato: b.formato ?? p.formato,
      dataPostagem: b.dataPostagem !== undefined ? b.dataPostagem : p.dataPostagem, horario: b.horario !== undefined ? b.horario : p.horario,
      legenda: b.legenda ?? p.legenda, observacao: b.observacao ?? p.observacao, modelo: b.modelo ?? p.modelo,
      campanhaId: b.campanhaId !== undefined ? b.campanhaId : p.campanhaId, ...(b.linkPublicado !== undefined ? { linkPublicado: b.linkPublicado } : {}),
    };
    const { voltouParaProducao } = await regra(() => editarPostagem(db, u(req), p.id, mesclado as never));
    return { postagem: await detalhePostagem(db, u(req).lojaId, p.id), voltouParaProducao };
  });

  /** Avançar ou voltar: `{ "status": "APROVADO" }` ou `{ "acao": "AVANCAR" | "VOLTAR" }` (um passo na ordem Ideia, Em produção, Aprovado, Enviado, Publicado). */
  r.post<{ Params: { id: string } }>('/api/v1/social/postagens/:id/status', editar, async (req) => {
    const b = ler(z.object({ status: z.enum(STATUS).optional(), acao: z.enum(['AVANCAR', 'VOLTAR']).optional() }).strict().refine((v) => !!v.status !== !!v.acao, 'Envie "status" ou "acao" (um dos dois).'), req.body);
    const p = await achar(req);
    const i = STATUS.indexOf(p.status);
    const novo = b.status ?? STATUS[b.acao === 'AVANCAR' ? i + 1 : i - 1];
    if (!novo) throw new ErroApi(b.acao === 'AVANCAR' ? 'A postagem já está Publicada.' : 'A postagem já está em Ideia.', 409, 'CONFLITO');
    await regra(() => mudarStatusPostagem(db, u(req), p.id, novo));
    return { postagem: await detalhePostagem(db, u(req).lojaId, p.id), status: novo };
  });

  /** Guarda o link do post publicado (também em postagem já Publicada; só o link muda). */
  r.post<{ Params: { id: string } }>('/api/v1/social/postagens/:id/link', editar, async (req) => {
    const b = ler(z.object({ link: linkPost.nullable() }).strict(), req.body);
    const p = await achar(req);
    await regra(() => guardarLink(db, u(req), p.id, b.link));
    return { postagem: await detalhePostagem(db, u(req).lojaId, p.id) };
  });
}
