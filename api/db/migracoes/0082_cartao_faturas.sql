-- 0082 - Financeiro, etapa 3 (Gabriel, 16/12/2026): compras no cartão de crédito, parcelas e faturas.
-- Tudo por empresa (loja_id). A parcela é a despesa do DRE; a fatura é só o lançamento em A pagar (fora do DRE),
-- então pagar a fatura baixa o caixa sem criar despesa nova.

-- Origem nova nos lançamentos: FATURA_CARTAO (total da fatura em A pagar).
ALTER TABLE lancamentos_financeiros DROP CONSTRAINT IF EXISTS lancamentos_financeiros_origem_check;
ALTER TABLE lancamentos_financeiros ADD CONSTRAINT lancamentos_financeiros_origem_check CHECK (origem IN (
  'SINAL', 'SALDO', 'ADITIVO', 'RECEBIDO', 'CARTAO', 'ORDEM_COMPRA', 'INSTALACAO',
  'COMISSAO', 'DEVOLUCAO', 'RECORRENTE', 'MANUAL', 'TERCEIRIZADO', 'FATURA_CARTAO'));

-- Conta técnica 5.08 por empresa: o lançamento da fatura usa ela, mas fica FORA do DRE (a despesa é a parcela).
INSERT INTO plano_contas (loja_id, codigo, nome, grupo_dre)
  SELECT l.id, '5.08', 'Pagamento de fatura de cartao (nao entra no DRE)', 'DESPESA_FIXA' FROM lojas l
ON CONFLICT (loja_id, codigo) DO NOTHING;

-- Fatura do cartão por mês de vencimento (referencia = dia 1 do mês do vencimento).
CREATE TABLE IF NOT EXISTS cartao_faturas (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  cartao_id     UUID NOT NULL REFERENCES contas_financeiras(id),
  referencia    DATE NOT NULL,
  fechamento    DATE,
  vencimento    DATE NOT NULL,
  unica         BOOLEAN NOT NULL DEFAULT FALSE,
  lancamento_id UUID REFERENCES lancamentos_financeiros(id) ON DELETE SET NULL,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (cartao_id, referencia)
);
CREATE INDEX IF NOT EXISTS idx_cartao_faturas_loja ON cartao_faturas (loja_id, vencimento);

-- Compra no cartão (um registro por compra; as parcelas ficam em cartao_itens).
CREATE TABLE IF NOT EXISTS cartao_compras (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  cartao_id     UUID NOT NULL REFERENCES contas_financeiras(id),
  descricao     VARCHAR(200) NOT NULL,
  plano_conta_id INT NOT NULL REFERENCES plano_contas(id),
  valor_total   NUMERIC(12,2) NOT NULL CHECK (valor_total > 0),
  parcelas      INT NOT NULL CHECK (parcelas BETWEEN 1 AND 48),
  data_compra   DATE NOT NULL,
  observacoes   TEXT,
  criado_por_id UUID REFERENCES usuarios(id),
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cartao_compras_loja ON cartao_compras (loja_id, cartao_id);

-- Parcela (ou valor único de fatura sem detalhe): é a despesa que entra no DRE, na categoria dela.
CREATE TABLE IF NOT EXISTS cartao_itens (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id        UUID NOT NULL REFERENCES lojas(id),
  fatura_id      UUID NOT NULL REFERENCES cartao_faturas(id) ON DELETE CASCADE,
  compra_id      UUID REFERENCES cartao_compras(id) ON DELETE CASCADE,
  numero         INT NOT NULL DEFAULT 1,
  total_parcelas INT NOT NULL DEFAULT 1,
  descricao      VARCHAR(200) NOT NULL,
  plano_conta_id INT NOT NULL REFERENCES plano_contas(id),
  valor          NUMERIC(12,2) NOT NULL CHECK (valor > 0),
  competencia    DATE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cartao_itens_fatura ON cartao_itens (fatura_id);
CREATE INDEX IF NOT EXISTS idx_cartao_itens_compra ON cartao_itens (compra_id);
