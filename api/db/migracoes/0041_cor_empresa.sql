-- 0041 - Cor do sistema por empresa. Empresa nova nasce branco + cinza escuro; a empresa original (DHC) mantém o visual areia/laranja (modo DHC).
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS cor_modo text NOT NULL DEFAULT 'PERSONALIZADA' CHECK (cor_modo IN ('DHC', 'PERSONALIZADA'));
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS cor_fundo text NOT NULL DEFAULT '#ffffff' CHECK (cor_fundo ~ '^#[0-9a-f]{6}$');
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS cor_destaque text NOT NULL DEFAULT '#374151' CHECK (cor_destaque ~ '^#[0-9a-f]{6}$');
UPDATE lojas SET cor_modo = 'DHC', cor_fundo = '#f4efe6', cor_destaque = '#ec5242' WHERE id = loja_padrao();
