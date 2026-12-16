/** Chamada à API a partir do navegador (passa pelo rewrite /api do Next). */
export async function api<T = unknown>(caminho: string, opcoes: { method?: string; corpo?: unknown } = {}): Promise<T> {
  const r = await fetch(caminho, {
    method: opcoes.method ?? 'GET',
    headers: opcoes.corpo !== undefined ? { 'content-type': 'application/json' } : {},
    body: opcoes.corpo !== undefined ? JSON.stringify(opcoes.corpo) : undefined,
    credentials: 'same-origin',
  });
  const dados = await r.json().catch(() => ({}));
  // 0.0.98: edição de modelo sem Modo Auditoria: a tela pede a senha provisória (e volta ao início se não for liberada em 1 min).
  if (!r.ok && (dados as { precisaCodigo?: boolean }).precisaCodigo && typeof window !== 'undefined') window.dispatchEvent(new Event('precisa-codigo-auditoria'));
  if (!r.ok) throw Object.assign(new Error((dados as { erro?: string }).erro ?? `Erro ${r.status}`), { status: r.status, dados });
  return dados as T;
}
