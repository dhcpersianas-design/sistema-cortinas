-- Reversão da migração 0100 (atalhos de teclado). Faça backup antes e rode manualmente (psql) SOMENTE se precisar
-- desfazer, com a versão anterior já implantada. Só as teclas personalizadas somem; os atalhos voltam ao padrão.
BEGIN;
ALTER TABLE lojas DROP COLUMN IF EXISTS atalhos_teclado;
COMMIT;
