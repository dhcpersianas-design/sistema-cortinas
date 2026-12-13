-- 0073 - Ícone do app (PWA) por empresa (Gabriel, 13/12/2026). Sem ícone = padrão do sistema (DEV).
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS app_icone512 bytea;
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS app_icone192 bytea;
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS app_icone_versao integer NOT NULL DEFAULT 0;
