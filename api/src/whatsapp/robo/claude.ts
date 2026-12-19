/**
 * Cliente mínimo da API do Claude (Messages). Sem SDK: um fetch com a chave só do cabeçalho.
 * `usarFetchClaude` existe para os testes trocarem a rede por um simulador (nenhuma chamada real nos testes).
 */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export const usarFetchClaude = (f: typeof fetch | null) => { fetchImpl = f ?? ((...a) => fetch(...a)); };

export class ErroClaude extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

export type BlocoEntrada =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
export type MensagemClaude = { role: 'user' | 'assistant'; content: string | BlocoEntrada[] };
export type FerramentaClaude = { name: string; description: string; input_schema: Record<string, unknown> };

export interface RespostaClaude {
  content: ({ type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> })[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
}

const URL_API = 'https://api.anthropic.com/v1/messages';

export async function chamarClaude(
  chave: string,
  p: { modelo: string; sistema: string; tabela?: string; contexto?: string; ferramentas: FerramentaClaude[]; mensagens: MensagemClaude[]; maxTokens?: number; semCache?: boolean },
  dormir: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<RespostaClaude> {
  const corpo = JSON.stringify({
    model: p.modelo, max_tokens: p.maxTokens ?? 700,
    // O prompt (manual) e a tabela de códigos do robô (quando houver) vão com cache: nas conversas seguintes são lidos a preço de cache.
    system: [
      p.semCache ? { type: 'text', text: p.sistema } : { type: 'text', text: p.sistema, cache_control: { type: 'ephemeral' } },
      ...(p.tabela ? [p.semCache ? { type: 'text', text: p.tabela } : { type: 'text', text: p.tabela, cache_control: { type: 'ephemeral' } }] : []),
      ...(p.contexto ? [{ type: 'text', text: p.contexto }] : []),
    ],
    ...(p.ferramentas.length ? { tools: p.ferramentas } : {}), messages: p.mensagens,
  });
  for (let tentativa = 0; ; tentativa++) {
    let r: Response;
    try {
      r = await fetchImpl(URL_API, {
        method: 'POST', body: corpo, signal: AbortSignal.timeout(60_000),
        headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      });
    } catch { throw new ErroClaude('Sem resposta da API do Claude (rede ou tempo esgotado).'); }
    const json = (await r.json().catch(() => null)) as (RespostaClaude & { error?: { message?: string; type?: string } }) | null;
    if (r.ok && json?.content) return json;
    // Sobrecarga ou limite: uma nova tentativa; depois disso o robô tenta de novo no próximo ciclo.
    if ((r.status === 429 || r.status === 529 || r.status === 503) && tentativa === 0) { await dormir(2500); continue; }
    // Nunca devolve o corpo cru nem a chave: só o tipo do erro.
    throw new ErroClaude(`A API do Claude recusou a chamada (HTTP ${r.status}${json?.error?.type ? `, ${String(json.error.type).slice(0, 60)}` : ''}).`, r.status);
  }
}
