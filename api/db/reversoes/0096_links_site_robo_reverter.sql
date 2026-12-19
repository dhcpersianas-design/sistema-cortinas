-- Reversão da migração 0096 (Robô do WhatsApp envia o site como portfólio). Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer,
-- com a versão anterior (0.0.150) já implantada. APAGA o cadastro de links, o log de envios de link e o estado do recurso.
-- As conversas e mensagens ficam; só perdem as colunas novas (numero_meta_id, link_url, link_chave).
BEGIN;
DROP TABLE IF EXISTS wa_links_envios;
DROP TABLE IF EXISTS wa_links_site;
ALTER TABLE wa_mensagens DROP COLUMN IF EXISTS link_chave;
ALTER TABLE wa_mensagens DROP COLUMN IF EXISTS link_url;
ALTER TABLE wa_conversas DROP COLUMN IF EXISTS numero_meta_id;
ALTER TABLE wa_config DROP COLUMN IF EXISTS links_dominio_teste;
ALTER TABLE wa_config DROP COLUMN IF EXISTS links_dominio_oficial;
ALTER TABLE wa_config DROP COLUMN IF EXISTS links_estado;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0096_links_site_robo.sql';
COMMIT;
