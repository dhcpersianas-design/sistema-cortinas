-- 0046 - Tabela de instalação (serviços terceirizados): Produto | Valor Unidade, por empresa (Gabriel, 08/12/2026).
-- Independente do motor, do catálogo e da tabela INS.
CREATE TABLE IF NOT EXISTS tabela_instalacao_terceirizada (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       uuid NOT NULL REFERENCES lojas(id) ON DELETE CASCADE,
  produto       text NOT NULL,
  valor_unidade numeric(12,2) NOT NULL CHECK (valor_unidade >= 0),
  criado_em     timestamptz NOT NULL DEFAULT NOW(),
  atualizado_em timestamptz NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS tabela_inst_terc_produto ON tabela_instalacao_terceirizada (loja_id, lower(produto));
