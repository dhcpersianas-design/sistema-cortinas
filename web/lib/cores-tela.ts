/**
 * Cores do tecido de um produto para as telas de modelo de persiana e do orçamento.
 * Ponte com o cadastro de cores por produto (lista em metadata.cores, com o alerta de cada cor:
 * DISPONIVEL, EM_FALTA ou FORA_DE_LINHA). Produto sem lista = o vendedor digita a cor.
 */
export type CorTela = { nome: string; alerta: 'DISPONIVEL' | 'EM_FALTA' | 'FORA_DE_LINHA' };

export function coresDoProdutoTela(p: { metadata?: Record<string, unknown> } | undefined): CorTela[] {
  const lista = p?.metadata?.['cores'];
  if (!Array.isArray(lista)) return [];
  const out: CorTela[] = [];
  for (const c of lista) {
    if (typeof c === 'string' && c.trim()) out.push({ nome: c.trim(), alerta: 'DISPONIVEL' });
    else if (c && typeof c === 'object' && typeof (c as { nome?: unknown }).nome === 'string') {
      const a = String((c as { alerta?: unknown; status?: unknown }).alerta ?? (c as { status?: unknown }).status ?? 'DISPONIVEL').toUpperCase();
      out.push({ nome: (c as { nome: string }).nome, alerta: a.startsWith('EM_FALTA') ? 'EM_FALTA' : a === 'FORA_DE_LINHA' ? 'FORA_DE_LINHA' : 'DISPONIVEL' });
    }
  }
  return out;
}
