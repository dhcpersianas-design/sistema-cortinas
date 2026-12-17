-- Reversão da migração 0090 (API da Gabrielly). Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer,
-- com a versão anterior (0.0.123) já implantada. Serviços já CANCELADOS pela API voltam a aparecer como A receber: confira antes.
BEGIN;
DROP TABLE IF EXISTS api_idempotencia, api_tokens;
ALTER TABLE servicos_terceirizados DROP COLUMN IF EXISTS situacao, DROP COLUMN IF EXISTS concluido_em, DROP COLUMN IF EXISTS concluido_por_id,
  DROP COLUMN IF EXISTS cancelado_em, DROP COLUMN IF EXISTS cancelado_por_id, DROP COLUMN IF EXISTS motivo_cancelamento;
ALTER TABLE reunioes DROP COLUMN IF EXISTS tipo;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0090_api_gabrielly.sql';
COMMIT;
