import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ConfigWhatsapp } from '../config.js';

/**
 * Fala com a Meta (WhatsApp Cloud API). Sem segredo no código: tudo vem da ConfigWhatsapp (variáveis de ambiente).
 * `usarFetch` existe só para os testes trocarem a rede por um simulador.
 */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export const usarFetch = (f: typeof fetch | null) => { fetchImpl = f ?? ((...a) => fetch(...a)); };

export class ErroMeta extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

const comparar = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Confere o X-Hub-Signature-256 ("sha256=<hex>") do corpo CRU com o App Secret. Sem cabeçalho ou com valor errado = recusa. */
export function assinaturaValida(corpoCru: Buffer, cabecalho: string | undefined, appSecret: string): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(cabecalho ?? '');
  if (!m) return false;
  const esperado = createHmac('sha256', appSecret).update(corpoCru).digest('hex');
  return comparar(esperado, m[1]!.toLowerCase());
}

export const verifyTokenValido = (recebido: string | undefined, esperado: string) => comparar(recebido ?? '', esperado);

const base = (c: ConfigWhatsapp) => `https://graph.facebook.com/${c.versaoApi}`;

/** Mensagem de erro segura (nunca devolve o token nem o corpo cru da Meta). */
function erroDaMeta(status: number, corpo: unknown): ErroMeta {
  const e = (corpo as { error?: { message?: string; code?: number } } | null)?.error;
  const detalhe = e?.message ? `${String(e.message).slice(0, 200)}${e.code ? ` (código ${e.code})` : ''}` : `HTTP ${status}`;
  return new ErroMeta(`A Meta recusou o envio: ${detalhe}`);
}

/** Envia texto livre (só vale dentro da janela de 24h; quem chama confere). Devolve o wamid. */
export async function enviarTextoMeta(c: ConfigWhatsapp, para: string, texto: string): Promise<string> {
  if (!c.token || !c.phoneNumberId) throw new ErroMeta('WhatsApp não configurado no servidor.', 503);
  let r: Response;
  try {
    r = await fetchImpl(`${base(c)}/${c.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'text', text: { preview_url: false, body: texto } }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new ErroMeta('Sem resposta da Meta (rede ou tempo esgotado).'); }
  const corpo = await r.json().catch(() => null);
  if (!r.ok) throw erroDaMeta(r.status, corpo);
  const wamid = (corpo as { messages?: { id?: string }[] } | null)?.messages?.[0]?.id;
  if (!wamid) throw new ErroMeta('A Meta não devolveu o id da mensagem.');
  return wamid;
}

export interface CartaoLink { imagem: string; corpo: string; rodape: string; botao: string; url: string }

/**
 * Envia um CARTÃO de link (mensagem interativa cta_url, Gabriel, 19/12/2026): imagem da prévia no cabeçalho, frase no corpo, domínio no rodapé e
 * botão com o link. É assim que a prévia sai SEMPRE carregada (a prévia automática de texto da Meta não é garantida). Só vale dentro da janela de 24h.
 * Limites da Meta: corpo 1024, rodapé 60, botão 20 (quem chama confere). Devolve o wamid.
 */
export async function enviarCartaoLinkMeta(c: ConfigWhatsapp, para: string, cartao: CartaoLink): Promise<string> {
  if (!c.token || !c.phoneNumberId) throw new ErroMeta('WhatsApp não configurado no servidor.', 503);
  let r: Response;
  try {
    r = await fetchImpl(`${base(c)}/${c.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'interactive',
        interactive: {
          type: 'cta_url',
          header: { type: 'image', image: { link: cartao.imagem } },
          body: { text: cartao.corpo },
          footer: { text: cartao.rodape },
          action: { name: 'cta_url', parameters: { display_text: cartao.botao, url: cartao.url } },
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new ErroMeta('Sem resposta da Meta (rede ou tempo esgotado).'); }
  const corpo = await r.json().catch(() => null);
  if (!r.ok) throw erroDaMeta(r.status, corpo);
  const wamid = (corpo as { messages?: { id?: string }[] } | null)?.messages?.[0]?.id;
  if (!wamid) throw new ErroMeta('A Meta não devolveu o id da mensagem.');
  return wamid;
}

/**
 * Envia um DOCUMENTO (PDF da proposta, robô monta orçamento sozinho, 19/12/2026): sobe o arquivo na Meta
 * (endpoint de mídia) e manda como mensagem de documento com o nome do arquivo. Só vale dentro da janela
 * de 24h (quem chama confere antes). Devolve o wamid.
 */
export async function enviarDocumentoMeta(c: ConfigWhatsapp, para: string, pdf: Buffer, nomeArquivo: string, legenda?: string): Promise<string> {
  if (!c.token || !c.phoneNumberId) throw new ErroMeta('WhatsApp não configurado no servidor.', 503);
  const forma = new FormData();
  forma.append('messaging_product', 'whatsapp');
  forma.append('type', 'application/pdf');
  forma.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), nomeArquivo);
  let up: Response;
  try {
    up = await fetchImpl(`${base(c)}/${c.phoneNumberId}/media`, {
      method: 'POST', headers: { authorization: `Bearer ${c.token}` }, body: forma, signal: AbortSignal.timeout(30000),
    });
  } catch { throw new ErroMeta('Sem resposta da Meta ao subir o PDF (rede ou tempo esgotado).'); }
  const corpoUp = await up.json().catch(() => null);
  if (!up.ok) throw erroDaMeta(up.status, corpoUp);
  const mediaId = (corpoUp as { id?: string } | null)?.id;
  if (!mediaId) throw new ErroMeta('A Meta não devolveu o id da mídia.');
  let r: Response;
  try {
    r = await fetchImpl(`${base(c)}/${c.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'document',
        document: { id: mediaId, filename: nomeArquivo, ...(legenda ? { caption: legenda } : {}) },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new ErroMeta('Sem resposta da Meta ao enviar o documento (rede ou tempo esgotado).'); }
  const corpo = await r.json().catch(() => null);
  if (!r.ok) throw erroDaMeta(r.status, corpo);
  const wamid = (corpo as { messages?: { id?: string }[] } | null)?.messages?.[0]?.id;
  if (!wamid) throw new ErroMeta('A Meta não devolveu o id da mensagem.');
  return wamid;
}

/** Marca a mensagem do cliente como lida e mostra "digitando..." (melhor esforço: falha aqui nunca derruba o atendimento). */
export async function mostrarDigitandoMeta(c: ConfigWhatsapp, wamidEntrada: string): Promise<void> {
  if (!c.token || !c.phoneNumberId || !wamidEntrada) return;
  try {
    await fetchImpl(`${base(c)}/${c.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: wamidEntrada, typing_indicator: { type: 'text' } }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* só estética */ }
}

const MAX_MIDIA = 8 * 1024 * 1024;
/** Baixa a mídia recebida (2 passos: id -> url -> bytes, ambos com o token). null se passar de 8 MB. */
export async function baixarMidiaMeta(c: ConfigWhatsapp, midiaId: string): Promise<{ dados: Buffer; tipo: string } | null> {
  if (!c.token) throw new ErroMeta('WhatsApp não configurado no servidor.', 503);
  const h = { authorization: `Bearer ${c.token}` };
  const r1 = await fetchImpl(`${base(c)}/${encodeURIComponent(midiaId)}`, { headers: h, signal: AbortSignal.timeout(15000) });
  const meta = (await r1.json().catch(() => null)) as { url?: string; mime_type?: string; file_size?: number } | null;
  if (!r1.ok || !meta?.url) throw erroDaMeta(r1.status, meta);
  if ((meta.file_size ?? 0) > MAX_MIDIA) return null;
  const alvo = new URL(meta.url);
  if (alvo.protocol !== 'https:') throw new ErroMeta('Endereço de mídia inválido.');
  const r2 = await fetchImpl(alvo, { headers: h, signal: AbortSignal.timeout(30000) });
  if (!r2.ok) throw new ErroMeta(`Falha ao baixar a mídia (HTTP ${r2.status}).`);
  const dados = Buffer.from(await r2.arrayBuffer());
  if (dados.length > MAX_MIDIA) return null;
  return { dados, tipo: (meta.mime_type ?? r2.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim() };
}
