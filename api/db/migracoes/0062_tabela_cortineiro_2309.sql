-- 0062 - Atualização da tabela da Casa do Cortineiro (23/09/26) - pedido do Gabriel, 09/12/2026.
-- Só a empresa padrão (DHC). Nomes passam a ser EXATAMENTE os da tabela (com código do tecido). Valores = CUSTO;
-- venda = custo x (1 + markup efetivo da categoria, hoje 110%). Orçamentos existentes não mudam (tabela comercial 1 usa
-- preco_venda_v1 / venda_v1, que NÃO são tocados). Nada é apagado: PÇ FECHADA, varões não suíços e acessórios deles são inativados.
-- O gatilho da 0018 acrescenta " - X,XX MT" ao nome do tecido (regra do Gabriel 28/11, mantida em 09/12); por isso 3331 e LINHO BORA BORA 3,30
-- entram sem a medida no nome (ela vem da largura). Largura do rolo dos tecidos novos sem largura na tabela (LINHO TELA, BLACKOUT DECORADO 80%, LINHO BORDADO) fica EM ABERTO.

CREATE OR REPLACE FUNCTION pg_temp.markup_efetivo(cat INT) RETURNS NUMERIC LANGUAGE sql STABLE AS $$
  WITH RECURSIVE sobe AS (
    SELECT id, pai_id, markup_pct, 0 AS nivel FROM categorias_produto WHERE id = cat
    UNION ALL
    SELECT c.id, c.pai_id, c.markup_pct, s.nivel + 1 FROM categorias_produto c JOIN sobe s ON c.id = s.pai_id
  )
  SELECT COALESCE((SELECT markup_pct FROM sobe WHERE markup_pct IS NOT NULL ORDER BY nivel LIMIT 1), 110)
$$;

-- 1. Renomear (e atualizar custo/venda quando mudou) os produtos que continuam na tabela.
DROP TABLE IF EXISTS cor_atualiza;
CREATE TEMP TABLE cor_atualiza (sku TEXT PRIMARY KEY, nome TEXT NOT NULL, custo NUMERIC(12,4) NOT NULL);
INSERT INTO cor_atualiza (sku, nome, custo) VALUES
  ('CORTEC-0001', '209 GAZE DE LINHO 236GR', 39.9),
  ('CORTEC-0002', '2865 NATURAL LOOK 126GR', 36.45),
  ('CORTEC-0003', '2619 - 158GR', 22.25),
  ('CORTEC-0004', '2868 NATURAL LOOK 210GR', 47.9),
  ('CORTEC-0005', '2703 SHANTUNG VENEZA CORTTEX 200GR', 45.4),
  ('CORTEC-0006', '6398 SHANTUNG', 66.62),
  ('CORTEC-0007', '2712', 23.0),
  ('CORTEC-0008', '2819 LINHO SINTÉTICO ( MT) 113GR', 19.9),
  ('CORTEC-0010', '3272 LINHO SINTÉTICO 113GR - 3,30MT', 23.9),
  ('CORTEC-0011', 'LINHO BORA BORA', 27.15),
  ('CORTEC-0012', 'LINHO NIX', 26.95),
  ('CORTEC-0013', '2864 LINHO RÚSTICO 190GR', 44.35),
  ('CORTEC-0014', '2870 ROMA 190GR', 37.25),
  ('CORTEC-0015', '2942 LINEN LOOK 130GR', 35.55),
  ('CORTEC-0016', '2948 LINEN LOOK 170GR', 44.5),
  ('CORTEC-0017', '2943 LINEN LOOK PREMIUM 240GR', 45.4),
  ('CORTEC-0018', '2945 LINHO ESPECIAL 160GR', 45.4),
  ('CORTEC-0019', '2946 FLAME SUPER 200GR', 44.35),
  ('CORTEC-0020', '2947 FLAME ESPECIAL 150GR', 43.25),
  ('CORTEC-0023', '3118 FLAME ESPECIAL 95GR', 27.45),
  ('CORTEC-0024', '3331 FLAME ESPECIAL 95GR', 31.7),
  ('CORTEC-0025', '3157 LINEN LOOK DETROIT 200GR', 37.31),
  ('CORTEC-0022', '3117 LINEN LOOK MIAMI 280GR', 44.35),
  ('CORTEC-0026', '3192 TELA CREMONA', 37.25),
  ('CORTEC-0027', '3193 TELA RAVENA', 37.25),
  ('CORTEC-0028', '3194 TELA VERCELLI', 37.25),
  ('CORTEC-0029', '6394 VERONA 160GR', 29.75),
  ('CORTEC-0030', '6747', 36.25),
  ('CORTEC-0031', '6758 MADRAS 133GR', 31.35),
  ('CORTEC-0032', 'BLACKOUT IMPORTADO 100% AUSTRALIANO', 76.3),
  ('CORTEC-0038', '2932 BLACKOUT RÚSTICO 100%', 65.15),
  ('CORTEC-0033', '3442 BLACKOUT 100%', 53.4),
  ('CORTEC-0034', '2849 BLACKOUT LISO CORTTEX 100% DUPLA FACE MT', 27.9),
  ('CORTEC-0036', '1546 SEMI BLACKOUT GABARDINE 70% MT', 22.9),
  ('CORTEC-0039', 'CORTA LUZ VINIL 100%', 18.08),
  ('CORTEC-0040', '1253 FORRO GABARDINE', 35.43),
  ('CORTEC-0042', '2969 FORRO MICROFIBRA 90 GRS', 12.6),
  ('CORTEC-0043', '2657 FORRO OXFORD MT', 16.65),
  ('CORTEC-0021', '3086 OXFORD MAQUINETADO', 20.77),
  ('CORTEC-0045', '2687 FORRO PRIME MT', 15.31),
  ('CORTEC-0047', '2546 FORRO TRAMA/ MICROFIBRA', 10.5),
  ('CORTEC-0048', 'VOIL BORDADO E VOIL MACRAMÊ', 28.0),
  ('CORTEC-0049', '1610 VOIL LISO', 10.68),
  ('CORTEC-0050', '1648 VOIL SUIÇO', 19.4),
  ('CORTEC-0051', '1662 VOIL CRISTAL', 19.4),
  ('CORTEC-0052', '3363 310GR ABSOLUT', 69.25),
  ('CORTEC-0053', '3340 150GR', 33.7),
  ('CORTEC-0054', '3338 125GR', 30.8),
  ('CORTRI-0001', 'TRILHO SUÍÇO SIMPLES', 9.08),
  ('CORTRI-0002', 'TRILHO SUÍÇO SIMPLES ALTO BRANCO', 20.65),
  ('CORTRI-0003', 'TRILHO SUÍÇO SIMPLES ALTO PRETO', 11.9),
  ('CORTRI-0004', 'TRILHO SUÍÇO DUPLO', 20.8),
  ('CORTRI-0005', 'TRILHO SUÍÇO DUPLO LARGO (wave)', 28.25),
  ('CORTRI-0006', 'TRILHO SUÍÇO TRIPLO', 29.14),
  ('CORTRI-0017', 'VARÃO SUÍÇO BRANCO 28MM', 28.92),
  ('CORTRI-0018', 'VARÃO SUÍÇO ESCOVADO 28MM', 32.1),
  ('CORTRI-0019', 'VARÃO SUÍÇO OURO VELHO 28MM', 32.65),
  ('CORTRI-0020', 'VARÃO SUÍÇO PRATA 28MM', 31.67),
  ('CORTRI-0021', 'VARÃO SUÍÇO PRETO 28MM', 28.92),
  ('CORACE-0005', 'CHAPA TETO SIMPLES', 3.6),
  ('CORACE-0006', 'CHAPA TETO DUPLA', 4.45),
  ('CORACE-0007', 'CHAPA TETO DUPLA ALONGADA', 6.39),
  ('CORACE-0008', 'CORRENTE WAVE (MT)', 4.73),
  ('CORACE-0009', 'CORRENTE WAVE (ROLO DE 50 MTS)', 224.7),
  ('CORACE-0010', 'DESLIZANTES FITA FACIL', 0.29),
  ('CORACE-0011', 'DESLIZANTES MAX REDONDO', 0.11),
  ('CORACE-0012', 'DESLIZANTES MAX (PACOTE 1000 UNID)', 0.1),
  ('CORACE-0013', 'DESLIZANTES MAX REDONDO PRETO', 0.14),
  ('CORACE-0014', 'DESLIZANTES MINI', 0.14),
  ('CORACE-0015', 'DESLIZANTES WAVE', 0.29),
  ('CORACE-0016', 'ENTRETELA TNT BRANCA 10 CM - 150GR - MT', 0.99),
  ('CORACE-0017', 'ENTRETELA TNT (ROLO 100 MTS) - 150GR', 85.0),
  ('CORACE-0018', 'FINAL CLICK (UNID) BRANCO', 1.02),
  ('CORACE-0019', 'FINAL CLICK (PACOTE 50 UNID)', 48.5),
  ('CORACE-0020', 'FINAL CLICK (UNID) PRETO', 1.02),
  ('CORACE-0021', 'FITA FACIL MT', 3.58),
  ('CORACE-0022', 'FITA FACIL (50 MT)', 161.0),
  ('CORACE-0023', 'FITA WAVE (REGULAR E IRREGULAR) 50MTS', 342.5),
  ('CORACE-0024', 'FITA WAVE (REG. E IRREG.) 10,5X10,5 / 10,5X15,5', 7.21),
  ('CORACE-0027', 'FRANZIDOR 4 FIOS', 1.8),
  ('CORACE-0028', 'GANCHO CLIPS', 0.29),
  ('CORACE-0029', 'GANCHO INCOLOR / CORES', 0.06),
  ('CORACE-0030', 'GARRA BRANCA TRILHO SUÍÇO SIMPLES', 1.8),
  ('CORACE-0031', 'GARRA PRETA TRILHO SUIÇO SIMPLES', 1.8),
  ('CORACE-0032', 'GARRA TRILHO SUÍÇO DUPLO', 2.5),
  ('CORACE-0033', 'GARRA TRILHO SUÍÇO TRIPLO', 3.0),
  ('CORACE-0047', 'PONTEIRA VARÃO SUÍÇO', 10.68),
  ('CORACE-0048', 'PONTO PALITO (10 MTS)', 11.78),
  ('CORACE-0049', 'PONTO PALITO (50 MTS)', 47.15),
  ('CORACE-0050', 'PRESILHA AB76 BRANCA E PRATA', 6.15),
  ('CORACE-0051', 'SOTACHE (50 MTS)', 12.72),
  ('CORACE-0052', 'SOTACHE (50 MTS)', 18.1),
  ('CORACE-0053', 'SOTACHE PRATA/OURO 1.8MM(50 MTS)', 10.4),
  ('CORACE-0056', 'SUPORTE AREZZO 5X13', 15.89),
  ('CORACE-0059', 'SUPORTE L 4X5 PARA TRILHO SUIÇO SIMPLES', 5.92),
  ('CORACE-0060', 'SUPORTE L 5X8 PARA TRILHO SUIÇO DUPLO', 6.24),
  ('CORACE-0070', 'SUPORTE VARÃO SUÍÇO DUPLO', 21.09),
  ('CORACE-0071', 'SUPORTE VARÃO SUÍÇO SIMPLES', 15.04);

WITH ant AS (
  SELECT p.id, p.custo_unitario AS custo_ant, p.preco_venda_unitario AS venda_ant,
         a.custo AS custo_novo, ROUND(a.custo * (1 + pg_temp.markup_efetivo(p.categoria_id) / 100), 2) AS venda_nova
    FROM produtos p JOIN cor_atualiza a ON a.sku = p.sku WHERE p.loja_id = loja_padrao()
), hist AS (
  INSERT INTO historico_precos_produto (produto_id, custo_anterior, custo_novo, venda_anterior, venda_nova, motivo)
  SELECT id, custo_ant, custo_novo, venda_ant, venda_nova, 'Tabela Casa do Cortineiro 23/09/26 (09/12/2026)'
    FROM ant WHERE custo_ant IS DISTINCT FROM custo_novo
  RETURNING produto_id
)
UPDATE produtos p SET nome = a.nome, atualizado_em = NOW(),
       custo_unitario = ant.custo_novo,
       preco_venda_unitario = CASE WHEN ant.custo_ant IS DISTINCT FROM ant.custo_novo THEN ant.venda_nova ELSE p.preco_venda_unitario END
  FROM cor_atualiza a JOIN ant ON TRUE
 WHERE p.sku = a.sku AND p.loja_id = loja_padrao() AND ant.id = p.id;

-- 2. Inativar (não apaga): PÇ FECHADA, varões que não são suíços (Cortineiro e Armazém) e acessórios/suportes de varão não suíço.
UPDATE produtos SET ativo = FALSE, atualizado_em = NOW()
 WHERE loja_id = loja_padrao() AND ativo IS DISTINCT FROM FALSE AND sku IN (
  'CORTEC-0009',
  'CORTEC-0035',
  'CORTEC-0037',
  'CORTEC-0044',
  'CORTEC-0046',
  'CORTRI-0007',
  'CORTRI-0008',
  'CORTRI-0009',
  'CORTRI-0010',
  'CORTRI-0011',
  'CORTRI-0012',
  'CORTRI-0013',
  'CORTRI-0014',
  'CORTRI-0015',
  'CORTRI-0016',
  'ARMTRI-0006',
  'ARMTRI-0007',
  'ARMTRI-0008',
  'CORACE-0001',
  'CORACE-0002',
  'CORACE-0003',
  'CORACE-0004',
  'CORACE-0025',
  'CORACE-0026',
  'CORACE-0034',
  'CORACE-0035',
  'CORACE-0036',
  'CORACE-0037',
  'CORACE-0038',
  'CORACE-0039',
  'CORACE-0040',
  'CORACE-0041',
  'CORACE-0042',
  'CORACE-0043',
  'CORACE-0044',
  'CORACE-0045',
  'CORACE-0046',
  'CORACE-0054',
  'CORACE-0055',
  'CORACE-0057',
  'CORACE-0058',
  'CORACE-0061',
  'CORACE-0062',
  'CORACE-0063',
  'CORACE-0064',
  'CORACE-0065',
  'CORACE-0066',
  'CORACE-0067',
  'CORACE-0068',
  'CORACE-0069');

-- 3. Produtos novos (SKU = próximo da sequência da empresa; categoria/fornecedor copiados de um irmão já cadastrado).
DO $$
DECLARE r RECORD; prox INT; base RECORD; custo_ NUMERIC; sku_ TEXT;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('LINHO BORA BORA', 'CRU', 31.5, '{"eh_forro": false, "cores": ["CRU"], "largura_rolo": 3.3}'::jsonb, 'CORTEC'),
    ('LINHO MOREA', 'BRANCO/MARFIM/BEGE', 40.9, '{"eh_forro": false, "cores": ["BRANCO", "MARFIM", "BEGE"], "largura_rolo": 3.0}'::jsonb, 'CORTEC'),
    ('LINHO TELA', NULL, 26.9, '{"eh_forro": false, "cores": [], "largura_a_confirmar": true}'::jsonb, 'CORTEC'),
    ('MEDITERRÂNEO', 'BRANCO/CRU/TRIGO', 29.3, '{"eh_forro": false, "cores": ["BRANCO", "CRU", "TRIGO"], "largura_rolo": 3.0}'::jsonb, 'CORTEC'),
    ('3327 FLAME SUPER - 3,30MT', '01/02/09/22', 48.95, '{"eh_forro": false, "cores": ["01", "02", "09", "22"], "largura_rolo": 3.3, "codigo_fornecedor": "3327"}'::jsonb, 'CORTEC'),
    ('TELA RÚSTICA', 'OFF', 37.25, '{"eh_forro": false, "cores": ["OFF"], "largura_rolo": 3.0}'::jsonb, 'CORTEC'),
    ('BLACKOUT DUPLA FACE ROCCA 100%', 'CINZA/BEGE', 30.9, '{"eh_forro": true, "cores": ["CINZA", "BEGE"], "largura_rolo": 2.8}'::jsonb, 'CORTEC'),
    ('BLACKOUT DECORADO 80%', 'KHAKI', 42.0, '{"eh_forro": true, "cores": ["KHAKI"], "largura_a_confirmar": true}'::jsonb, 'CORTEC'),
    ('FORRO TERGAL VERÃO', 'BRANCO/CRU/CINZA', 29.8, '{"eh_forro": true, "cores": ["BRANCO", "CRU", "CINZA"], "largura_rolo": 3.0}'::jsonb, 'CORTEC'),
    ('LINHO BORDADO', 'BRANCO', 40.85, '{"eh_forro": false, "cores": ["BRANCO"], "largura_a_confirmar": true}'::jsonb, 'CORTEC'),
    ('1645 VOIL SUPER', 'BRANCA / MARFIM', 17.63, '{"eh_forro": false, "cores": ["BRANCA", "MARFIM"], "largura_rolo": 3.0, "codigo_fornecedor": "1645"}'::jsonb, 'CORTEC'),
    ('1858 VOIL FANTASIA', 'BRANCA / MARFIM', 15.84, '{"eh_forro": false, "cores": ["BRANCA", "MARFIM"], "largura_rolo": 3.0, "codigo_fornecedor": "1858"}'::jsonb, 'CORTEC'),
    ('1615 CARRARA', 'BRANCA / MARFIM', 17.95, '{"eh_forro": false, "cores": ["BRANCA", "MARFIM"], "largura_rolo": 3.0, "codigo_fornecedor": "1615"}'::jsonb, 'CORTEC'),
    ('3437 LINHO 113GR', '01/02/09/22', 18.9, '{"eh_forro": false, "cores": ["01", "02", "09", "22"], "largura_rolo": 3.0, "codigo_fornecedor": "3437"}'::jsonb, 'CORTEC'),
    ('FORRO MALHA PESADO', 'BRANCO/MARFIM', 24.95, '{"eh_forro": true, "cores": ["BRANCO", "MARFIM"], "largura_rolo": 3.0}'::jsonb, 'CORTEC'),
    ('FITA PARA PREGA MACHO', 'BRANCA', 3.1, '{}'::jsonb, 'CORACE')
  ) AS v(nome, cor, custo, meta, pref)
  LOOP
    SELECT * INTO base FROM produtos WHERE loja_id = loja_padrao() AND sku = CASE WHEN r.pref = 'CORTEC' THEN 'CORTEC-0001' ELSE 'CORACE-0028' END;
    IF base.id IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM produtos WHERE loja_id = loja_padrao() AND nome = r.nome AND sku LIKE r.pref || '-%') THEN CONTINUE; END IF;
    SELECT COALESCE(MAX(substring(sku FROM '^' || r.pref || '-(\d+)$')::INT), 0) + 1 INTO prox FROM produtos WHERE loja_id = loja_padrao() AND sku ~ ('^' || r.pref || '-\d+$');
    sku_ := r.pref || '-' || lpad(prox::TEXT, 4, '0');
    INSERT INTO produtos (sku, categoria_id, fornecedor_padrao_id, nome, cor_colecao, unidade_medida, custo_unitario, preco_venda_unitario, metadata_tecnica, ativo)
    VALUES (sku_, CASE WHEN r.pref = 'CORACE' THEN 3 ELSE base.categoria_id END, base.fornecedor_padrao_id, r.nome, r.cor,
            CASE WHEN r.pref = 'CORACE' THEN 'ML'::unidade_medida_enum ELSE base.unidade_medida END, r.custo,
            ROUND(r.custo * (1 + pg_temp.markup_efetivo(CASE WHEN r.pref = 'CORACE' THEN 3 ELSE base.categoria_id END) / 100), 2), r.meta, TRUE);
  END LOOP;
END $$;

DROP TABLE IF EXISTS cor_atualiza;
