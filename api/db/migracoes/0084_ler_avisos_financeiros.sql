-- 0084 - Permissão por usuário de LEITURA do canal #Financeiro do chat (Gabriel, 16/12/2026).
-- Só adiciona a coluna (padrão desligado para todos); não altera nenhum dado existente.
-- Reversão: ALTER TABLE usuarios DROP COLUMN ler_avisos_financeiros;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ler_avisos_financeiros BOOLEAN NOT NULL DEFAULT FALSE;
