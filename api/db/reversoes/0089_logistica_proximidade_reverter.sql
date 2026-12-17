-- Reversão da migração 0089 (Logística da Agenda por proximidade). Só remove tabelas criadas por ela; nenhum dado antigo é tocado.
-- Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer, com a versão 0.0.122 já implantada.
BEGIN;
DROP TABLE IF EXISTS agrupamentos_recusados, rotas_cache, geo_cache, locais_compromisso, logistica_config;
DELETE FROM migracoes_aplicadas WHERE arquivo = '0089_logistica_proximidade.sql';
COMMIT;
