-- 0021 - Tabela real de instalação (Gabriel, 28/11/2026).
--
-- * Inativa TODOS os serviços de instalação antigos (SRV-001 a SRV-006 e o que mais houver em
--   Serviços › Instalação). Orçamentos antigos não quebram: guardam a cópia do preço.
-- * Cadastra os novos (INS-...): venda = valor da tabela; custo = metade.
-- * Regra do orçamento (no cálculo, não aqui): a peça com a instalação mais cara paga cheio e as
--   outras pagam o preço de custo. metadata.instalacao_peca marca quem entra nessa regra.
-- * Avulsos (canaleta, remoção) e "a combinar" (valor digitado pelo vendedor) ficam fora da regra.
-- * Sem regra por tamanho: some a instalação "acima de 3 m" (e o adicional de pé-direito alto).
-- * Liga cada linha de persiana ao seu serviço (Catálogo › Regras de instalação) e cria as
--   exceções por produto: PH 50 mm e Vertical PVC; Caixa Box Quadrada motorizada.

UPDATE produtos SET ativo = false, atualizado_em = NOW()
 WHERE categoria_id = 9 AND sku NOT LIKE 'INS-%';

INSERT INTO produtos (sku, categoria_id, nome, unidade_medida, custo_unitario, preco_venda_unitario, metadata_tecnica) VALUES
  ('INS-001', 9, 'Instalação Persiana Rolo / Romana', 'PC', 32.50, 65.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-002', 9, 'Instalação Persiana Vertical Tecido / PH 25 mm', 'PC', 30.00, 60.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-003', 9, 'Instalação Persiana Vertical PVC / PH 50 mm', 'PC', 32.50, 65.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-004', 9, 'Instalação Persiana Painel', 'PC', 40.00, 80.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-005', 9, 'Instalação Caixa Box manual (70, 90 e Quadrada)', 'PC', 67.50, 135.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-006', 9, 'Instalação Caixa Box Quadrada motorizada', 'PC', 90.00, 180.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-007', 9, 'Instalação Caixa Box 70 / 90 motorizada', 'PC', 75.00, 150.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-008', 9, 'Instalação Persiana Motorizada', 'PC', 45.00, 90.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-010', 9, 'Instalação Cortina Prega / Franzida', 'UN', 35.00, 70.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-011', 9, 'Instalação Cortina Wave com cordão (rosário)', 'UN', 40.00, 80.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-012', 9, 'Instalação Cortina Wave no sistema de botão', 'UN', 50.00, 100.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-013', 9, 'Instalação Trilho Motorizado', 'UN', 75.00, 150.00, '{"instalacao_peca": true}'::jsonb),
  ('INS-020', 9, 'Canaleta (por vão)', 'UN', 12.50, 25.00, '{"avulso": true}'::jsonb),
  ('INS-021', 9, 'Remoção de peça já instalada', 'PC', 15.00, 30.00, '{"avulso": true}'::jsonb),
  ('INS-022', 9, 'Taxa de retorno', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb),
  ('INS-023', 9, 'Trilho curvo / ático', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb),
  ('INS-024', 9, 'Pé-direito duplo', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb),
  ('INS-025', 9, 'Subida por escada / içamento', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb),
  ('INS-026', 9, 'Aluguel de andaime', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb),
  ('INS-027', 9, 'Ajudante (instalação difícil)', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb),
  ('INS-028', 9, 'Manutenção de persianas e venezianas', 'UN', 0.00, 0.00, '{"avulso": true, "valor_a_combinar": true}'::jsonb)
ON CONFLICT (sku) DO UPDATE SET categoria_id = EXCLUDED.categoria_id, nome = EXCLUDED.nome, unidade_medida = EXCLUDED.unidade_medida,
  custo_unitario = EXCLUDED.custo_unitario, preco_venda_unitario = EXCLUDED.preco_venda_unitario,
  metadata_tecnica = produtos.metadata_tecnica || EXCLUDED.metadata_tecnica, ativo = true, atualizado_em = NOW();

-- Regras por linha (manual / motorizada). Persianas inteira: Rolo/Romana e Persiana Motorizada.
UPDATE categorias_produto SET instalacao_manual_sku = NULL, instalacao_motorizada_sku = NULL;
UPDATE categorias_produto SET instalacao_manual_sku = 'INS-001', instalacao_motorizada_sku = 'INS-008' WHERE id = 6;
UPDATE categorias_produto SET instalacao_manual_sku = 'INS-002' WHERE id IN (20, 21);  -- Horizontal (PH 16/25) e Vertical tecido
UPDATE categorias_produto SET instalacao_manual_sku = 'INS-004' WHERE id = 22;         -- Painel
UPDATE categorias_produto SET instalacao_manual_sku = 'INS-001' WHERE id IN (23, 24, 25, 32); -- Romana, Rolo (e subtipos), Celular, Persidress
UPDATE categorias_produto SET instalacao_manual_sku = 'INS-005', instalacao_motorizada_sku = 'INS-007' WHERE id = 27; -- Caixa Box
UPDATE categorias_produto SET instalacao_manual_sku = 'INS-010', instalacao_motorizada_sku = 'INS-010' WHERE id = 26; -- Magic = cortina prega

-- Exceções por produto.
CREATE OR REPLACE FUNCTION _com_instalacao(m JSONB, chave TEXT, sku TEXT) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_set(COALESCE(m, '{}'::jsonb), '{skus}', COALESCE(m->'skus', '{}'::jsonb) || jsonb_build_object(chave, sku))
$$;
UPDATE produtos SET metadata_tecnica = _com_instalacao(metadata_tecnica, 'instalacaoManual', 'INS-003')
 WHERE (categoria_id = 20 AND nome ILIKE 'PH 50%') OR (categoria_id = 21 AND nome ILIKE 'Vertical PVC%');
UPDATE produtos SET metadata_tecnica = _com_instalacao(metadata_tecnica, 'instalacaoMotorizada', 'INS-006')
 WHERE categoria_id = 27 AND nome ILIKE '%Quadrada%';
DROP FUNCTION _com_instalacao(JSONB, TEXT, TEXT);

-- Modelos de cortina: tira a instalação que apontava para serviço antigo; some a "acima de 3 m".
UPDATE modelos_cortina SET instalacao_sku = NULL
 WHERE instalacao_sku IS NOT NULL AND instalacao_sku NOT LIKE 'INS-%';
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS instalacao_acima3_sku;
