-- Só dois cargos (Gabriel, 09/12/2026): Administrador (Presidente) e Gerente Geral.
-- Quem tinha Vendas, Financeiro, Auxiliar, Agenda ou Social Mídia fica INATIVO (não entra mais; histórico preservado, nada é apagado).
-- Para voltar a usar a pessoa, o Presidente reativa na Equipe escolhendo Gerente Geral.
UPDATE usuarios SET ativo = false WHERE perfil NOT IN ('ADMIN', 'GERENTE') AND ativo = true;
DELETE FROM sessoes WHERE usuario_id IN (SELECT id FROM usuarios WHERE perfil NOT IN ('ADMIN', 'GERENTE'));
