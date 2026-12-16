-- 0083 - Alertas de vencimento (Gabriel, 16/12/2026): aviso do Sistema no chat para conta a pagar perto do vencimento.
-- Uma linha por lançamento e tipo (D2 = vence em até 2 dias; VENCIDA = passou do vencimento sem baixa): é a trava
-- que impede repetir o aviso todo dia. Por empresa (loja_id). Reversão: DROP TABLE alertas_vencimento (só perde o histórico de avisos).
CREATE TABLE IF NOT EXISTS alertas_vencimento (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  lancamento_id UUID NOT NULL REFERENCES lancamentos_financeiros(id) ON DELETE CASCADE,
  tipo          VARCHAR(10) NOT NULL CHECK (tipo IN ('D2', 'VENCIDA')),
  mensagem_ids  TEXT[] NOT NULL DEFAULT '{}',
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lancamento_id, tipo)
);
CREATE INDEX IF NOT EXISTS idx_alertas_vencimento_loja ON alertas_vencimento (loja_id);
