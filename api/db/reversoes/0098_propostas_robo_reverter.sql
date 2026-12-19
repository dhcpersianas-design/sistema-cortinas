-- Reversão da migração 0098 (propostas do robô). Faça backup antes e rode manualmente (psql) SOMENTE
-- se precisar desfazer, com a versão anterior já implantada. Nenhum orçamento, mensagem ou conversa é
-- apagado: só a tabela de controle da proposta do robô e a coluna do modo somem.
BEGIN;
DROP INDEX IF EXISTS idx_wa_propostas_robo_loja_dia;
DROP INDEX IF EXISTS idx_wa_propostas_robo_conversa;
DROP INDEX IF EXISTS idx_wa_propostas_robo_pendentes;
DROP TABLE IF EXISTS wa_propostas_robo;
ALTER TABLE wa_config DROP COLUMN IF EXISTS modo_proposta_robo;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0098_propostas_robo.sql';
COMMIT;
