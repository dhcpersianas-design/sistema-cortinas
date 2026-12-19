import { sql } from 'drizzle-orm';
import type { Banco } from '../../db/conexao.js';
import { hojeLoja } from '../../pedidos/dias-uteis.js';
import { publicarAvisoSistema } from '../../chat/avisos-sistema.js';
import { nomeDaChave, slugDaChave, type ChaveLink } from './chaves.js';
import { hostsPermitidos, perfilInstagram, validarUrlLink } from './validar.js';

/**
 * Conferência dos links (Gabriel, 19/12/2026): leve, do servidor, uma vez por dia e no botão "testar agora". Nunca durante a conversa.
 * Confere que a página responde, que não cai na inicial, que a prévia (título, descrição e imagem) está no HTML do servidor,
 * que o parâmetro de rastreio não muda a prévia e que a imagem abre, é leve e tem tamanho de cartão.
 * `usarFetchConferencia` existe só para os testes trocarem a rede por um simulador (nenhuma chamada real ao site nos testes).
 */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export const usarFetchConferencia = (f: typeof fetch | null) => { fetchImpl = f ?? ((...a) => fetch(...a)); };

export const TIMEOUT_MS = 10_000;
export const MAX_HTML = 1024 * 1024;
export const MAX_ATE_HEAD = 300 * 1024;
export const MAX_IMAGEM_BYTES = 600 * 1024;
export const MIN_LARGURA = 300;
export const MAX_PROPORCAO = 4;
const MAX_REDIRECTS = 3;
const MAX_LEITURA_IMAGEM = 4 * 1024 * 1024;

export interface ResultadoConferencia { ok: boolean; previaOk: boolean; erro?: string; imagem?: string; titulo?: string }
export interface OpcoesConferencia { chave: ChaveLink; fetch?: typeof fetch }

class ErroConferencia extends Error {
  constructor(message: string, public pagina = false) { super(message); }
}

// ───────────────────────── rede ─────────────────────────

async function lerCorpo(r: Response, max: number): Promise<{ bytes: Buffer; truncado: boolean }> {
  if (!r.body) {
    const b = Buffer.from(await r.arrayBuffer());
    return { bytes: b.subarray(0, max), truncado: b.length > max };
  }
  const leitor = r.body.getReader();
  const partes: Buffer[] = [];
  let total = 0;
  let truncado = false;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    const b = Buffer.from(value);
    if (total + b.length > max) { partes.push(b.subarray(0, max - total)); total = max; truncado = true; await leitor.cancel().catch(() => {}); break; }
    partes.push(b);
    total += b.length;
  }
  return { bytes: Buffer.concat(partes), truncado };
}

/** GET com redirecionamento manual (até 3), só https e só para hosts permitidos. Devolve a resposta final e a URL final. */
async function buscar(f: typeof fetch, url: string, hosts: readonly string[], aceita: string): Promise<{ resp: Response; urlFinal: URL }> {
  let atual = new URL(url);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (atual.protocol !== 'https:') throw new ErroConferencia('O endereço precisa ser https.');
    if (!hosts.includes(atual.hostname.toLowerCase())) throw new ErroConferencia(`Endereço fora dos domínios permitidos (${atual.hostname}).`);
    let r: Response;
    try {
      r = await f(atual.toString(), { method: 'GET', redirect: 'manual', headers: { accept: aceita, 'user-agent': 'SistemaDHC-ConferenciaDeLinks/1.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch { throw new ErroConferencia('A página não respondeu (rede ou tempo esgotado).'); }
    if (r.status >= 300 && r.status < 400) {
      const destino = r.headers.get('location');
      await r.body?.cancel().catch(() => {});
      if (!destino) throw new ErroConferencia(`A página redireciona sem destino (HTTP ${r.status}).`);
      try { atual = new URL(destino, atual); } catch { throw new ErroConferencia('A página redireciona para um endereço inválido.'); }
      continue;
    }
    return { resp: r, urlFinal: atual };
  }
  throw new ErroConferencia('A página redireciona vezes demais.');
}

// ───────────────────────── prévia (HTML) ─────────────────────────

const ENTIDADES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const decodificar = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
  .replace(/&([a-z]+);/gi, (m, n: string) => ENTIDADES[n.toLowerCase()] ?? m);

/** og:* do HTML que o servidor entrega (não executa script). */
export function extrairPrevia(head: string): { titulo: string; descricao: string; imagem: string; urlOg: string } {
  const og: Record<string, string> = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = (nome: string) => {
      const r = new RegExp(`\\b${nome}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
      return r ? decodificar((r[1] ?? r[2] ?? r[3] ?? '').trim()) : '';
    };
    const chave = (attr('property') || attr('name')).toLowerCase();
    if (chave.startsWith('og:') && !(chave in og)) og[chave] = attr('content');
  }
  return { titulo: og['og:title'] ?? '', descricao: og['og:description'] ?? '', imagem: og['og:image'] ?? '', urlOg: og['og:url'] ?? '' };
}

async function lerPagina(f: typeof fetch, url: string, hosts: readonly string[], paginaInicial: boolean): Promise<{ titulo: string; descricao: string; imagem: string; urlFinal: URL }> {
  const { resp, urlFinal } = await buscar(f, url, hosts, 'text/html,application/xhtml+xml');
  if (!paginaInicial && (urlFinal.pathname === '/' || urlFinal.pathname === '') && new URL(url).pathname.replace(/\/+$/, '') !== '') {
    await resp.body?.cancel().catch(() => {});
    throw new ErroConferencia('Redireciona para a página inicial.');
  }
  if (resp.status !== 200) { await resp.body?.cancel().catch(() => {}); throw new ErroConferencia(`A página respondeu com erro (HTTP ${resp.status}).`); }
  if (!/text\/html|application\/xhtml\+xml/i.test(resp.headers.get('content-type') ?? '')) { await resp.body?.cancel().catch(() => {}); throw new ErroConferencia('O endereço não é uma página HTML.'); }
  const { bytes } = await lerCorpo(resp, MAX_HTML);
  const html = bytes.toString('utf8');
  const fimHead = html.search(/<\/head\s*>/i);
  if (fimHead < 0 || Buffer.byteLength(html.slice(0, fimHead), 'utf8') > MAX_ATE_HEAD) {
    throw new ErroConferencia('O </head> da página passa dos primeiros 300 KB: a prévia não é lida pelo WhatsApp.', true);
  }
  const p = extrairPrevia(html.slice(0, fimHead));
  let imagem = '';
  if (p.imagem) { try { imagem = new URL(p.imagem, urlFinal).toString(); } catch { imagem = ''; } }
  return { titulo: p.titulo, descricao: p.descricao, imagem, urlFinal };
}

// ───────────────────────── imagem ─────────────────────────

/** Largura e altura lidas do cabeçalho (JPEG, PNG ou WebP). null se não deu para ler. */
export function dimensoesDaImagem(b: Buffer): { largura: number; altura: number } | null {
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { largura: b.readUInt32BE(16), altura: b.readUInt32BE(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marcador = b[i + 1]!;
      if (marcador === 0xff) { i++; continue; }
      if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) { i += 2; continue; }
      const tam = b.readUInt16BE(i + 2);
      if (marcador >= 0xc0 && marcador <= 0xcf && marcador !== 0xc4 && marcador !== 0xc8 && marcador !== 0xcc) return { altura: b.readUInt16BE(i + 5), largura: b.readUInt16BE(i + 7) };
      i += 2 + tam;
    }
    return null;
  }
  if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const tipo = b.toString('ascii', 12, 16);
    if (tipo === 'VP8X') return { largura: 1 + b.readUIntLE(24, 3), altura: 1 + b.readUIntLE(27, 3) };
    if (tipo === 'VP8L') { const v = b.readUInt32LE(21); return { largura: (v & 0x3fff) + 1, altura: ((v >> 14) & 0x3fff) + 1 }; }
    if (tipo === 'VP8 ') return { largura: b.readUInt16LE(26) & 0x3fff, altura: b.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

async function conferirImagem(f: typeof fetch, url: string, hosts: readonly string[]): Promise<void> {
  let u: URL;
  try { u = new URL(url); } catch { throw new ErroConferencia('Imagem da prévia com endereço inválido.', true); }
  if (u.protocol !== 'https:') throw new ErroConferencia('Imagem da prévia precisa ser https.', true);
  if (!hosts.includes(u.hostname.toLowerCase())) throw new ErroConferencia(`Imagem da prévia fora dos domínios permitidos (${u.hostname}).`, true);
  let resp: Response;
  try { ({ resp } = await buscar(f, url, hosts, 'image/jpeg,image/png,image/webp')); } catch (e) {
    throw new ErroConferencia(e instanceof ErroConferencia && /domínios permitidos/.test(e.message) ? e.message : 'Imagem da prévia não abre', true);
  }
  if (resp.status !== 200) { await resp.body?.cancel().catch(() => {}); throw new ErroConferencia('Imagem da prévia não abre', true); }
  const tipo = (resp.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(tipo)) { await resp.body?.cancel().catch(() => {}); throw new ErroConferencia('Imagem da prévia precisa ser JPEG, PNG ou WebP.', true); }
  const anunciado = Number(resp.headers.get('content-length') ?? 0);
  const { bytes, truncado } = await lerCorpo(resp, MAX_LEITURA_IMAGEM);
  const tamanho = Math.max(bytes.length, anunciado);
  if (tamanho >= MAX_IMAGEM_BYTES) {
    throw new ErroConferencia(truncado && !anunciado ? `Imagem da prévia com mais de ${Math.floor(MAX_LEITURA_IMAGEM / 1024)} KB (máximo 600 KB)` : `Imagem da prévia com ${Math.round(tamanho / 1024)} KB (máximo 600 KB)`, true);
  }
  const dim = dimensoesDaImagem(bytes);
  if (!dim || !dim.largura || !dim.altura) throw new ErroConferencia('Não consegui ler o tamanho da imagem da prévia.', true);
  if (dim.largura < MIN_LARGURA) throw new ErroConferencia(`Imagem da prévia com ${dim.largura} px de largura (mínimo ${MIN_LARGURA} px)`, true);
  if (dim.largura / dim.altura > MAX_PROPORCAO) throw new ErroConferencia(`Imagem da prévia muito larga (${dim.largura} x ${dim.altura} px; proporção máxima ${MAX_PROPORCAO}:1)`, true);
}

// ───────────────────────── conferência ─────────────────────────

/**
 * Confere uma URL do site. Nunca lança: devolve { ok, previaOk, erro?, imagem?, titulo? }.
 *  - ok = a página responde bem (HTTP 200, HTML, host permitido, não cai na inicial, o rastreio não muda a prévia);
 *  - previaOk = título, descrição e imagem presentes no HTML e a imagem abre, é leve e tem tamanho de cartão.
 */
export async function conferirUrl(url: string, hostsPermitidosLista: readonly string[], opcoes: OpcoesConferencia): Promise<ResultadoConferencia> {
  const f = opcoes.fetch ?? fetchImpl;
  const hosts = hostsPermitidosLista.map((h) => h.toLowerCase());
  try {
    let base: URL;
    try { base = new URL(url); } catch { return { ok: false, previaOk: false, erro: 'Endereço inválido.' }; }
    if (base.protocol !== 'https:') return { ok: false, previaOk: false, erro: 'O endereço precisa ser https.' };
    if (!hosts.includes(base.hostname.toLowerCase())) return { ok: false, previaOk: false, erro: `Endereço fora dos domínios permitidos (${base.hostname}).` };
    const inicial = base.pathname.replace(/\/+$/, '') === '' && !base.hash;
    const semParametro = new URL(base); semParametro.search = ''; semParametro.hash = '';
    const comParametro = new URL(semParametro); comParametro.searchParams.set('wa', slugDaChave(opcoes.chave));

    // A âncora não vai ao servidor; a conferência vale para a página.
    const a = await lerPagina(f, semParametro.toString(), hosts, inicial);
    const b = await lerPagina(f, comParametro.toString(), hosts, inicial);
    if (a.imagem !== b.imagem || a.titulo !== b.titulo) return { ok: true, previaOk: false, erro: 'O parâmetro de rastreio muda a prévia.', titulo: a.titulo || undefined };

    const faltando = [!a.titulo && 'título (og:title)', !a.descricao && 'descrição (og:description)', !a.imagem && 'imagem (og:image)'].filter(Boolean);
    if (faltando.length) return { ok: true, previaOk: false, erro: `Prévia incompleta: falta ${faltando.join(', ')} no HTML da página.`, titulo: a.titulo || undefined };

    try { await conferirImagem(f, a.imagem, hosts); } catch (e) {
      if (e instanceof ErroConferencia) return { ok: true, previaOk: false, erro: e.message, titulo: a.titulo };
      throw e;
    }
    return { ok: true, previaOk: true, imagem: a.imagem, titulo: a.titulo };
  } catch (e) {
    if (e instanceof ErroConferencia) return { ok: false, previaOk: false, erro: e.message };
    return { ok: false, previaOk: false, erro: 'Falha inesperada na conferência.' };
  }
}

/** Instagram não busca HTML (bloqueia leitura automática): só confere que o endereço continua sendo o perfil da empresa. */
export function conferirInstagram(url: string | null, instagramEmpresa: string | null): ResultadoConferencia {
  const perfil = perfilInstagram(instagramEmpresa);
  if (!url) return { ok: false, previaOk: false, erro: 'Instagram sem endereço cadastrado.' };
  if (!perfil) return { ok: false, previaOk: false, erro: 'Cadastre o Instagram em Empresas primeiro.' };
  const v = validarUrlLink(url, 'INSTAGRAM', { dominioOficial: null, dominioTeste: null, instagramEmpresa });
  if (!v.ok || v.url !== url) return { ok: false, previaOk: false, erro: `O endereço não é mais o perfil da empresa (https://www.instagram.com/${perfil}/).` };
  return { ok: true, previaOk: true };
}

// ───────────────────────── registro ─────────────────────────

export type AmbienteLink = 'OFICIAL' | 'TESTE';
const prefixo = (a: AmbienteLink) => (a === 'OFICIAL' ? 'of' : 'te');
const rotuloAmbiente = (a: AmbienteLink) => (a === 'OFICIAL' ? 'oficial' : 'teste');

/**
 * Grava o resultado da conferência do ambiente. Sucesso: zera as falhas e volta à circulação. Falha: soma 1; a primeira só registra
 * (falha de rede passageira não derruba o link); com 2 seguidas sai de circulação e avisa UMA vez no chat do sistema (só se o link estava ativo).
 */
export async function registrarConferencia(db: Banco, link: { lojaId: string; chave: ChaveLink }, ambiente: AmbienteLink, r: ResultadoConferencia): Promise<{ foraDeCirculacao: boolean; avisou: boolean }> {
  const col = (nome: string) => sql.raw(`${prefixo(ambiente)}_${nome}`);
  const ativo = sql.raw(ambiente === 'OFICIAL' ? 'ativo_oficial' : 'ativo_teste');
  if (r.ok && r.previaOk) {
    await db.execute(sql`UPDATE wa_links_site SET ${col('conferido_em')} = NOW(), ${col('ok')} = TRUE, ${col('previa_ok')} = TRUE, ${col('erro')} = NULL,
        ${col('imagem')} = ${r.imagem ?? null}, ${col('titulo')} = ${r.titulo ?? null}, ${col('falhas')} = 0, ${col('fora_circulacao')} = FALSE
      WHERE loja_id = ${link.lojaId} AND chave = ${link.chave}`);
    return { foraDeCirculacao: false, avisou: false };
  }
  const { rows } = await db.execute(sql`UPDATE wa_links_site SET ${col('conferido_em')} = NOW(), ${col('ok')} = ${r.ok}, ${col('erro')} = ${(r.erro ?? 'Falha na conferência.').slice(0, 300)},
      ${col('falhas')} = ${col('falhas')} + 1
    WHERE loja_id = ${link.lojaId} AND chave = ${link.chave} RETURNING ${col('falhas')} AS falhas, ${ativo} AS ativo`);
  const l = rows[0] as { falhas: number; ativo: boolean } | undefined;
  if (!l || l.falhas < 2) return { foraDeCirculacao: false, avisou: false };
  // Segunda falha seguida: sai de circulação (o UPDATE condicional garante UM aviso mesmo com conferências ao mesmo tempo).
  const caiu = (await db.execute(sql`UPDATE wa_links_site SET ${col('fora_circulacao')} = TRUE, ${col('previa_ok')} = FALSE
    WHERE loja_id = ${link.lojaId} AND chave = ${link.chave} AND ${col('fora_circulacao')} = FALSE RETURNING id`)).rows.length > 0;
  let avisou = false;
  if (caiu && l.ativo) {
    try {
      await publicarAvisoSistema(db, { lojaId: link.lojaId, setor: 'ATENDIMENTO_IA', texto: `Link do site fora de circulação: ${nomeDaChave(link.chave)} (${rotuloAmbiente(ambiente)}). Motivo: ${(r.erro ?? 'falha na conferência').replace(/[.\s]+$/, '')}.` });
      avisou = true;
    } catch { /* o aviso nunca derruba a conferência */ }
  }
  return { foraDeCirculacao: true, avisou };
}

// ───────────────────────── rotina diária ─────────────────────────

/** Hora cheia (0 a 23) em Curitiba. */
const horaCuritiba = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(d)) % 24;

interface LinhaConferencia {
  lojaId: string; chave: ChaveLink; urlOficial: string | null; urlTeste: string | null; ativoOficial: boolean; ativoTeste: boolean;
  ofEm: Date | null; teEm: Date | null; dominioOficial: string | null; dominioTeste: string | null; instagram: string | null;
}

/** Confere uma URL de um ambiente (site ou Instagram) e registra. Usada pela rotina diária e pelo botão "testar agora". */
export async function conferirEregistrar(db: Banco, l: Pick<LinhaConferencia, 'lojaId' | 'chave' | 'dominioOficial' | 'dominioTeste' | 'instagram'>, ambiente: AmbienteLink, url: string | null, f?: typeof fetch): Promise<ResultadoConferencia> {
  let r: ResultadoConferencia;
  if (l.chave === 'INSTAGRAM') r = conferirInstagram(url, l.instagram);
  else if (!url) r = { ok: false, previaOk: false, erro: 'Sem endereço cadastrado.' };
  else r = await conferirUrl(url, hostsPermitidos(ambiente, { dominioOficial: l.dominioOficial, dominioTeste: l.dominioTeste }), { chave: l.chave, ...(f ? { fetch: f } : {}) });
  await registrarConferencia(db, l, ambiente, r);
  return r;
}

/**
 * Confere todos os links ativos (oficial e/ou teste) das empresas com o recurso LIGADO (estado diferente de DESLIGADO).
 * `minHoras`: pula o que foi conferido há menos que isso (uma subida do servidor não confere de novo no mesmo dia).
 */
export async function conferirTodosLinks(db: Banco, opc: { minHoras?: number; fetch?: typeof fetch } = {}): Promise<{ conferidos: number; falhas: number }> {
  const min = opc.minHoras ?? 0;
  const { rows } = await db.execute(sql`
    SELECT s.loja_id AS "lojaId", s.chave, s.url_oficial AS "urlOficial", s.url_teste AS "urlTeste", s.ativo_oficial AS "ativoOficial", s.ativo_teste AS "ativoTeste",
           s.of_conferido_em AS "ofEm", s.te_conferido_em AS "teEm", c.links_dominio_oficial AS "dominioOficial", c.links_dominio_teste AS "dominioTeste", l.instagram
      FROM wa_links_site s
      JOIN wa_config c ON c.loja_id = s.loja_id AND c.links_estado <> 'DESLIGADO'
      JOIN lojas l ON l.id = s.loja_id
     WHERE s.ativo_oficial OR s.ativo_teste
     ORDER BY s.loja_id, s.chave`);
  const recente = (d: Date | null) => !!d && min > 0 && Date.now() - new Date(d).getTime() < min * 3_600_000;
  let conferidos = 0, falhas = 0;
  for (const l of rows as unknown as LinhaConferencia[]) {
    const tarefas: [AmbienteLink, string | null][] = [];
    if (l.ativoOficial && !recente(l.ofEm)) tarefas.push(['OFICIAL', l.urlOficial]);
    if (l.ativoTeste && l.chave !== 'INSTAGRAM' && !recente(l.teEm)) tarefas.push(['TESTE', l.urlTeste]);
    for (const [amb, url] of tarefas) {
      const r = await conferirEregistrar(db, l, amb, url, opc.fetch);
      conferidos++;
      if (!(r.ok && r.previaOk)) falhas++;
    }
  }
  return { conferidos, falhas };
}

/** Roda uma vez por dia, a partir das 6h em Curitiba (checa a cada 30 min; a subida do servidor não repete a conferência de quem já foi conferido há menos de 18 h). */
export function agendarConferenciaLinks(opts: { db: Banco; log: { info: (m: string) => void; error: (m: unknown) => void } }): void {
  let ultimoDia = '';
  const rodar = () => {
    const hoje = hojeLoja();
    if (hoje === ultimoDia || horaCuritiba(new Date()) < 6) return;
    ultimoDia = hoje;
    conferirTodosLinks(opts.db, { minHoras: 18 })
      .then((r) => { if (r.conferidos) opts.log.info(`Conferência dos links do site: ${r.conferidos} conferido(s), ${r.falhas} com problema.`); })
      .catch((e) => opts.log.error(e));
  };
  setTimeout(rodar, 60_000).unref();
  setInterval(rodar, 30 * 60_000).unref();
}
