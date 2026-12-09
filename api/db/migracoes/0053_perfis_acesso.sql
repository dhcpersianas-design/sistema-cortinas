-- Novos perfis de acesso (08/12/2026). VENDEDOR passa a se chamar "Vendas" só na tela; o valor no banco não muda.
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'GERENTE';
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'FINANCEIRO';
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'AUXILIAR';
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'AGENDA';
