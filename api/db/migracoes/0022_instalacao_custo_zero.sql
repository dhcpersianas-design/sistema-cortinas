-- 0022 - Instalação com custo zero (Gabriel, 28/11/2026).
--
-- O próprio Gabriel instala: nenhum serviço de instalação tem custo para a loja.
-- * Custo = 0 em todos os serviços de Serviços › Instalação (e subcategorias), ativos ou não.
--   O preço de venda NÃO muda.
-- * Regra do orçamento (no cálculo, não aqui): a instalação mais cara paga a venda cheia e as
--   outras peças pagam a METADE da venda delas.
-- * Cada mudança vai para o histórico de preços com o motivo.

WITH RECURSIVE inst AS (
  SELECT id FROM categorias_produto WHERE id = 9
  UNION ALL
  SELECT c.id FROM categorias_produto c JOIN inst ON c.pai_id = inst.id
), mudou AS (
  UPDATE produtos p SET custo_unitario = 0, atualizado_em = NOW()
    FROM produtos antes
   WHERE p.id = antes.id AND p.categoria_id IN (SELECT id FROM inst) AND p.custo_unitario <> 0
  RETURNING p.id, antes.custo_unitario AS custo_anterior, p.preco_venda_unitario AS venda
)
INSERT INTO historico_precos_produto (produto_id, custo_anterior, custo_novo, venda_anterior, venda_nova, motivo)
SELECT id, custo_anterior, 0, venda, venda, 'Instalação sem custo (o Gabriel instala)' FROM mudou;
