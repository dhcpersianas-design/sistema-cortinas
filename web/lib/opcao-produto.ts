import { textoDisponibilidade } from '@sistema/motor-calculo/navegador';
import { partesCaminho, type OpcaoMenu } from '@/lib/arvore-produtos';

type ProdutoParaMenu = {
  sku: string; nome: string; categoria?: string | null; unidade?: string;
  disponibilidade?: string; previsaoDisponivel?: string | null;
};

/** Aviso curto de disponibilidade para a linha do menu (" · EM FALTA"); vazio quando disponível. */
export function sufixoStatus(p: ProdutoParaMenu): string {
  if (!p.disponibilidade || p.disponibilidade === 'DISPONIVEL') return '';
  return ` · ${textoDisponibilidade(p.disponibilidade, p.previsaoDisponivel).toUpperCase()}`;
}

/**
 * Produto do catálogo como opção do menu em pastas (categoria › subcategoria › produto).
 * `comUnidade` mostra a unidade junto do código (ex.: "TEC-010 · ML"), útil na lista de componentes.
 */
export function opcaoProduto(p: ProdutoParaMenu, rotulo?: string, comUnidade = false): OpcaoMenu {
  const unidade = comUnidade && p.unidade ? ` · ${p.unidade}` : '';
  return { valor: p.sku, rotulo: rotulo ?? p.nome, detalhe: `${p.sku}${unidade}${sufixoStatus(p)}`, caminho: partesCaminho(p.categoria) };
}
