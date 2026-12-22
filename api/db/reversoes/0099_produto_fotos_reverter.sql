-- Reversão da migração 0099 (foto do produto). Faça backup antes e rode manualmente (psql) SOMENTE se precisar
-- desfazer, com a versão anterior já implantada. Só as fotos somem; nenhum produto é alterado.
BEGIN;
DROP INDEX IF EXISTS idx_produto_fotos_loja;
DROP TABLE IF EXISTS produto_fotos;
COMMIT;
