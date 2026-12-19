-- 0095 - Remove o Modo Auditoria (senha provisória) por completo (Gabriel, 19/12/2026).
-- Reversão (colunas vazias, sem dados úteis): ALTER TABLE lojas ADD COLUMN segredo_modelos text; ALTER TABLE usuarios ADD COLUMN auditoria_ate timestamptz;
ALTER TABLE lojas DROP COLUMN IF EXISTS segredo_modelos;
ALTER TABLE usuarios DROP COLUMN IF EXISTS auditoria_ate;
