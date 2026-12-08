/**
 * Link de checkout da InfinitePay com o valor do orçamento (POST /links, sem chave de API: só a InfiniteTag).
 * Documentação: https://www.infinitepay.io/checkout-documentacao
 * Se falhar, devolve null e o PDF sai sem o bloco do cartão (nunca trava o orçamento).
 */
export type CriarLink = { tag: string; valorCentavos: number; descricao: string; nsu: string };
type Fetch = typeof fetch;

/** A documentação não nomeia o campo da URL: procura os nomes prováveis e, por fim, qualquer texto https. */
export function urlDaResposta(j: unknown): string | null {
  if (!j || typeof j !== 'object') return null;
  const o = j as Record<string, unknown>;
  for (const k of ['url', 'link', 'checkout_url', 'checkout_link', 'payment_url', 'link_url']) {
    const v = o[k];
    if (typeof v === 'string' && /^https:\/\//.test(v)) return v;
  }
  for (const v of Object.values(o)) {
    if (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v)) return v;
    if (v && typeof v === 'object' && !Array.isArray(v)) { const r = urlDaResposta(v); if (r) return r; }
  }
  return null;
}

export async function criarLinkInfinitePay(e: CriarLink, f: Fetch = fetch): Promise<string | null> {
  const tag = e.tag.replace(/^\$/, '').trim();
  if (!tag || e.valorCentavos < 100) return null;
  try {
    const r = await f('https://api.checkout.infinitepay.io/links', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handle: tag, order_nsu: e.nsu, items: [{ description: e.descricao.slice(0, 120), price: e.valorCentavos, quantity: 1 }] }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    return urlDaResposta(await r.json());
  } catch {
    return null;
  }
}
