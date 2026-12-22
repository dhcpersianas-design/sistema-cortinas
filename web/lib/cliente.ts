/** Chamada à API a partir do navegador (passa pelo rewrite /api do Next). */
type Resposta = { ok: boolean; status: number; dados: unknown };
/** GETs idênticos feitos ao mesmo tempo (menu, aviso do chat, tela) dividem uma única ida ao servidor. */
const emAndamento = new Map<string, Promise<Resposta>>();

async function buscar(caminho: string, opcoes: { method?: string; corpo?: unknown }): Promise<Resposta> {
  const r = await fetch(caminho, {
    method: opcoes.method ?? 'GET',
    headers: opcoes.corpo !== undefined ? { 'content-type': 'application/json' } : {},
    body: opcoes.corpo !== undefined ? JSON.stringify(opcoes.corpo) : undefined,
    credentials: 'same-origin',
  });
  return { ok: r.ok, status: r.status, dados: await r.json().catch(() => ({})) };
}

export async function api<T = unknown>(caminho: string, opcoes: { method?: string; corpo?: unknown } = {}): Promise<T> {
  const get = (opcoes.method ?? 'GET') === 'GET' && opcoes.corpo === undefined;
  let p = get ? emAndamento.get(caminho) : undefined;
  if (!p) {
    p = buscar(caminho, opcoes);
    if (get) { emAndamento.set(caminho, p); const soltar = () => { emAndamento.delete(caminho); }; p.then(soltar, soltar); }
  }
  const { ok, status, dados: bruto } = await p;
  // Cópia própria: quem recebe pode alterar o objeto sem afetar os outros que dividiram a resposta.
  const dados = get ? structuredClone(bruto) : bruto;
  if (!ok) throw Object.assign(new Error((dados as { erro?: string }).erro ?? `Erro ${status}`), { status, dados });
  return dados as T;
}
