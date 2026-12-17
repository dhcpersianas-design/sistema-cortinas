-- Reversão da migração 0091 (Social Mídia na API da Gabrielly). Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer,
-- com a versão anterior (0.0.131) já implantada. Perde o modelo e o link do post publicado gravados depois da 0091.
BEGIN;
ALTER TABLE social_postagens DROP COLUMN IF EXISTS modelo, DROP COLUMN IF EXISTS link_publicado;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0091_social_api.sql';
COMMIT;
