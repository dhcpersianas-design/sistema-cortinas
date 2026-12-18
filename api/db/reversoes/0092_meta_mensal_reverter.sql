-- Reversão da migração 0092 (Meta do mês). Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer,
-- com a versão anterior (0.0.133) já implantada. Só remove contas 1.06/1.07 SEM lançamentos e as metas cadastradas.
BEGIN;
DELETE FROM parametros_sistema WHERE chave = 'META_MENSAL_LIQUIDA';
DELETE FROM plano_contas pc WHERE pc.codigo IN ('1.06', '1.07')
  AND NOT EXISTS (SELECT 1 FROM lancamentos_financeiros l WHERE l.plano_conta_id = pc.id);
DELETE FROM migracoes_aplicadas WHERE arquivo = '0092_meta_mensal.sql';
COMMIT;
