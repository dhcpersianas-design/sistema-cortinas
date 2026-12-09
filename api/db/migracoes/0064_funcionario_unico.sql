-- Só dois tipos de conta (Gabriel, 09/12/2026): Presidente (ADMIN) e UM funcionário (MASTER_VENDAS, mostrado como "Funcionário").
-- Quem era Gerente Geral passa a Funcionário (continua ativo; nada é apagado). O cargo GERENTE segue no enum, aposentado.
UPDATE usuarios SET perfil = 'MASTER_VENDAS' WHERE perfil = 'GERENTE';
