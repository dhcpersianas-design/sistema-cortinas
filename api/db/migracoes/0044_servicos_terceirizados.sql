-- 0044 - Serviços terceirizados: instalações de persianas prestadas a OUTRA empresa (Gabriel, 08/12/2026).
-- Módulo independente: não liga com orçamentos, pedidos, markup nem financeiro. Por empresa (loja_id).
CREATE TABLE IF NOT EXISTS servicos_terceirizados (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       uuid NOT NULL REFERENCES lojas(id) ON DELETE CASCADE,
  data_servico  date NOT NULL,
  cliente       text NOT NULL,
  pedido        text NOT NULL,
  endereco      text NOT NULL,
  numero        text NOT NULL,
  produto       text NOT NULL,
  quantidade    integer NOT NULL CHECK (quantidade > 0),
  total_receber numeric(12,2) NOT NULL CHECK (total_receber >= 0),
  criado_em     timestamptz NOT NULL DEFAULT NOW(),
  atualizado_em timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS servicos_terceirizados_loja_data ON servicos_terceirizados (loja_id, data_servico);
