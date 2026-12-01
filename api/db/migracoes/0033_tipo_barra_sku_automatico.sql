-- 0033 - Tipo de barra da cortina e SKU automático (Gabriel, 01/12/2026).
--
-- 1) Data de cadastro do produto: o SKU automático usa o ÚLTIMO cadastro da subcategoria como
--    referência (último MOW-0007 -> novo MOW-0008). Produtos antigos ficam com a data desta migração.
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2) Tipos de barra: adicionais da confecção em Serviços › Mão de Obra Confecção (mesma subcategoria
--    da confecção MOW-0001; sem ela, a categoria 5). Cobrança igual à confecção do modelo: valor x
--    largura do trilho (ML). Venda pelo markup da categoria (100% = 2x o custo: Ponta Palito em 2 m =
--    custo R$ 20,00 e venda R$ 40,00). O SKU segue a numeração MOW do catálogo (próximo número livre).
--    O cálculo reconhece o produto pela metadata `tipo_barra`, não pelo SKU. Padrão = sem produto e sem custo.
CREATE FUNCTION pg_temp.markup_efetivo_0033(cat INT) RETURNS NUMERIC LANGUAGE sql STABLE AS $$
  WITH RECURSIVE sobe AS (
    SELECT id, pai_id, markup_pct, 0 AS nivel FROM categorias_produto WHERE id = cat
    UNION ALL
    SELECT c.id, c.pai_id, c.markup_pct, s.nivel + 1 FROM categorias_produto c JOIN sobe s ON c.id = s.pai_id
  )
  SELECT COALESCE((SELECT markup_pct FROM sobe WHERE markup_pct IS NOT NULL ORDER BY nivel LIMIT 1), 100)
$$;

DO $$
DECLARE
  t RECORD;
  cat INT := COALESCE((SELECT categoria_id FROM produtos WHERE sku = 'MOW-0001'), 5);
  prox INT;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      (1, 'PONTA_PALITO', 'Tipo de Barra Ponta Palito', 10.00),
      (2, 'SOUTACHE',     'Tipo de Barra Soutache',      5.00),
      (3, 'THOMA_1',      'Tipo de Barra THOMA 1',       5.00),
      (4, 'THOMA_2',      'Tipo de Barra THOMA 2',      10.00),
      (5, 'THOMA_3',      'Tipo de Barra THOMA 3',      15.00)
    ) AS x(ordem, chave, nome, custo) ORDER BY ordem
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM produtos WHERE metadata_tecnica->>'tipo_barra' = t.chave);
    SELECT COALESCE(MAX(substring(sku FROM '^MOW-(\d+)$')::INT), 0) + 1 INTO prox FROM produtos WHERE sku ~ '^MOW-\d+$';
    INSERT INTO produtos (sku, categoria_id, nome, unidade_medida, custo_unitario, preco_venda_unitario, metadata_tecnica, ativo, criado_em)
    VALUES ('MOW-' || lpad(prox::TEXT, 4, '0'), cat, t.nome, 'ML', t.custo,
            ROUND(t.custo * (1 + pg_temp.markup_efetivo_0033(cat) / 100), 2),
            jsonb_build_object('tipo_barra', t.chave, 'ordem', t.ordem, 'base', 'ML_TRILHO'), TRUE,
            NOW() + make_interval(secs => t.ordem));
  END LOOP;
END $$;
