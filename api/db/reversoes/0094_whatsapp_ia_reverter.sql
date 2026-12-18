-- Reversão da migração 0094 (Atendimento WhatsApp com IA, base). Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer,
-- com a versão anterior (0.0.135) já implantada. APAGA as conversas, mensagens (e mídias), o log do robô, o uso e a configuração do WhatsApp.
-- Nenhuma outra tabela é tocada.
BEGIN;
DROP TABLE IF EXISTS wa_uso;
DROP TABLE IF EXISTS wa_sugestoes;
DROP TABLE IF EXISTS wa_acoes_robo;
DROP TABLE IF EXISTS wa_mensagens;
DROP TABLE IF EXISTS wa_conversas;
DROP TABLE IF EXISTS wa_config;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0094_whatsapp_ia.sql';
COMMIT;
