-- 0036 - Tabela comercial nova (Gabriel, 04/12/2026).
--  * Markup padrão 110% (venda = 2,10x custo) em todas as categorias com markup (menos Instalação).
--  * PIX: desconto fixo de 5% (7% e 8% só para renegociação) sobre produtos e confecção; instalação integral.
--  * Cartão: até 4x sem juros no valor cheio; de 5x a 12x a taxa Visa/Master vai embutida.
-- Orçamentos que JÁ existem (em negociação, enviados, aprovados) e as novas versões deles ficam na tabela
-- comercial antiga (1): preços antigos, PIX automático e até 3x sem juros. Só orçamento NOVO usa a nova (2).

-- 1. Orçamentos: qual tabela comercial vale. Os que já existem ficam na 1; os novos nascem na 2.
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS tabela_comercial SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2;

-- 2. Guarda a venda ANTIGA (antes do markup novo) para os orçamentos da tabela 1 continuarem calculando igual.
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS preco_venda_v1 NUMERIC(12,4);
UPDATE produtos SET preco_venda_v1 = preco_venda_unitario WHERE preco_venda_v1 IS NULL;
ALTER TABLE precos_barra_trilho ADD COLUMN IF NOT EXISTS venda_v1 NUMERIC(12,4);
UPDATE precos_barra_trilho SET venda_v1 = venda WHERE venda_v1 IS NULL;

-- 3. Markup 110% em toda categoria que tem markup (Instalação não usa markup).
WITH RECURSIVE inst AS (
  SELECT id FROM categorias_produto WHERE id = 9
  UNION ALL
  SELECT c.id FROM categorias_produto c JOIN inst ON c.pai_id = inst.id
)
UPDATE categorias_produto SET markup_pct = 110
 WHERE markup_pct IS NOT NULL AND id NOT IN (SELECT id FROM inst);

-- 4. Recalcula a venda dos produtos (custo x 2,10) conforme o markup efetivo da categoria. Custo 0 não muda.
WITH RECURSIVE inst AS (
  SELECT id FROM categorias_produto WHERE id = 9
  UNION ALL
  SELECT c.id FROM categorias_produto c JOIN inst ON c.pai_id = inst.id
), ef(id, m) AS (
  SELECT id, markup_pct FROM categorias_produto WHERE pai_id IS NULL
  UNION ALL
  SELECT c.id, COALESCE(c.markup_pct, ef.m) FROM categorias_produto c JOIN ef ON c.pai_id = ef.id
), mudou AS (
  UPDATE produtos p SET preco_venda_unitario = ROUND(p.custo_unitario * (1 + ef.m / 100), 2), atualizado_em = NOW()
    FROM ef, produtos antes
   WHERE p.id = antes.id AND ef.id = p.categoria_id AND ef.m IS NOT NULL
     AND p.categoria_id NOT IN (SELECT id FROM inst) AND p.custo_unitario > 0
     AND p.preco_venda_unitario <> ROUND(p.custo_unitario * (1 + ef.m / 100), 2)
  RETURNING p.id, antes.custo_unitario AS custo, antes.preco_venda_unitario AS venda_antes, p.preco_venda_unitario AS venda_nova
)
INSERT INTO historico_precos_produto (produto_id, custo_anterior, custo_novo, venda_anterior, venda_nova, motivo)
SELECT id, custo, custo, venda_antes, venda_nova, 'Markup padrão 100% → 110% (04/12/2026)' FROM mudou;

-- 5. Tabela de barras do trilho (mesma conta).
WITH RECURSIVE inst AS (
  SELECT id FROM categorias_produto WHERE id = 9
  UNION ALL
  SELECT c.id FROM categorias_produto c JOIN inst ON c.pai_id = inst.id
), ef(id, m) AS (
  SELECT id, markup_pct FROM categorias_produto WHERE pai_id IS NULL
  UNION ALL
  SELECT c.id, COALESCE(c.markup_pct, ef.m) FROM categorias_produto c JOIN ef ON c.pai_id = ef.id
), mudou AS (
  UPDATE precos_barra_trilho b SET venda = ROUND(b.custo * (1 + ef.m / 100), 2), atualizado_em = NOW()
    FROM produtos p, ef, precos_barra_trilho antes
   WHERE p.id = b.produto_id AND ef.id = p.categoria_id AND ef.m IS NOT NULL
     AND antes.produto_id = b.produto_id AND antes.tamanho_m = b.tamanho_m
     AND p.categoria_id NOT IN (SELECT id FROM inst) AND b.custo > 0
     AND b.venda <> ROUND(b.custo * (1 + ef.m / 100), 2)
  RETURNING b.produto_id, b.tamanho_m, b.custo, antes.venda AS venda_antes, b.venda AS venda_nova
)
INSERT INTO historico_precos_produto (produto_id, tamanho_m, custo_anterior, custo_novo, venda_anterior, venda_nova, motivo)
SELECT produto_id, tamanho_m, custo, custo, venda_antes, venda_nova, 'Markup padrão 100% → 110% (04/12/2026)' FROM mudou;

-- 6. Parâmetros (por loja, vigentes a partir de hoje).
INSERT INTO parametros_sistema (loja_id, chave, valor, vigente_desde)
  SELECT id, 'MARKUP_PADRAO_PCT', 110, CURRENT_DATE FROM lojas
ON CONFLICT (loja_id, chave, vigente_desde) DO UPDATE SET valor = EXCLUDED.valor;
INSERT INTO parametros_sistema (loja_id, chave, valor, vigente_desde)
  SELECT id, 'PARCELAS_SEM_JUROS_ANTIGA', 3, '2026-01-01' FROM lojas
ON CONFLICT (loja_id, chave, vigente_desde) DO NOTHING;
INSERT INTO parametros_sistema (loja_id, chave, valor, vigente_desde)
  SELECT id, 'PARCELAS_SEM_JUROS', 4, CURRENT_DATE FROM lojas
ON CONFLICT (loja_id, chave, vigente_desde) DO UPDATE SET valor = EXCLUDED.valor;
INSERT INTO parametros_sistema (loja_id, chave, valor, vigente_desde)
  SELECT id, k.chave, k.valor, '2026-01-01' FROM lojas, (VALUES
    ('PIX_DESCONTO_PADRAO_PCT', 5), ('PIX_DESCONTO_RENEGOCIACAO_PCT', 7), ('PIX_DESCONTO_TETO_PCT', 8)) AS k(chave, valor)
ON CONFLICT (loja_id, chave, vigente_desde) DO NOTHING;
