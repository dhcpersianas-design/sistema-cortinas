-- 0024 - Tela inicial do jeito de cada usuário (pedido do Gabriel, 30/11/2026).
-- Guarda, por usuário, os menus favoritos (na ordem escolhida) e a ordem dos demais menus.
-- Formato: {"favoritos": ["orcamentos", ...], "ordem": ["clientes", ...], "atualizadoEm": "<ISO>"}
-- O aparelho também guarda uma cópia (funciona sem internet); vale a mais recente.
--
-- Combustível (PR #38) saiu do sistema nesta versão. As tabelas combustivel_config,
-- distancias_cache e viagens_combustivel ficam no banco, sem uso, para não apagar dados.
ALTER TABLE usuarios ADD COLUMN preferencias_menu JSONB;
