-- 0077 - Serviços terceirizados: baixa (recebimento) que vira receita no Financeiro (Gabriel, 16/12/2026).
-- Status A_RECEBER -> RECEBIDO com data e usuário da baixa; cada serviço tem no máximo UM lançamento (lancamento_id),
-- então a baixa não duplica e o estorno remove a receita gerada.
ALTER TABLE servicos_terceirizados
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'A_RECEBER' CHECK (status IN ('A_RECEBER', 'RECEBIDO')),
  ADD COLUMN IF NOT EXISTS data_recebimento date,
  ADD COLUMN IF NOT EXISTS baixado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS baixado_em timestamptz,
  ADD COLUMN IF NOT EXISTS lancamento_id uuid REFERENCES lancamentos_financeiros(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS servicos_terceirizados_status ON servicos_terceirizados (loja_id, status, data_recebimento);

-- Origem nova nos lançamentos: TERCEIRIZADO.
ALTER TABLE lancamentos_financeiros DROP CONSTRAINT IF EXISTS lancamentos_financeiros_origem_check;
ALTER TABLE lancamentos_financeiros ADD CONSTRAINT lancamentos_financeiros_origem_check CHECK (origem IN (
  'SINAL', 'SALDO', 'ADITIVO', 'RECEBIDO', 'CARTAO', 'ORDEM_COMPRA', 'INSTALACAO',
  'COMISSAO', 'DEVOLUCAO', 'RECORRENTE', 'MANUAL', 'TERCEIRIZADO'));

-- Conta de receita 1.05 em cada empresa (empresas novas copiam o plano de contas da origem).
INSERT INTO plano_contas (loja_id, codigo, nome, grupo_dre)
  SELECT l.id, '1.05', 'Servicos Terceirizados (instalacoes para outra empresa)', 'RECEITA' FROM lojas l
ON CONFLICT (loja_id, codigo) DO NOTHING;
