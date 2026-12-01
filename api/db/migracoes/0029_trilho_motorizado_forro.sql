-- 0029 - 1 trilho motorizado por TECIDO (Gabriel, 01/12/2026).
-- Cortina Wave motorizada usa o trilho WAVE no tecido principal; com tecido secundário (forro) entra um
-- 2º trilho motorizado STANDER (franzida) para o forro. O modelo guarda o trilho do forro à parte.
ALTER TABLE modelos_cortina ADD COLUMN trilho_secundario_sku VARCHAR(30);

-- Exemplo [EXEMPLO MOTORIZADO] já criado (0027): passa a ter o trilho Stander do forro, na mesma cor do Wave.
UPDATE modelos_cortina m SET trilho_secundario_sku = (
    SELECT s.sku FROM produtos s, produtos w
    WHERE w.sku = m.trilho_sku AND s.ativo AND s.metadata_tecnica->>'trilho_motorizado' = 'true'
      AND s.metadata_tecnica->>'modelo' = 'FRANZIDA' AND s.metadata_tecnica->>'cor' = w.metadata_tecnica->>'cor'
    ORDER BY (s.metadata_tecnica->'faixas_skus'->0->>'sku' = s.sku) DESC, (s.metadata_tecnica->>'faixa_ate')::numeric NULLS LAST, s.sku LIMIT 1)
WHERE m.titulo = 'EXEMPLO MOTORIZADO' AND m.secundario_sku IS NOT NULL AND m.trilho_secundario_sku IS NULL;
