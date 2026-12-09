-- Cargo "Master Vendas" (Gabriel, 09/12/2026): um nível abaixo do Administrador. Faz o dia a dia de vendas, mas não altera cadastros.
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'MASTER_VENDAS';
