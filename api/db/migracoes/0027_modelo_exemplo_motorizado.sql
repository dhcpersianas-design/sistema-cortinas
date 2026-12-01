-- 0027 - Modelo de exemplo de cortina motorizada (Gabriel, 01/12/2026).
-- Pedido: "crie um modelo com título [EXEMPLO MOTORIZADO] para eu entender". A partir desta versão
-- o trilho do modelo pode ser um trilho motorizado (a família: modelo + cor); a faixa de 0,50 m
-- (ATÉ 1,00 / 1,50 / ... / 12,00 MT) é escolhida pelo cálculo conforme a largura do orçamento.
--
-- Exemplo: Wave + forro + trilho motorizado WAVE branco + entretela no tecido primário + mão de obra wave.
-- Deslizantes, garras, terminais e o motor já vêm no trilho motorizado. Controle remoto: no orçamento.
-- Usa só produtos que já existem; cada um tem um preferido e, se não houver, o primeiro parecido.
-- Só cria se achar tecido, forro e trilho, e se ainda não existir modelo com esse título (roda 1 vez).

WITH ok AS (
  SELECT p.* FROM produtos p
  WHERE p.ativo AND p.disponibilidade <> 'FORA_DE_LINHA'
),
cat AS (SELECT id, perfil FROM categorias_produto),
tecido AS (
  SELECT o.sku FROM ok o JOIN cat c ON c.id = o.categoria_id
  WHERE c.perfil = 'TECIDO' AND COALESCE(o.metadata_tecnica->>'eh_forro', 'false') <> 'true'
  ORDER BY (o.sku = 'ARMTEC-0067') DESC, (o.nome ILIKE 'linho%') DESC, (o.nome ILIKE '%linho%') DESC, o.sku LIMIT 1
),
forro AS (
  SELECT o.sku FROM ok o JOIN cat c ON c.id = o.categoria_id
  WHERE c.perfil = 'TECIDO' AND o.metadata_tecnica->>'eh_forro' = 'true'
  ORDER BY (o.sku = 'ARMTEC-0077') DESC, (o.nome ILIKE '%blackout%') DESC, o.sku LIMIT 1
),
trilho AS (
  SELECT o.sku FROM ok o
  WHERE o.metadata_tecnica->>'trilho_motorizado' = 'true' AND o.metadata_tecnica->>'modelo' = 'WAVE'
  ORDER BY (o.metadata_tecnica->>'cor' = 'BRANCO') DESC,
           (o.metadata_tecnica->'faixas_skus'->0->>'sku' = o.sku) DESC,
           (o.metadata_tecnica->>'faixa_ate')::numeric NULLS LAST, o.sku LIMIT 1
),
entretela AS (
  SELECT o.sku FROM ok o WHERE o.nome ILIKE 'entretela%' AND o.unidade_medida = 'ML'
  ORDER BY (o.sku = 'ARMACE-0007') DESC, o.sku LIMIT 1
),
mao_obra AS (
  SELECT o.sku FROM ok o JOIN cat c ON c.id = o.categoria_id
  WHERE c.perfil = 'CONFECCAO' AND o.nome ILIKE '%wave%'
  ORDER BY (o.nome ~* 'forro|2 tecidos|dois tecidos|duplo|dupla') DESC, o.sku LIMIT 1
)
INSERT INTO modelos_cortina (nome, titulo, confeccao, tecido_sku, tecido_fator, secundario_sku, secundario_fator,
  trilho_sku, acessorios, mao_obra_sku, instalacao_sku, ativo)
SELECT 'Cortina Wave + Forro - Trilho Motorizado', 'EXEMPLO MOTORIZADO', 'WAVE',
  (SELECT sku FROM tecido), NULL, (SELECT sku FROM forro), NULL, (SELECT sku FROM trilho),
  COALESCE((SELECT jsonb_build_array(jsonb_build_object('sku', sku, 'aplica', 'PRIMARIO', 'regra', 'ENTRETELA')) FROM entretela), '[]'::jsonb),
  (SELECT sku FROM mao_obra), NULL, TRUE
WHERE (SELECT sku FROM tecido) IS NOT NULL
  AND (SELECT sku FROM forro) IS NOT NULL
  AND (SELECT sku FROM trilho) IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM modelos_cortina WHERE titulo = 'EXEMPLO MOTORIZADO')
  AND NOT EXISTS (SELECT 1 FROM modelos_cortina WHERE LOWER(nome) = LOWER('Cortina Wave + Forro - Trilho Motorizado'));
