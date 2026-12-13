-- 0074 - Senha provisória de 6 dígitos e Modo Auditoria do Funcionário (Gabriel, 13/12/2026).
-- Segredo do código por empresa (gerado no servidor na primeira vez; nunca vai para a tela).
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS segredo_modelos text;
-- Modo Auditoria ativo até este horário: o Funcionário que digita o código certo assume o Modo Auditoria por 5 minutos.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS auditoria_ate timestamptz;
