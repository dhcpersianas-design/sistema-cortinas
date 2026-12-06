import { and, eq } from 'drizzle-orm';
import { aplicarPrecosBarra, aplicarRegraInstalacao, criarCatalogo, marcarInstalacaoPeca, type Catalogo, type LinhaPrecoBarra, type Produto } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import { precosBarraTrilho, produtos } from '../db/schema.js';
import { carregarCategorias, ehCategoriaInstalacao, regraInstalacaoDe } from './categorias.js';

/**
 * Monta o `Catalogo` do motor de cálculo a partir do banco: produtos ativos +
 * tabela de preço por tamanho de barra. Reaproveita `aplicarPrecosBarra` do motor
 * (mesma regra da planilha: só cobra por barra quando os 6 tamanhos existem).
 */
export async function carregarCatalogoDoBanco(db: Banco, lojaId: string, opcoes: { tabelaAntiga?: boolean } = {}): Promise<{ catalogo: Catalogo; avisos: string[]; skusComTabela: string[] }> {
  const linhasProdutos = await db.select().from(produtos).where(and(eq(produtos.lojaId, lojaId), eq(produtos.ativo, true)));
  const cats = new Map((await carregarCategorias(db, lojaId)).map((c) => [c.id, c]));
  // Regra de instalação da linha (Catálogo › Regras de instalação); a exceção do produto vence.
  const instalacao = new Set([...cats.values()].filter((c) => ehCategoriaInstalacao(c)).map((c) => c.id));
  const base: Produto[] = linhasProdutos.map((p) => aplicarRegraInstalacao({
    categoria: cats.get(p.categoriaId)?.caminho,
    disponibilidade: { status: p.disponibilidade, previsao: p.previsaoDisponivel },
    sku: p.sku,
    nome: p.nome,
    unidade: p.unidadeMedida,
    custoUnitario: p.custoUnitario,
    // Tabela comercial antiga (orçamentos feitos antes de 04/12/2026): venda de antes do markup 110%.
    precoVendaUnitario: opcoes.tabelaAntiga ? (p.precoVendaV1 ?? p.precoVendaUnitario) : p.precoVendaUnitario,
    metadata: p.metadataTecnica,
  }, regraInstalacaoDe(cats.get(p.categoriaId)))).map((p, n) => (instalacao.has(linhasProdutos[n]!.categoriaId) ? marcarInstalacaoPeca(p) : p));
  const barras = await db
    .select({ sku: produtos.sku, tamanhoM: precosBarraTrilho.tamanhoM, custo: precosBarraTrilho.custo, venda: precosBarraTrilho.venda, vendaV1: precosBarraTrilho.vendaV1 })
    .from(precosBarraTrilho)
    .innerJoin(produtos, eq(produtos.id, precosBarraTrilho.produtoId))
    .where(eq(produtos.lojaId, lojaId));
  const linhas: LinhaPrecoBarra[] = barras.map((b) => ({ sku: b.sku, tamanhoM: String(b.tamanhoM), custo: b.custo, venda: opcoes.tabelaAntiga ? (b.vendaV1 ?? b.venda) : b.venda }));
  const r = aplicarPrecosBarra(base, linhas);
  return { catalogo: criarCatalogo(r.produtos), avisos: r.avisos, skusComTabela: r.skusComTabela };
}
