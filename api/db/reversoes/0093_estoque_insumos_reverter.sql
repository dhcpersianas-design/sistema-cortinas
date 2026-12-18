-- Reversão da migração 0093 (Estoque de insumos). Faça backup antes e rode manualmente (psql) SOMENTE se precisar desfazer,
-- com a versão anterior (0.0.134) já implantada. APAGA o estoque e o log de movimentos; as compras já lançadas no
-- Financeiro (origem ESTOQUE) viram lançamentos MANUAL e a conta 3.06 só some se não tiver lançamento.
BEGIN;
UPDATE lancamentos_financeiros SET origem = 'MANUAL' WHERE origem = 'ESTOQUE';
ALTER TABLE lancamentos_financeiros DROP CONSTRAINT IF EXISTS lancamentos_financeiros_origem_check;
ALTER TABLE lancamentos_financeiros ADD CONSTRAINT lancamentos_financeiros_origem_check CHECK (origem IN (
  'SINAL', 'SALDO', 'ADITIVO', 'RECEBIDO', 'CARTAO', 'ORDEM_COMPRA', 'INSTALACAO',
  'COMISSAO', 'DEVOLUCAO', 'RECORRENTE', 'MANUAL', 'TERCEIRIZADO', 'FATURA_CARTAO'));
ALTER TABLE ordem_compra_itens DROP COLUMN IF EXISTS estoque;
DROP TABLE IF EXISTS estoque_movimentos;
DROP TABLE IF EXISTS estoque_itens;
DELETE FROM plano_contas pc WHERE pc.codigo = '3.06'
  AND NOT EXISTS (SELECT 1 FROM lancamentos_financeiros l WHERE l.plano_conta_id = pc.id);
DELETE FROM migracoes_aplicadas WHERE arquivo = '0093_estoque_insumos.sql';
COMMIT;
