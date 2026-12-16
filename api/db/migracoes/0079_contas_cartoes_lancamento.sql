-- 0079 - Financeiro, etapa 1 (Gabriel, 16/12/2026): contas bancárias e cartões + lançamento mais completo.
-- Tudo por empresa (loja_id). Contas fixas e faturas de cartão entram nas próximas etapas, já usando estas colunas.

-- CARTÃO DE CRÉDITO como tipo de conta: fechamento, vencimento e limite (opcionais). Cartão é dívida: fica fora do "Caixa e banco".
ALTER TABLE contas_financeiras
  ADD COLUMN IF NOT EXISTS dia_fechamento  INT CHECK (dia_fechamento BETWEEN 1 AND 31),
  ADD COLUMN IF NOT EXISTS dia_vencimento  INT CHECK (dia_vencimento BETWEEN 1 AND 31),
  ADD COLUMN IF NOT EXISTS limite          NUMERIC(12,2) CHECK (limite IS NULL OR limite >= 0);

-- LANÇAMENTO: valor original preservado quando a baixa tem juros/desconto (valor_bruto passa a ser o efetivamente pago).
ALTER TABLE lancamentos_financeiros
  ADD COLUMN IF NOT EXISTS valor_original NUMERIC(12,2);

-- ANEXOS (boleto, fatura, comprovante) do lançamento. Isolados por empresa.
CREATE TABLE IF NOT EXISTS lancamento_anexos (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  lancamento_id UUID NOT NULL REFERENCES lancamentos_financeiros(id) ON DELETE CASCADE,
  nome          VARCHAR(150) NOT NULL,
  mime          VARCHAR(60) NOT NULL,
  tamanho       INT NOT NULL,
  conteudo      BYTEA NOT NULL,
  criado_por_id UUID REFERENCES usuarios(id),
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lanc_anexos ON lancamento_anexos (lancamento_id);
