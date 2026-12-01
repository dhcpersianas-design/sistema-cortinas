/**
 * SKU automático no cadastro de produto (Gabriel, 01/12/2026): ao escolher categoria e subcategoria,
 * o SKU vem preenchido com as letras do último cadastro daquela subcategoria e o número seguinte
 * (último MOW-0007 -> novo MOW-0008). Evita SKU repetido.
 *
 * O número seguinte olha TODOS os produtos com o mesmo prefixo (de qualquer categoria), não só os da
 * subcategoria: assim nunca repete um SKU que já existe em outro lugar.
 */

export interface PartesSku { prefixo: string; numero: number; digitos: number }

/** "MOW-0007" -> { prefixo: "MOW-", numero: 7, digitos: 4 }. Sem número no fim (ou sem letra no prefixo) -> null. */
export function partesSku(sku: string): PartesSku | null {
  const m = /^(.*?[A-Z].*?)(\d+)$/i.exec(sku.trim());
  if (!m) return null;
  return { prefixo: m[1]!.toUpperCase(), numero: Number(m[2]), digitos: m[2]!.length };
}

/** Próximo SKU do prefixo: maior número entre os existentes + 1, com a mesma quantidade de dígitos (4 se não houver). */
export function proximoDoPrefixo(prefixo: string, todos: Iterable<string>): string {
  const pre = prefixo.toUpperCase();
  let max = 0;
  let digitos = 0;
  const usados = new Set<string>();
  for (const s of todos) {
    const up = s.trim().toUpperCase();
    usados.add(up);
    const p = partesSku(up);
    if (!p || p.prefixo !== pre) continue;
    if (p.numero > max) max = p.numero;
    if (p.digitos > digitos) digitos = p.digitos;
  }
  if (digitos === 0) digitos = 4;
  let n = max + 1;
  let sku = `${pre}${String(n).padStart(digitos, '0')}`;
  while (usados.has(sku)) sku = `${pre}${String(++n).padStart(digitos, '0')}`;
  return sku;
}

export interface SugestaoSku {
  /** SKU sugerido (prefixo do último cadastro da subcategoria). Null quando a subcategoria ainda não tem SKU com número. */
  sugestao: string | null;
  /** Outros prefixos usados na subcategoria (ex.: Tecidos com ARMTEC e CORTEC), já com o próximo número. */
  alternativas: string[];
}

/**
 * Sugestão para a subcategoria. `daCategoria` vem do mais antigo para o mais novo (o último é a referência).
 * `todos` = todos os SKUs do catálogo, para nunca repetir.
 */
export function sugerirSku(daCategoria: string[], todos: Iterable<string>): SugestaoSku {
  const lista = [...todos];
  const prefixos: string[] = [];
  for (let i = daCategoria.length - 1; i >= 0; i--) {
    const p = partesSku(daCategoria[i]!);
    if (p && !prefixos.includes(p.prefixo)) prefixos.push(p.prefixo);
  }
  const [ref, ...outros] = prefixos.map((p) => proximoDoPrefixo(p, lista));
  return { sugestao: ref ?? null, alternativas: outros };
}
