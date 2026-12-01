-- 0031 - Cores do produto (Gabriel, 01/12/2026).
-- O campo "Coleção / cor" passa a aceitar a lista de cores da coleção separada por vírgula ou
-- ponto e vírgula (BRANCO;BEGE;PALHA...). Cada cor é uma opção do MESMO produto/SKU, com alerta
-- próprio (em falta / fora de linha) guardado em metadata_tecnica.cores. Ver motor-calculo/src/cores.ts.
-- 80 caracteres não cabem uma coleção inteira: passa para 2000.
-- Nenhum dado é alterado: a lista de cores só é montada quando o produto é salvo de novo (tela ou planilha).
ALTER TABLE produtos DROP COLUMN nome_busca;
ALTER TABLE produtos ALTER COLUMN cor_colecao TYPE VARCHAR(2000);
ALTER TABLE produtos
  ADD COLUMN nome_busca TEXT GENERATED ALWAYS AS (f_busca(sku || ' ' || nome || ' ' || COALESCE(cor_colecao, ''))) STORED;
