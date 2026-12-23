-- Reversão da migração 0101 (cargo Presencial). Faça backup antes. Não há o que apagar: o valor PRESENCIAL do tipo de cargo
-- fica sem uso e é inofensivo. Para desativar o cargo, passe os usuários dele para outro cargo (tela Equipe) e implante a versão anterior.
BEGIN;
-- (nenhuma alteração de dados)
COMMIT;
