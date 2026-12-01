-- 0028 - Modelo de exemplo para cortina de pé-direito alto (Gabriel, 01/12/2026), ex.: 3,50 m x 6,20 m.
-- Wave + forro. Primário: Linho Sintético (mt) 113gr (2819), secundário: Forro Microfibra 90gr, rolos de 3,00 m.
-- Com altura maior que o rolo o cálculo corta por altura (tiras com emendas); tecido mais estreito recalcula.
-- Só cria se existirem os produtos e se ainda não houver modelo com este título (roda 1 vez).
INSERT INTO modelos_cortina (nome, titulo, confeccao, tecido_sku, secundario_sku, trilho_sku, acessorios, mao_obra_sku, ativo)
SELECT 'Cortina Wave + Forro - Pé-direito alto', 'EXEMPLO PÉ DIREITO ALTO', 'WAVE', 'CORTEC-0008', 'CORTEC-0042', 'CORTRI-0005',
  jsonb_build_array(
    jsonb_build_object('sku', 'CORACE-0015', 'aplica', 'PRIMARIO', 'regra', 'DESLIZANTE'),
    jsonb_build_object('sku', 'ARMACE-0007', 'aplica', 'PRIMARIO', 'regra', 'ENTRETELA'),
    jsonb_build_object('sku', 'CORACE-0011', 'aplica', 'SECUNDARIO', 'regra', 'DESLIZANTE'),
    jsonb_build_object('sku', 'CORACE-0018', 'aplica', 'CORTINA', 'regra', 'TERMINAL'),
    jsonb_build_object('sku', 'CORACE-0032', 'aplica', 'CORTINA', 'regra', 'GARRA')),
  (SELECT p.sku FROM produtos p JOIN categorias_produto c ON c.id = p.categoria_id
    WHERE c.perfil = 'CONFECCAO' AND p.ativo AND p.nome ILIKE '%wave%'
    ORDER BY (p.nome ~* 'forro|2 tecidos|dois tecidos|duplo|dupla') DESC, p.sku LIMIT 1),
  TRUE
WHERE (SELECT COUNT(*) FROM produtos WHERE sku IN ('CORTEC-0008','CORTEC-0042','CORTRI-0005','CORACE-0015','ARMACE-0007','CORACE-0011','CORACE-0018','CORACE-0032')) = 8
  AND NOT EXISTS (SELECT 1 FROM modelos_cortina WHERE titulo = 'EXEMPLO PÉ DIREITO ALTO')
  AND NOT EXISTS (SELECT 1 FROM modelos_cortina WHERE LOWER(nome) = LOWER('Cortina Wave + Forro - Pé-direito alto'));
