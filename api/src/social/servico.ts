import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { pode } from '../auth/permissoes.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import type { Banco } from '../db/conexao.js';
import { faltaNoPacote, FORMATOS, NOMES_STATUS, REDES, STATUS, type StatusPostagem } from './regras.js';

/**
 * Regras das postagens do Social Mídia, compartilhadas pela tela (rotas/social.ts) e pela API da Gabrielly (/api/v1/social):
 * as mesmas validações, no servidor, nos dois caminhos.
 */
export class ErroSocial extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

type Linha = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const linhas = async (db: Banco, q: ReturnType<typeof sql>): Promise<Linha[]> => (await db.execute(q)).rows as Linha[];
const uuid = z.uuid();
export const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.');
export const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido (use HH:MM).');
const texto = (max: number) => z.string().trim().max(max);
export const linkPost = z.string().trim().max(500).refine((v) => /^https:\/\/[^\s]+$/i.test(v), 'Link inválido: use o endereço completo do post, começando com https://.');

export const corpoPostagem = z.object({
  titulo: texto(140).min(1, 'Informe o título da postagem.'),
  rede: z.enum(REDES, { message: 'Escolha a rede.' }),
  formato: z.enum(FORMATOS).default('FOTO'),
  dataPostagem: dataIso.nullable().optional(),
  horario: hora.nullable().optional(),
  legenda: texto(5000).default(''),
  observacao: texto(2000).default(''),
  /** Modelo (template) do criativo; link do post já publicado. Opcionais: quem não manda não altera. */
  modelo: texto(120).optional(),
  linkPublicado: linkPost.nullable().optional(),
  campanhaId: uuid.nullable().optional(),
  /** `undefined` = não mexe nos arquivos já ligados. */
  arquivos: z.array(uuid).max(30).optional(),
});
export type CorpoPostagem = z.infer<typeof corpoPostagem>;

export const postagemTela = (p: Linha) => ({
  id: p.id as string, titulo: p.titulo as string, rede: p.rede as string, formato: p.formato as string,
  dataPostagem: (p.data_iso as string | null) ?? null, horario: (p.hora_txt as string | null) ?? null, legenda: p.legenda as string,
  observacao: p.observacao as string, modelo: (p.modelo as string | null) ?? '', linkPublicado: (p.link_publicado as string | null) ?? null,
  status: p.status as StatusPostagem, statusNome: NOMES_STATUS[p.status as StatusPostagem],
  campanhaId: (p.campanha_id as string | null) ?? null, campanha: (p.campanha_nome as string | null) ?? null,
  criadoPor: p.criado_por as string, atualizadoEm: new Date(p.atualizado_em).toISOString(),
  enviadoEm: p.enviado_em ? new Date(p.enviado_em).toISOString() : null,
  publicadoEm: p.publicado_em ? new Date(p.publicado_em).toISOString() : null, publicadoPor: (p.publicado_por as string | null) ?? null,
  qtdArquivos: Number(p.qtd_arquivos ?? 0), capaId: (p.capa_id as string | null) ?? null,
});

export const COLS_POSTAGEM = sql`p.*, to_char(p.data_postagem, 'YYYY-MM-DD') AS data_iso, to_char(p.horario, 'HH24:MI') AS hora_txt,
  c.nome AS campanha_nome,
  (SELECT COUNT(*) FROM social_postagem_arquivos pa JOIN social_arquivos a ON a.id = pa.arquivo_id AND a.apagado_em IS NULL WHERE pa.postagem_id = p.id) AS qtd_arquivos,
  (SELECT a.id FROM social_postagem_arquivos pa JOIN social_arquivos a ON a.id = pa.arquivo_id AND a.apagado_em IS NULL AND a.tipo = 'FOTO'
     WHERE pa.postagem_id = p.id ORDER BY pa.ordem LIMIT 1) AS capa_id`;
export const DE_POSTAGEM = sql`FROM social_postagens p LEFT JOIN social_campanhas c ON c.id = p.campanha_id`;

export const arquivoTela = (a: Linha) => ({
  id: a.id as string, nome: a.nome as string, tipo: a.tipo as string, extensao: a.extensao as string, tamanho: Number(a.tamanho),
  produto: a.produto as string, ambiente: a.ambiente as string, enviadoPor: a.enviado_por as string, enviadoEm: new Date(a.enviado_em).toISOString(),
  ...(a.ordem !== undefined ? { ordem: Number(a.ordem) } : {}), ...(a.usos !== undefined ? { usos: Number(a.usos) } : {}),
});

export async function detalhePostagem(db: Banco, lojaId: string, id: string) {
  if (!uuid.safeParse(id).success) return null;
  const [p] = await linhas(db, sql`SELECT ${COLS_POSTAGEM} ${DE_POSTAGEM} WHERE p.id = ${id} AND p.loja_id = ${lojaId}`);
  if (!p) return null;
  const arqs = await linhas(db, sql`SELECT a.*, pa.ordem FROM social_postagem_arquivos pa JOIN social_arquivos a ON a.id = pa.arquivo_id
    WHERE pa.postagem_id = ${id} AND a.apagado_em IS NULL ORDER BY pa.ordem, a.enviado_em`);
  return { ...postagemTela(p), arquivos: arqs.map(arquivoTela) };
}

async function ligarArquivos(db: Banco, lojaId: string, postagemId: string, ids: string[]) {
  await db.execute(sql`DELETE FROM social_postagem_arquivos WHERE postagem_id = ${postagemId}`);
  let ordem = 0;
  for (const a of new Set(ids)) {
    await db.execute(sql`INSERT INTO social_postagem_arquivos (postagem_id, arquivo_id, ordem)
      SELECT ${postagemId}, id, ${ordem++} FROM social_arquivos WHERE id = ${a} AND loja_id = ${lojaId} AND apagado_em IS NULL`);
  }
}

async function campanhaValida(db: Banco, lojaId: string, id: string | null | undefined) {
  if (!id) return;
  const [c] = await linhas(db, sql`SELECT 1 FROM social_campanhas WHERE id = ${id} AND loja_id = ${lojaId}`);
  if (!c) throw new ErroSocial('Campanha não encontrada.');
}

export async function criarPostagem(db: Banco, u: UsuarioSessao, d: CorpoPostagem) {
  await campanhaValida(db, u.lojaId, d.campanhaId);
  const [n] = await linhas(db, sql`INSERT INTO social_postagens (loja_id, titulo, rede, formato, data_postagem, horario, legenda, observacao, modelo, campanha_id, criado_por)
    VALUES (${u.lojaId}, ${d.titulo}, ${d.rede}, ${d.formato}, ${d.dataPostagem ?? null}, ${d.horario ?? null}, ${d.legenda}, ${d.observacao}, ${d.modelo ?? ''}, ${d.campanhaId ?? null}, ${u.nome})
    RETURNING id`);
  if (d.arquivos) await ligarArquivos(db, u.lojaId, n!.id, d.arquivos);
  return n!.id as string;
}

/** Edita a postagem. Pacote que já estava com o Presidente volta para "Em produção" (ele não posta a versão antiga). */
export async function editarPostagem(db: Banco, u: UsuarioSessao, id: string, d: CorpoPostagem) {
  const atual = uuid.safeParse(id).success ? (await linhas(db, sql`SELECT status FROM social_postagens WHERE id = ${id} AND loja_id = ${u.lojaId}`))[0] : null;
  if (!atual) throw new ErroSocial('Postagem não encontrada.', 404);
  if (atual.status === 'PUBLICADO' && !pode(u, 'social.publicar')) throw new ErroSocial('Postagem já publicada: só o Presidente altera.', 409);
  await campanhaValida(db, u.lojaId, d.campanhaId);
  const voltou = atual.status === 'ENVIADO';
  await db.execute(sql`UPDATE social_postagens SET titulo = ${d.titulo}, rede = ${d.rede}, formato = ${d.formato}, data_postagem = ${d.dataPostagem ?? null},
    horario = ${d.horario ?? null}, legenda = ${d.legenda}, observacao = ${d.observacao}, campanha_id = ${d.campanhaId ?? null}, atualizado_em = NOW()
    ${d.modelo !== undefined ? sql`, modelo = ${d.modelo}` : sql``} ${d.linkPublicado !== undefined ? sql`, link_publicado = ${d.linkPublicado}` : sql``}
    ${voltou ? sql`, status = 'EM_PRODUCAO', enviado_em = NULL` : sql``} WHERE id = ${id}`);
  if (d.arquivos) await ligarArquivos(db, u.lojaId, id, d.arquivos);
  return { voltouParaProducao: voltou };
}

export async function mudarStatusPostagem(db: Banco, u: UsuarioSessao, id: string, novo: StatusPostagem) {
  const p = await detalhePostagem(db, u.lojaId, id);
  if (!p) throw new ErroSocial('Postagem não encontrada.', 404);
  const ehPresidente = pode(u, 'social.publicar');
  // Gabriel (13/12/2026): publicar vale de qualquer status, sem exigir sequência nem pacote completo (a publicação acontece fora do sistema).
  if (novo === 'PUBLICADO' && !ehPresidente) throw new ErroSocial('Só o Presidente marca como Publicado.', 403);
  if (p.status === 'PUBLICADO' && !ehPresidente) throw new ErroSocial('Postagem já publicada: só o Presidente altera.', 403);
  if (novo === 'ENVIADO') {
    const falta = faltaNoPacote({ legenda: p.legenda, dataPostagem: p.dataPostagem, horario: p.horario }, p.arquivos.length);
    if (falta.length) throw new ErroSocial(`Pacote incompleto. Falta: ${falta.join(', ')}.`, 409);
  }
  await db.execute(sql`UPDATE social_postagens SET status = ${novo}, atualizado_em = NOW(),
    enviado_em = ${novo === 'ENVIADO' ? sql`NOW()` : novo === 'PUBLICADO' ? sql`enviado_em` : sql`NULL`},
    publicado_em = ${novo === 'PUBLICADO' ? sql`NOW()` : sql`NULL`}, publicado_por = ${novo === 'PUBLICADO' ? u.nome : null} WHERE id = ${id}`);
}

/** Guarda só o link do post publicado (não mexe no status nem em mais nada da postagem). */
export async function guardarLink(db: Banco, u: UsuarioSessao, id: string, link: string | null) {
  const [p] = uuid.safeParse(id).success ? await linhas(db, sql`SELECT status FROM social_postagens WHERE id = ${id} AND loja_id = ${u.lojaId}`) : [];
  if (!p) throw new ErroSocial('Postagem não encontrada.', 404);
  await db.execute(sql`UPDATE social_postagens SET link_publicado = ${link}, atualizado_em = NOW() WHERE id = ${id}`);
}

export const NOMES = NOMES_STATUS;
export { STATUS };
