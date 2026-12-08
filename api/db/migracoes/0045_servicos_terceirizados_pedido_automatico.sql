-- 0045 - Serviços terceirizados: número do pedido automático (Gabriel, 08/12/2026).
-- Sempre o último criado + 1, com 4 dígitos (0001, 0002...), por empresa. Os registros existentes são numerados
-- pela ordem de criação (o primeiro, da Nair, vira 0001) sem perder nenhum dado.
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS numero_pedido integer;

UPDATE servicos_terceirizados s SET numero_pedido = x.rn, pedido = lpad(x.rn::text, 4, '0')
FROM (SELECT id, row_number() OVER (PARTITION BY loja_id ORDER BY criado_em, id) AS rn FROM servicos_terceirizados) x
WHERE s.id = x.id AND s.numero_pedido IS NULL;

CREATE TABLE IF NOT EXISTS servicos_terceirizados_contador (
  loja_id uuid PRIMARY KEY REFERENCES lojas(id) ON DELETE CASCADE,
  ultimo  integer NOT NULL DEFAULT 0
);
INSERT INTO servicos_terceirizados_contador (loja_id, ultimo)
SELECT loja_id, MAX(numero_pedido) FROM servicos_terceirizados GROUP BY loja_id
ON CONFLICT (loja_id) DO UPDATE SET ultimo = GREATEST(servicos_terceirizados_contador.ultimo, EXCLUDED.ultimo);

ALTER TABLE servicos_terceirizados ALTER COLUMN numero_pedido SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS servicos_terceirizados_loja_pedido ON servicos_terceirizados (loja_id, numero_pedido);
