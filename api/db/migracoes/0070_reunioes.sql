-- 0070 - Reuniões na agenda única (Gabriel, 11/12/2026): a agenda passa a mostrar visitas de medição,
-- instalações e reuniões numa tela só. Reunião é compromisso interno ou com cliente (cliente opcional).
-- Não mexe em medições nem pedidos.
CREATE TABLE reunioes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id             UUID NOT NULL REFERENCES lojas(id),
  titulo              VARCHAR(120) NOT NULL,
  cliente_id          UUID REFERENCES clientes(id),            -- opcional
  responsavel_id      UUID NOT NULL REFERENCES usuarios(id),   -- de quem é o compromisso
  data_inicio         TIMESTAMPTZ NOT NULL,
  duracao_horas       NUMERIC(4,1),
  local               VARCHAR(200),
  observacoes         TEXT,
  status              VARCHAR(12) NOT NULL DEFAULT 'AGENDADA' CHECK (status IN ('AGENDADA', 'REALIZADA', 'CANCELADA')),
  cancelada_em        TIMESTAMPTZ,
  motivo_cancelamento VARCHAR(200),
  criado_por_id       UUID REFERENCES usuarios(id),
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_reunioes_data ON reunioes (loja_id, data_inicio);
CREATE INDEX idx_reunioes_resp ON reunioes (responsavel_id, data_inicio);
