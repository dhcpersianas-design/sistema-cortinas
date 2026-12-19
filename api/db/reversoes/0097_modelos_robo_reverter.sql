-- Reversão da migração 0097 (campos do robô nos modelos prontos). Faça backup antes e rode manualmente
-- (psql) SOMENTE se precisar desfazer, com a versão anterior já implantada. Nenhum modelo, preço ou
-- orçamento é afetado: só as colunas novas (todas vazias ou falsas até alguém preencher) somem.
BEGIN;
DROP INDEX IF EXISTS modelos_persiana_codigo_robo;
DROP INDEX IF EXISTS modelos_cortina_codigo_robo;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS motorizavel;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS area_max_robo_m2;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS alt_max_robo_m;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS alt_min_robo_m;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS larg_max_robo_m;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS larg_min_robo_m;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS liberado_robo;
ALTER TABLE modelos_persiana DROP COLUMN IF EXISTS codigo_robo;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS folga_altura_m;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS folga_largura_m;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS alt_max_robo_m;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS alt_min_robo_m;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS larg_max_robo_m;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS larg_min_robo_m;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS liberado_robo;
ALTER TABLE modelos_cortina DROP COLUMN IF EXISTS codigo_robo;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0097_modelos_robo.sql';
COMMIT;
