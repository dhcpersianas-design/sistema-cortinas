'use client';
import { Label } from '@/components/ui/label';
import { classeSelect } from '@/components/cadastro/campos';
import { acharCor, chaveCor, coresDoProduto } from '@sistema/motor-calculo/navegador';

/** Prefixo do campo no formulário do item: "cor:SKU" = cor escolhida para aquele produto. */
export const PREFIXO_COR = 'cor:';

/**
 * Seletor de cor do produto no orçamento (Gabriel, 01/12/2026). Só aparece quando o produto
 * tem lista de cores no cadastro; aí a cor é obrigatória. Reutilizável: persiana, tecido,
 * forro, trilho e os modelos prontos (grave a cor em `entrada.cores[sku]`).
 * - Em falta: aparece marcada (só o vendedor vê).
 * - Fora de linha: some da lista, a não ser que já estivesse escolhida neste item.
 */
export function SeletorCor({ produto, valor, rotulo = 'Cor', largo }: {
  produto: { sku: string; nome: string; metadata?: Record<string, unknown> } | undefined;
  /** Cor já escolhida no item (ao editar). */
  valor?: string;
  rotulo?: string;
  largo?: boolean;
}) {
  const cores = coresDoProduto(produto);
  if (!produto || cores.length === 0) return null;
  const atual = acharCor(produto, valor);
  const opcoes = cores.filter((c) => c.alerta !== 'FORA_DE_LINHA' || (atual && chaveCor(atual.nome) === chaveCor(c.nome)));
  const id = `${PREFIXO_COR}${produto.sku}`;
  return (
    // key pelo SKU no pai: trocar o produto limpa a cor.
    <div className={`flex flex-col gap-1.5 ${largo ? 'sm:col-span-2' : ''}`}>
      <Label htmlFor={id}>{rotulo} *</Label>
      <select id={id} name={id} required defaultValue={atual?.nome ?? ''} className={classeSelect}>
        <option value="" disabled>Escolha a cor… ({opcoes.length})</option>
        {opcoes.map((c) => (
          <option key={c.nome} value={c.nome}>
            {c.nome}{c.alerta === 'EM_FALTA' ? ' · EM FALTA' : c.alerta === 'FORA_DE_LINHA' ? ' · FORA DE LINHA' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Lê do formulário as cores escolhidas para os SKUs do item: { sku: cor }. */
export function lerCores(f: FormData, skus: (string | undefined | null)[]): Record<string, string> | undefined {
  const r: Record<string, string> = {};
  for (const sku of skus) {
    if (!sku) continue;
    const v = String(f.get(`${PREFIXO_COR}${sku}`) ?? '').trim();
    if (v) r[sku] = v;
  }
  return Object.keys(r).length ? r : undefined;
}
