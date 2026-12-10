-- 0067 - Contagem do código ORC-AAAA-NNNN recomeça em 0001 a cada ano (por empresa). Orçamentos existentes não mudam.
CREATE TABLE IF NOT EXISTS contadores_orcamento_ano (
  loja_id uuid NOT NULL REFERENCES lojas(id) ON DELETE CASCADE,
  ano     integer NOT NULL,
  ultimo  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (loja_id, ano)
);

-- Continua de onde a sequência única parou (somente ano corrente; anos anteriores não geram mais números).
INSERT INTO contadores_orcamento_ano (loja_id, ano, ultimo)
SELECT loja_padrao(), EXTRACT(YEAR FROM CURRENT_DATE)::int,
       GREATEST((SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM orcamento_numero_seq), 0)
ON CONFLICT DO NOTHING;
