import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { pode } from '../auth/permissoes.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import {
  CANAIS, canaisDe, chaveDireta, podeVerCanal, ehDireta, ICONES_CANAL, outroDaDireta, participaDaDireta, podePostarNoCanal, SISTEMA_ID, SISTEMA_NOME, TEM_SENHA,
} from '../chat/canais.js';
import { etiquetaDe } from '../chat/etiquetas.js';
import { assinar, publicar } from '../chat/barramento.js';
import type { Banco } from '../db/conexao.js';

/**
 * Chat interno entre funcionários (09/12/2026). Só funcionários logados, separado do WhatsApp do cliente.
 * Conversa que o navegador usa: id do canal ('geral', 'vendas'...) ou 'd:<id do colega>' (conversa direta).
 * Cada chamada confere no servidor se o perfil pode ver/postar na conversa (esconder na tela não basta).
 * O conteúdo das mensagens NUNCA vai para o log de auditoria (só "enviou mensagem no canal X").
 */
const ONLINE_MIN = 5;
const MAX_FOTO = 400_000;
const MAX_ANEXO = 2_500_000;
const ehJpeg = (b: Buffer) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const uuid = z.uuid();

/**
 * Arquivos e áudios do chat (11/12/2026): PDF, JPG, PNG e áudio gravado no aparelho. O tipo vale pelo CONTEÚDO (primeiros bytes),
 * nunca pelo nome ou pelo tipo que o navegador diz. Ficam em disco (CHAT_PASTA, padrão /dados/chat), nunca no banco nem no repositório.
 */
const pastaChat = () => process.env.CHAT_PASTA || '/dados/chat';
const MB = 1024 * 1024;
type TipoArquivo = { tipo: string; ext: string; categoria: 'imagem' | 'pdf' | 'audio'; max: number };
export function detectarArquivo(b: Buffer, audio: boolean): TipoArquivo | null {
  if (b.length < 12) return null;
  if (!audio) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { tipo: 'image/jpeg', ext: 'jpg', categoria: 'imagem', max: 10 * MB };
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { tipo: 'image/png', ext: 'png', categoria: 'imagem', max: 10 * MB };
    if (b.subarray(0, 5).toString('latin1') === '%PDF-') return { tipo: 'application/pdf', ext: 'pdf', categoria: 'pdf', max: 15 * MB };
    return null;
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { tipo: 'audio/webm', ext: 'webm', categoria: 'audio', max: 10 * MB };
  if (b.subarray(0, 4).toString('latin1') === 'OggS') return { tipo: 'audio/ogg', ext: 'ogg', categoria: 'audio', max: 10 * MB };
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return { tipo: 'audio/mp4', ext: 'm4a', categoria: 'audio', max: 10 * MB };
  return null;
}
const nomeSeguro = (nome: string, ext: string) => {
  const base = nome.replace(/[\\/\u0000-\u001f"<>|?*:]/g, '_').replace(/\.[A-Za-z0-9]{1,5}$/, '').trim().slice(0, 120) || 'arquivo';
  return `${base}.${ext}`;
};
const TIPOS_CAT: Record<string, 'imagem' | 'pdf' | 'audio'> = {
  'image/jpeg': 'imagem', 'image/png': 'imagem', 'application/pdf': 'pdf', 'audio/webm': 'audio', 'audio/ogg': 'audio', 'audio/mp4': 'audio',
};

type Linha = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const linhas = async (db: Banco, q: ReturnType<typeof sql>): Promise<Linha[]> => (await db.execute(q)).rows as Linha[];

/** Chave do navegador -> chave guardada. null = sem acesso. */
export async function resolver(db: Banco, u: UsuarioSessao, chave: string): Promise<string | null> {
  if (chave.startsWith('d:')) {
    const outro = chave.slice(2);
    // "Sistema" é uma conversa direta só de leitura (avisos automáticos para a pessoa); não é um usuário.
    // Atendente - Nível 1 (16/12/2026): não vê avisos do sistema e só conversa com Funcionário ou Presidente (não com outro Atendente).
    if (outro === SISTEMA_ID) return u.perfil === 'ATENDENTE' ? null : chaveDireta(u.id, SISTEMA_ID);
    if (!uuid.safeParse(outro).success || outro === u.id) return null;
    const [ok] = await linhas(db, sql`SELECT 1 FROM usuarios WHERE id = ${outro} AND loja_id = ${u.lojaId} AND ativo AND excluido_em IS NULL
      AND NOT (${u.perfil === 'ATENDENTE'}::boolean AND perfil = 'ATENDENTE')`);
    return ok ? chaveDireta(u.id, outro) : null;
  }
  return canaisDe(u).some((c) => c.id === chave) ? chave : null;
}

/** Guardada -> chave do ponto de vista de quem está vendo. */
const paraNavegador = (conversa: string, euId: string) => (ehDireta(conversa) ? `d:${outroDaDireta(conversa, euId)}` : conversa);

function acessoGuardada(u: UsuarioSessao, conversa: string): boolean {
  return ehDireta(conversa) ? participaDaDireta(conversa, u.id) : canaisDe(u).some((c) => c.id === conversa);
}

/**
 * Funcionário novo NÃO vê o que foi dito antes de ele existir (Gabriel, 11/12/2026): só vale mensagem, arquivo e áudio
 * enviados depois da criação do usuário. Vale em lista, leitura, busca, anexos e download direto.
 */
export async function desde(db: Banco, u: UsuarioSessao): Promise<string> {
  const [x] = await linhas(db, sql`SELECT criado_em FROM usuarios WHERE id = ${u.id}`);
  return x?.criado_em ? new Date(x.criado_em).toISOString() : '1970-01-01T00:00:00Z';
}
export const aPartirDe = (d: string) => sql`m.em >= ${d}::timestamptz`;

/** Texto curto de um arquivo na lista de conversas ("tipo|nome|duração"). */
function rotuloArquivo(arq: string | null): string {
  if (!arq) return '';
  const [tipo, nome, dur] = arq.split('|');
  const cat = TIPOS_CAT[tipo ?? ''];
  if (cat === 'imagem') return '📷 Foto';
  if (cat === 'audio') { const s = Math.round(Number(dur) / 1000); return `🎤 Mensagem de voz ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
  return `📄 ${nome ?? 'Arquivo'}`;
}

/** Lista para `IN (...)`; Funcionário não tem canais, e `IN ()` vazio dá erro no SQL. */
export const emLista = (ids: string[]) => (ids.length ? sql.join(ids.map((c) => sql`${c}`), sql`, `) : sql`NULL`);

const resumo = (t: string) => (t.length > 120 ? `${t.slice(0, 120)}…` : t);

export function mensagemParaTela(m: Linha, euId: string) {
  return {
    id: String(m.id), conversa: paraNavegador(m.conversa, euId), autorId: m.autor_id, autor: m.autor_nome, perfil: m.autor_perfil,
    texto: m.apagada_em ? '' : m.texto, em: new Date(m.em).toISOString(), minha: m.autor_id === euId,
    respostaA: m.resposta_a ? { id: String(m.resposta_a), autor: m.resp_autor, texto: m.resp_apagada ? '' : resumo(m.resp_texto ?? ''), apagada: !!m.resp_apagada } : null,
    respostas: Number(m.respostas ?? 0), mencionaMim: !m.apagada_em && (m.mencoes ?? []).includes(euId), anexo: !m.apagada_em && !!m.tem_anexo,
    arquivo: !m.apagada_em && m.arq_id ? {
      id: String(m.arq_id), nome: m.arq_nome as string, tipo: m.arq_tipo as string, categoria: TIPOS_CAT[m.arq_tipo as string] ?? 'pdf',
      tamanho: Number(m.arq_tamanho), duracaoMs: m.arq_duracao == null ? null : Number(m.arq_duracao),
    } : null,
    sistema: m.autor_id === SISTEMA_ID, etiqueta: etiquetaDe(m.etiqueta as string | null),
    apagada: m.apagada_em ? { em: new Date(m.apagada_em).toISOString(), por: m.apagada_por as string } : null,
    resolvida: m.resolvida_em ? { em: new Date(m.resolvida_em).toISOString(), por: m.resolvida_por } : null,
  };
}

export const COLUNAS = sql`m.*, ar.id AS arq_id, ar.nome AS arq_nome, ar.tipo AS arq_tipo, ar.tamanho AS arq_tamanho, ar.duracao_ms AS arq_duracao,
  r.autor_nome AS resp_autor, r.texto AS resp_texto, (r.apagada_em IS NOT NULL) AS resp_apagada,
  (SELECT COUNT(*) FROM chat_mensagens x WHERE x.resposta_a = m.id) AS respostas`;
export const JUNCAO = sql`FROM chat_mensagens m LEFT JOIN chat_mensagens r ON r.id = m.resposta_a LEFT JOIN chat_arquivos ar ON ar.mensagem_id = m.id`;

async function buscarUma(db: Banco, id: string | number, euId: string) {
  const [m] = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO} WHERE m.id = ${id}`);
  return m ? { bruta: m, tela: mensagemParaTela(m, euId) } : null;
}

const corpoEnviar = z.object({
  conversa: z.string().min(1).max(60),
  texto: z.string().trim().max(4000).default(''),
  respostaA: z.string().regex(/^\d+$/).optional(),
  anexo: z.object({ dados: z.string().max(3_600_000) }).optional(),
  arquivoId: z.uuid().optional(),
});

/**
 * Grava a mensagem já validada (permissão da conversa, senha no texto e foto conferidas por quem chama): resposta, menção, leitura e tempo real.
 * A tela e a API da Gabrielly (/api/v1) usam esta mesma função.
 */
export async function gravarMensagem(
  db: Banco, u: UsuarioSessao, conv: string,
  msg: { texto: string; foto?: Buffer | null; arquivoId?: string; respostaA?: string },
): Promise<{ erro: string } | { mensagem: ReturnType<typeof mensagemParaTela> }> {
  const { texto, arquivoId } = msg;
  const foto = msg.foto ?? null;
  if (arquivoId) {
    const [arq] = await linhas(db, sql`SELECT 1 FROM chat_arquivos WHERE id = ${arquivoId} AND autor_id = ${u.id} AND loja_id = ${u.lojaId} AND conversa = ${conv} AND mensagem_id IS NULL`);
    if (!arq) return { erro: 'Arquivo não encontrado. Envie o arquivo de novo.' };
  }
  let respostaA: string | null = null;
  if (msg.respostaA) {
    // Responder uma resposta continua na mesma conversa (thread da mensagem original).
    const [alvo] = await linhas(db, sql`SELECT id, resposta_a FROM chat_mensagens WHERE id = ${msg.respostaA} AND loja_id = ${u.lojaId} AND conversa = ${conv}`);
    if (!alvo) return { erro: 'Mensagem original não encontrada.' };
    respostaA = String(alvo.resposta_a ?? alvo.id);
  }
  // Menção: @Nome (nome completo ou primeiro nome) de alguém que participa desta conversa.
  const gente = await linhas(db, sql`SELECT id, nome, perfil, ler_avisos_financeiros AS ler FROM usuarios WHERE loja_id = ${u.lojaId} AND ativo AND excluido_em IS NULL AND id <> ${u.id}`);
  const minusculo = texto.toLowerCase();
  const mencoes = gente.filter((g) => {
    if (ehDireta(conv) ? !participaDaDireta(conv, g.id) : !canaisDe({ perfil: g.perfil, lerAvisosFinanceiros: !!g.ler }).some((k) => k.id === conv)) return false;
    const nome = String(g.nome).toLowerCase();
    const primeiro = nome.split(/\s+/)[0]!;
    const acha = (n: string) => new RegExp(`@${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(minusculo);
    return acha(nome) || acha(primeiro);
  }).map((g) => g.id as string);
  const [nova] = await linhas(db, sql`
    INSERT INTO chat_mensagens (loja_id, conversa, autor_id, autor_nome, autor_perfil, texto, resposta_a, mencoes, tem_anexo)
    VALUES (${u.lojaId}, ${conv}, ${u.id}, ${u.nome}, ${u.perfil}, ${texto}, ${respostaA},
      ${mencoes.length ? sql`ARRAY[${sql.join(mencoes.map((m) => sql`${m}`), sql`, `)}]::uuid[]` : sql`'{}'::uuid[]`}, ${!!foto})
    RETURNING id`);
  if (foto) await db.execute(sql`INSERT INTO chat_anexos (mensagem_id, tipo, dados) VALUES (${nova!.id}, 'image/jpeg', ${foto})`);
  if (arquivoId) await db.execute(sql`UPDATE chat_arquivos SET mensagem_id = ${nova!.id} WHERE id = ${arquivoId}`);
  // Quem enviou já leu até aqui.
  await db.execute(sql`INSERT INTO chat_leituras (usuario_id, conversa, ate_id) VALUES (${u.id}, ${conv}, ${nova!.id})
    ON CONFLICT (usuario_id, conversa) DO UPDATE SET ate_id = GREATEST(chat_leituras.ate_id, EXCLUDED.ate_id)`);
  const m = (await buscarUma(db, nova!.id, u.id))!;
  // Cada pessoa recebe a mensagem já com os campos dela ("minha", "mencionaMim").
  publicar({ tipo: 'msg', lojaId: u.lojaId, conversa: conv, dados: { id: String(nova!.id), mencoes } });
  return { mensagem: m.tela };
}

export async function rotasChat(app: FastifyInstance) {
  const db = app.db;
  const pre = { preHandler: exigir('chat.usar') };

  // Conversas: canais do perfil + colegas, com não lidas e última mensagem.
  app.get('/api/chat/conversas', pre, async (req) => {
    const u = req.usuario!;
    const dsd = await desde(db, u);
    const canais = canaisDe(u).map((c) => c.id as string);
    const naoLidas = await linhas(db, sql`
      SELECT m.conversa, MAX(m.id) AS ultima_id,
        COUNT(*) FILTER (WHERE m.id > COALESCE(l.ate_id, 0) AND m.autor_id <> ${u.id} AND m.apagada_em IS NULL) AS nao_lidas,
        COUNT(*) FILTER (WHERE m.id > COALESCE(l.ate_id, 0) AND m.autor_id <> ${u.id} AND m.apagada_em IS NULL AND ${u.id}::uuid = ANY(m.mencoes)) AS mencoes
      FROM chat_mensagens m LEFT JOIN chat_leituras l ON l.usuario_id = ${u.id} AND l.conversa = m.conversa
      WHERE m.loja_id = ${u.lojaId} AND ${aPartirDe(dsd)} AND (m.conversa IN (${emLista(canais)})
        OR (m.conversa LIKE 'd:%' AND POSITION(${u.id} IN m.conversa) > 0))
      GROUP BY m.conversa`);
    const ids = naoLidas.map((n) => n.ultima_id);
    const ultimas = ids.length
      ? await linhas(db, sql`SELECT id, conversa, autor_nome, texto, tem_anexo, apagada_em, em, (SELECT tipo || '|' || nome || '|' || COALESCE(duracao_ms, 0) FROM chat_arquivos WHERE mensagem_id = chat_mensagens.id) AS arq FROM chat_mensagens WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`)
      : [];
    const info = new Map(naoLidas.map((n) => {
      const ult = ultimas.find((x) => String(x.id) === String(n.ultima_id))!;
      return [n.conversa as string, {
        naoLidas: Number(n.nao_lidas), mencoes: Number(n.mencoes), ultimaId: Number(n.ultima_id),
        ultima: { autor: ult.autor_nome, texto: ult.apagada_em ? 'Mensagem apagada' : ult.texto || rotuloArquivo(ult.arq as string | null) || (ult.tem_anexo ? '📷 Foto' : ''), em: new Date(ult.em).toISOString() },
      }];
    }));
    const vazio = { naoLidas: 0, mencoes: 0, ultimaId: 0, ultima: null };
    // Fixar (alfinete) e ocultar são escolhas de cada pessoa. Oculta volta sozinha quando chega mensagem nova.
    const prefs = new Map((await linhas(db, sql`SELECT conversa, fixada_em, oculta_ate_id FROM chat_preferencias WHERE usuario_id = ${u.id}`))
      .map((p) => [p.conversa as string, p]));
    const pref = (conversa: string, ultimaId: number) => {
      const p = prefs.get(conversa);
      return {
        fixadaEm: p?.fixada_em ? new Date(p.fixada_em).toISOString() : null,
        oculta: p?.oculta_ate_id != null && ultimaId <= Number(p.oculta_ate_id),
      };
    };
    const pessoas = await linhas(db, sql`
      SELECT u.id, u.nome, u.cargo, u.perfil, f.em AS foto_em,
        COALESCE(u.ultimo_acesso_em > NOW() - make_interval(mins => ${ONLINE_MIN}), false) AS online
      FROM usuarios u LEFT JOIN usuario_fotos f ON f.usuario_id = u.id
      WHERE u.loja_id = ${u.lojaId} AND u.ativo AND u.excluido_em IS NULL AND u.id <> ${u.id}
        AND NOT (${u.perfil === 'ATENDENTE'}::boolean AND u.perfil = 'ATENDENTE')
      ORDER BY u.nome`);
    const [eu] = await linhas(db, sql`SELECT em FROM usuario_fotos WHERE usuario_id = ${u.id}`);
    // Ícone do canal: o que o Presidente escolheu nesta empresa ou o padrão do tipo.
    const icones = new Map((await linhas(db, sql`SELECT canal, icone FROM chat_canais_icone WHERE loja_id = ${u.lojaId}`)).map((i) => [i.canal as string, i.icone as string]));
    return {
      eu: { id: u.id, nome: u.nome, perfil: u.perfil, fotoV: eu ? new Date(eu.em).getTime() : null },
      canais: CANAIS.filter((c) => canais.includes(c.id)).map((c) => ({
        tipo: 'canal' as const, id: c.id as string, nome: c.nome as string, descricao: c.descricao as string, icone: icones.get(c.id) ?? (c.icone as string),
        podePostar: podePostarNoCanal(u.perfil, c.id, pode(u, 'chat.avisos')), ...(info.get(c.id) ?? vazio), ...pref(c.id, info.get(c.id)?.ultimaId ?? 0),
      })),
      pessoas: [...(u.perfil === 'ATENDENTE' ? [] : [{
        tipo: 'pessoa' as const, id: `d:${SISTEMA_ID}`, usuarioId: SISTEMA_ID, nome: SISTEMA_NOME, cargo: 'Avisos automáticos',
        perfil: 'ADMIN', online: false, fotoV: null, podePostar: false,
        ...(info.get(chaveDireta(u.id, SISTEMA_ID)) ?? vazio), ...pref(chaveDireta(u.id, SISTEMA_ID), info.get(chaveDireta(u.id, SISTEMA_ID))?.ultimaId ?? 0),
      }]), ...pessoas.map((p) => ({
        tipo: 'pessoa' as const, id: `d:${p.id}`, usuarioId: p.id as string, nome: p.nome as string, cargo: p.cargo as string | null,
        perfil: p.perfil as string, online: !!p.online, fotoV: p.foto_em ? new Date(p.foto_em).getTime() : null,
        podePostar: true, ...(info.get(chaveDireta(u.id, p.id)) ?? vazio), ...pref(chaveDireta(u.id, p.id), info.get(chaveDireta(u.id, p.id))?.ultimaId ?? 0),
      }))],
    };
  });

  const consultaMsgs = z.object({
    conversa: z.string().min(1).max(60),
    antes: z.string().regex(/^\d+$/).optional(),
    depois: z.string().regex(/^\d+$/).optional(),
    raiz: z.string().regex(/^\d+$/).optional(),
    limite: z.coerce.number().int().min(1).max(100).default(50),
  });
  app.get('/api/chat/mensagens', pre, async (req, res) => {
    const u = req.usuario!;
    const q = consultaMsgs.safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Pedido inválido.' });
    const conv = await resolver(db, u, q.data.conversa);
    if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    const dsd = await desde(db, u);
    let rows: Linha[];
    if (q.data.raiz) {
      rows = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO} WHERE m.loja_id = ${u.lojaId} AND m.conversa = ${conv} AND ${aPartirDe(dsd)}
        AND (m.id = ${q.data.raiz} OR m.resposta_a = ${q.data.raiz}) ORDER BY m.id`);
      return { mensagens: rows.map((m) => mensagemParaTela(m, u.id)), temMais: false };
    }
    if (q.data.depois) {
      rows = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO} WHERE m.loja_id = ${u.lojaId} AND m.conversa = ${conv} AND ${aPartirDe(dsd)}
        AND m.id > ${q.data.depois} ORDER BY m.id LIMIT 200`);
      return { mensagens: rows.map((m) => mensagemParaTela(m, u.id)), temMais: false };
    }
    rows = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO} WHERE m.loja_id = ${u.lojaId} AND m.conversa = ${conv} AND ${aPartirDe(dsd)}
      ${q.data.antes ? sql`AND m.id < ${q.data.antes}` : sql``} ORDER BY m.id DESC LIMIT ${q.data.limite + 1}`);
    const temMais = rows.length > q.data.limite;
    return { mensagens: rows.slice(0, q.data.limite).reverse().map((m) => mensagemParaTela(m, u.id)), temMais };
  });

  app.post('/api/chat/mensagens', { ...pre, bodyLimit: 4_000_000 }, async (req, res) => {
    const u = req.usuario!;
    const c = corpoEnviar.safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Mensagem inválida.' });
    const { texto, anexo, arquivoId } = c.data;
    if (!texto && !anexo && !arquivoId) return res.code(400).send({ erro: 'Escreva uma mensagem ou anexe um arquivo.' });
    const conv = await resolver(db, u, c.data.conversa);
    if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    if (conv.includes(SISTEMA_ID)) return res.code(403).send({ erro: 'O Sistema só envia avisos; não dá para responder.' });
    if (!ehDireta(conv) && !podePostarNoCanal(u.perfil, conv, pode(u, 'chat.avisos'))) {
      return res.code(403).send({ erro: 'Só o Administrador pode postar neste canal.' });
    }
    if (TEM_SENHA.test(texto)) return res.code(422).send({ erro: 'Por segurança, não é permitido compartilhar senhas no chat.' });
    let foto: Buffer | null = null;
    if (anexo) {
      foto = Buffer.from(anexo.dados, 'base64');
      if (!ehJpeg(foto) || foto.length > MAX_ANEXO) return res.code(400).send({ erro: 'Foto inválida ou grande demais.' });
    }
    const r = await gravarMensagem(db, u, conv, { texto, foto, arquivoId, respostaA: c.data.respostaA });
    if ('erro' in r) return res.code(400).send({ erro: r.erro });
    return res.code(201).send({ mensagem: r.mensagem });
  });

  // Apagar mensagem: cada pessoa apaga as suas; o Administrador apaga qualquer uma das conversas que pode ver.
  // O texto e a foto somem de verdade (ficam só "mensagem apagada", quem apagou e quando). O log não guarda o conteúdo.
  app.delete('/api/chat/mensagens/:id', pre, async (req, res) => {
    const u = req.usuario!;
    const { id } = req.params as { id: string };
    if (!/^\d+$/.test(id)) return res.code(400).send({ erro: 'Pedido inválido.' });
    const [m] = await linhas(db, sql`SELECT conversa, autor_id, apagada_em, em FROM chat_mensagens WHERE id = ${id} AND loja_id = ${u.lojaId}`);
    if (!m || !acessoGuardada(u, m.conversa) || new Date(m.em) < new Date(await desde(db, u))) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    if (m.autor_id !== u.id && u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Você só pode apagar as suas mensagens.' });
    if (!m.apagada_em) {
      await db.execute(sql`UPDATE chat_mensagens SET texto = '', tem_anexo = FALSE, mencoes = '{}', apagada_em = NOW(), apagada_por = ${u.nome} WHERE id = ${id}`);
      await db.execute(sql`DELETE FROM chat_anexos WHERE mensagem_id = ${id}`);
      const [arq] = await linhas(db, sql`DELETE FROM chat_arquivos WHERE mensagem_id = ${id} RETURNING caminho`);
      if (arq) await rm(arq.caminho, { force: true }).catch(() => {}); // o arquivo some do disco de verdade
      publicar({ tipo: 'atualizada', lojaId: u.lojaId, conversa: m.conversa, dados: { id } });
    }
    return { mensagem: (await buscarUma(db, id, u.id))!.tela };
  });

  // Ícone do canal (só o Presidente; vale para a empresa dele). `padrao: true` volta ao ícone padrão do tipo.
  app.post('/api/chat/canais/icone', pre, async (req, res) => {
    const u = req.usuario!;
    if (u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Só o Presidente troca o ícone do canal.' });
    const c = z.object({ canal: z.string().min(1).max(30), icone: z.enum(ICONES_CANAL).optional() }).safeParse(req.body);
    if (!c.success || !CANAIS.some((k) => k.id === c.data.canal)) return res.code(400).send({ erro: 'Pedido inválido.' });
    if (c.data.icone) {
      await db.execute(sql`INSERT INTO chat_canais_icone (loja_id, canal, icone) VALUES (${u.lojaId}, ${c.data.canal}, ${c.data.icone})
        ON CONFLICT (loja_id, canal) DO UPDATE SET icone = EXCLUDED.icone`);
    } else {
      await db.execute(sql`DELETE FROM chat_canais_icone WHERE loja_id = ${u.lojaId} AND canal = ${c.data.canal}`);
    }
    return { ok: true };
  });

  // Fixar no topo / ocultar a conversa (só para quem pediu).
  app.post('/api/chat/conversas/preferencia', pre, async (req, res) => {
    const u = req.usuario!;
    const c = z.object({ conversa: z.string().min(1).max(60), fixada: z.boolean().optional(), oculta: z.boolean().optional() }).safeParse(req.body);
    if (!c.success || (c.data.fixada === undefined && c.data.oculta === undefined)) return res.code(400).send({ erro: 'Pedido inválido.' });
    const conv = await resolver(db, u, c.data.conversa);
    if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    await db.execute(sql`INSERT INTO chat_preferencias (usuario_id, conversa) VALUES (${u.id}, ${conv}) ON CONFLICT DO NOTHING`);
    if (c.data.fixada !== undefined) {
      await db.execute(sql`UPDATE chat_preferencias SET fixada_em = ${c.data.fixada ? sql`NOW()` : sql`NULL`} WHERE usuario_id = ${u.id} AND conversa = ${conv}`);
    }
    if (c.data.oculta !== undefined) {
      await db.execute(sql`UPDATE chat_preferencias SET oculta_ate_id = ${c.data.oculta
        ? sql`COALESCE((SELECT MAX(id) FROM chat_mensagens WHERE loja_id = ${u.lojaId} AND conversa = ${conv}), 0)`
        : sql`NULL`} WHERE usuario_id = ${u.id} AND conversa = ${conv}`);
    }
    return { ok: true };
  });

  app.post('/api/chat/mensagens/:id/resolver', pre, async (req, res) => {
    const u = req.usuario!;
    const { id } = req.params as { id: string };
    if (!/^\d+$/.test(id)) return res.code(400).send({ erro: 'Pedido inválido.' });
    const resolvida = z.object({ resolvida: z.boolean() }).safeParse(req.body);
    if (!resolvida.success) return res.code(400).send({ erro: 'Pedido inválido.' });
    const [m] = await linhas(db, sql`SELECT conversa, em FROM chat_mensagens WHERE id = ${id} AND loja_id = ${u.lojaId}`);
    if (!m || !acessoGuardada(u, m.conversa) || new Date(m.em) < new Date(await desde(db, u))) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    // Quem só tem a permissão de leitura do #Financeiro não marca como resolvida (só leitura).
    if (!ehDireta(m.conversa) && !podeVerCanal({ perfil: u.perfil }, m.conversa)) return res.code(403).send({ erro: 'Este canal é só para leitura.' });
    await db.execute(resolvida.data.resolvida
      ? sql`UPDATE chat_mensagens SET resolvida_em = NOW(), resolvida_por = ${u.nome} WHERE id = ${id}`
      : sql`UPDATE chat_mensagens SET resolvida_em = NULL, resolvida_por = NULL WHERE id = ${id}`);
    publicar({ tipo: 'atualizada', lojaId: u.lojaId, conversa: m.conversa, dados: { id } });
    return { mensagem: (await buscarUma(db, id, u.id))!.tela };
  });

  // Mensagens novas que o navegador ainda não tem (usado pelo evento ao vivo e pelo plano B de consulta a cada poucos segundos).
  app.get('/api/chat/mensagem/:id', pre, async (req, res) => {
    const u = req.usuario!;
    const { id } = req.params as { id: string };
    if (!/^\d+$/.test(id)) return res.code(400).send({ erro: 'Pedido inválido.' });
    const m = await buscarUma(db, id, u.id);
    if (!m || m.bruta.loja_id !== u.lojaId || !acessoGuardada(u, m.bruta.conversa) || new Date(m.bruta.em) < new Date(await desde(db, u))) return res.code(404).send({ erro: 'Mensagem não encontrada.' });
    return { mensagem: m.tela };
  });

  app.post('/api/chat/leituras', pre, async (req, res) => {
    const u = req.usuario!;
    const c = z.object({ conversa: z.string().min(1).max(60), ateId: z.string().regex(/^\d+$/).optional() }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Pedido inválido.' });
    const conv = await resolver(db, u, c.data.conversa);
    if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    await db.execute(sql`INSERT INTO chat_leituras (usuario_id, conversa, ate_id)
      VALUES (${u.id}, ${conv}, COALESCE(${c.data.ateId ?? null}::bigint, (SELECT MAX(id) FROM chat_mensagens WHERE loja_id = ${u.lojaId} AND conversa = ${conv}), 0))
      ON CONFLICT (usuario_id, conversa) DO UPDATE SET ate_id = GREATEST(chat_leituras.ate_id, EXCLUDED.ate_id)`);
    return { ok: true };
  });

  app.post('/api/chat/digitando', pre, async (req, res) => {
    const u = req.usuario!;
    const c = z.object({ conversa: z.string().min(1).max(60) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Pedido inválido.' });
    const conv = await resolver(db, u, c.data.conversa);
    if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    if (!ehDireta(conv) && !podeVerCanal({ perfil: u.perfil }, conv)) return res.code(403).send({ erro: 'Este canal é só para leitura.' });
    publicar({ tipo: 'digitando', lojaId: u.lojaId, conversa: conv, dados: { usuarioId: u.id, nome: u.nome } });
    return { ok: true };
  });

  // Busca por palavra, conversa e data, só no que a pessoa pode ver.
  app.get('/api/chat/busca', pre, async (req, res) => {
    const u = req.usuario!;
    const q = z.object({
      q: z.string().trim().min(2).max(80), conversa: z.string().max(60).optional(),
      de: z.iso.date().optional(), ate: z.iso.date().optional(),
    }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Digite pelo menos 2 letras para buscar.' });
    let conv: string | null = null;
    if (q.data.conversa) {
      conv = await resolver(db, u, q.data.conversa);
      if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    }
    const canais = canaisDe(u).map((c) => c.id as string);
    const dsd = await desde(db, u);
    const padrao = `%${q.data.q.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO}
      WHERE m.loja_id = ${u.lojaId} AND ${aPartirDe(dsd)} AND m.apagada_em IS NULL AND m.texto ILIKE ${padrao}
        AND ${conv ? sql`m.conversa = ${conv}` : sql`(m.conversa IN (${emLista(canais)})
          OR (m.conversa LIKE 'd:%' AND POSITION(${u.id} IN m.conversa) > 0))`}
        ${q.data.de ? sql`AND m.em >= (${q.data.de}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'` : sql``}
        ${q.data.ate ? sql`AND m.em < ((${q.data.ate}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')` : sql``}
      ORDER BY m.id DESC LIMIT 50`);
    return { mensagens: rows.map((m) => mensagemParaTela(m, u.id)) };
  });

  app.get('/api/chat/anexos/:id', pre, async (req, res) => {
    const u = req.usuario!;
    const { id } = req.params as { id: string };
    if (!/^\d+$/.test(id)) return res.code(404).send({ erro: 'Não encontrado.' });
    const [a] = await linhas(db, sql`SELECT a.dados, a.tipo, m.conversa, m.em FROM chat_anexos a JOIN chat_mensagens m ON m.id = a.mensagem_id
      WHERE a.mensagem_id = ${id} AND m.loja_id = ${u.lojaId}`);
    if (!a || !acessoGuardada(u, a.conversa) || new Date(a.em) < new Date(await desde(db, u))) return res.code(404).send({ erro: 'Não encontrado.' });
    return res.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=86400').header('x-content-type-options', 'nosniff').send(a.dados);
  });

  // Envio de arquivo/áudio: o corpo chega "cru" (sem multipart) e é gravado aos poucos no disco. Depois a tela manda a mensagem com o arquivoId.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));
  const consultaArquivo = z.object({
    conversa: z.string().min(1).max(60), nome: z.string().trim().max(200).default('arquivo'),
    audio: z.enum(['0', '1']).default('0'), duracao: z.coerce.number().int().min(0).max(3_600_000).optional(),
  });
  app.post('/api/chat/arquivos', { ...pre, bodyLimit: 16 * MB }, async (req, res) => {
    const u = req.usuario!;
    const q = consultaArquivo.safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Pedido inválido.' });
    const conv = await resolver(db, u, q.data.conversa);
    if (!conv) return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    if (!ehDireta(conv) && !podePostarNoCanal(u.perfil, conv, pode(u, 'chat.avisos'))) return res.code(403).send({ erro: 'Só o Administrador pode postar neste canal.' });
    const corpo = req.body as NodeJS.ReadableStream | undefined;
    if (!corpo || typeof (corpo as { pipe?: unknown }).pipe !== 'function') return res.code(400).send({ erro: 'Arquivo não recebido.' });
    // Limpa rascunhos esquecidos (arquivo enviado e mensagem nunca enviada) com mais de 1 dia.
    for (const velho of await linhas(db, sql`DELETE FROM chat_arquivos WHERE mensagem_id IS NULL AND criado_em < NOW() - INTERVAL '1 day' RETURNING caminho`)) {
      await rm(velho.caminho, { force: true }).catch(() => {});
    }
    const id = randomUUID();
    const pasta = join(pastaChat(), u.lojaId);
    await mkdir(pasta, { recursive: true });
    const destino = join(pasta, id);
    const ehAudio = q.data.audio === '1';
    let total = 0; let inicio = Buffer.alloc(0); let motivo = null as string | null; let tipo: TipoArquivo | null = null;
    // Em vez de derrubar a conexão ao achar problema, o resto do envio é descartado e a resposta de erro sai normalmente.
    const conta = new Transform({
      transform(parte: Buffer, _enc, cb) {
        if (motivo) return cb();
        total += parte.length;
        if (inicio.length < 16) {
          inicio = Buffer.concat([inicio, parte]).subarray(0, 16);
          if (inicio.length >= 12 && !tipo) {
            tipo = detectarArquivo(inicio, ehAudio);
            if (!tipo) { motivo = ehAudio ? 'Áudio inválido.' : 'Tipo de arquivo não aceito. Envie PDF, JPG ou PNG.'; return cb(); }
          }
        }
        if (tipo && total > tipo.max) { motivo = `Arquivo grande demais (máximo ${Math.round(tipo.max / MB)} MB).`; return cb(); }
        cb(null, parte);
      },
    });
    try {
      await pipeline(corpo, conta, createWriteStream(destino));
    } catch {
      await rm(destino, { force: true });
      return res.code(400).send({ erro: 'Não foi possível receber o arquivo. Tente de novo.' });
    }
    const final = tipo as TipoArquivo | null;
    if (motivo || !final) {
      await rm(destino, { force: true });
      return res.code(motivo?.startsWith('Arquivo grande') ? 413 : 400).send({ erro: motivo ?? 'Tipo de arquivo não aceito. Envie PDF, JPG ou PNG.' });
    }
    const nome = ehAudio ? 'Mensagem de voz' : nomeSeguro(q.data.nome, final.ext);
    await db.execute(sql`INSERT INTO chat_arquivos (id, loja_id, autor_id, conversa, nome, tipo, tamanho, duracao_ms, caminho)
      VALUES (${id}, ${u.lojaId}, ${u.id}, ${conv}, ${nome}, ${final.tipo}, ${total}, ${ehAudio ? (q.data.duracao ?? null) : null}, ${destino})`);
    return res.code(201).send({ arquivo: { id, nome, tipo: final.tipo, categoria: final.categoria, tamanho: total, duracaoMs: ehAudio ? q.data.duracao ?? null : null } });
  });

  // Descartar um rascunho (a pessoa tirou o anexo antes de enviar).
  app.delete('/api/chat/arquivos/:id', pre, async (req, res) => {
    const u = req.usuario!;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return res.code(404).send({ erro: 'Não encontrado.' });
    const [a] = await linhas(db, sql`DELETE FROM chat_arquivos WHERE id = ${id} AND autor_id = ${u.id} AND mensagem_id IS NULL RETURNING caminho`);
    if (a) await rm(a.caminho, { force: true }).catch(() => {});
    return { ok: true };
  });

  // Download/visualização. Confere a conversa e a data de criação do usuário a CADA pedido (nada de link aberto).
  app.get('/api/chat/arquivos/:id', pre, async (req, res) => {
    const u = req.usuario!;
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return res.code(404).send({ erro: 'Não encontrado.' });
    const [a] = await linhas(db, sql`SELECT a.*, m.em AS msg_em, m.apagada_em FROM chat_arquivos a LEFT JOIN chat_mensagens m ON m.id = a.mensagem_id
      WHERE a.id = ${id} AND a.loja_id = ${u.lojaId}`);
    const ok = a && (a.mensagem_id
      ? !a.apagada_em && acessoGuardada(u, a.conversa) && new Date(a.msg_em) >= new Date(await desde(db, u))
      : a.autor_id === u.id);
    if (!ok) return res.code(404).send({ erro: 'Não encontrado.' });
    const tam = Number(a.tamanho);
    let ini = 0; let fim = tam - 1; let status = 200;
    const faixa = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (faixa && (faixa[1] || faixa[2])) {
      if (faixa[1]) { ini = Number(faixa[1]); if (faixa[2]) fim = Math.min(Number(faixa[2]), tam - 1); } else { ini = Math.max(0, tam - Number(faixa[2])); }
      if (ini > fim || ini >= tam) return res.code(416).header('content-range', `bytes */${tam}`).send();
      status = 206;
    }
    const baixar = (req.query as { baixar?: string }).baixar === '1';
    res.code(status)
      .header('content-type', a.tipo).header('content-length', fim - ini + 1).header('accept-ranges', 'bytes')
      .header('cache-control', 'private, max-age=86400').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `${baixar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
    if (status === 206) res.header('content-range', `bytes ${ini}-${fim}/${tam}`);
    return res.send(createReadStream(a.caminho, { start: ini, end: fim }));
  });

  // Foto do funcionário (rosto no chat). O navegador reduz a imagem antes de enviar; aqui só entra JPEG pequeno.
  app.put('/api/chat/foto', { ...pre, bodyLimit: 1_000_000 }, async (req, res) => {
    const c = z.object({ dados: z.string().max(700_000) }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Foto inválida.' });
    const b = Buffer.from(c.data.dados, 'base64');
    if (!ehJpeg(b) || b.length > MAX_FOTO) return res.code(400).send({ erro: 'Foto inválida ou grande demais.' });
    await db.execute(sql`INSERT INTO usuario_fotos (usuario_id, tipo, dados) VALUES (${req.usuario!.id}, 'image/jpeg', ${b})
      ON CONFLICT (usuario_id) DO UPDATE SET tipo = EXCLUDED.tipo, dados = EXCLUDED.dados, em = NOW()`);
    return { ok: true };
  });
  app.delete('/api/chat/foto', pre, async (req) => {
    await db.execute(sql`DELETE FROM usuario_fotos WHERE usuario_id = ${req.usuario!.id}`);
    return { ok: true };
  });
  app.get('/api/chat/fotos/:usuarioId', pre, async (req, res) => {
    const { usuarioId } = req.params as { usuarioId: string };
    if (!uuid.safeParse(usuarioId).success) return res.code(404).send({ erro: 'Não encontrado.' });
    const [f] = await linhas(db, sql`SELECT f.dados FROM usuario_fotos f JOIN usuarios u ON u.id = f.usuario_id
      WHERE f.usuario_id = ${usuarioId} AND (u.loja_id = ${req.usuario!.lojaId} OR u.id = ${req.usuario!.id})`);
    if (!f) return res.code(404).send({ erro: 'Sem foto.' });
    return res.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=86400').header('x-content-type-options', 'nosniff').send(f.dados);
  });

  // Tempo real (SSE): uma "linha aberta" por tela. A mensagem chega na hora, sem atualizar a página.
  app.get('/api/chat/eventos', pre, async (req, res) => {
    const u = req.usuario!;
    res.hijack();
    const raw = res.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform', // no-transform: o Next não pode comprimir (senão segura o fluxo)
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    raw.write('retry: 3000\n: ok\n\n');
    const fim = assinar({
      usuarioId: u.id, lojaId: u.lojaId, perfil: u.perfil, lerAvisosFinanceiros: u.lerAvisosFinanceiros, modoAuditoria: u.modoAuditoria,
      enviar: (e) => { raw.write(`event: ${e.tipo}\ndata: ${JSON.stringify({ conversa: e.conversa, ...e.dados })}\n\n`); },
    });
    const batida = setInterval(() => { raw.write(': batida\n\n'); }, 20_000);
    req.raw.on('close', () => { clearInterval(batida); fim(); });
  });
}
