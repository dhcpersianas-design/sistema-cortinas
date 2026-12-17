-- 0091 - Social Mídia na API da Gabrielly, Gabriel, 17/12/2026 (aprovada no plano).
-- Duas colunas NOVAS em social_postagens, com padrão: nenhum dado existente é apagado ou reescrito.
--   modelo: nome do modelo/template do criativo (texto livre, ex.: "Antes e depois").
--   link_publicado: link do post já publicado (https).
-- Reversão pronta: api/db/reversoes/0091_social_api_reverter.sql
ALTER TABLE social_postagens ADD COLUMN IF NOT EXISTS modelo VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE social_postagens ADD COLUMN IF NOT EXISTS link_publicado VARCHAR(500);
