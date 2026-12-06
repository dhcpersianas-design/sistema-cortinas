-- 0043 - Numeração separada por empresa. A empresa original (DHC) mantém ORC-AAAA-NNNN / PED / OC / MED com as sequências de sempre.
-- Empresa com codigo_numeracao (ex.: 062006) numera ORC-062006.1, ORC-062006.2... e idem PED-, OC- e MED-, cada tipo começando em 1.
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS codigo_numeracao text;
ALTER TABLE lojas ADD CONSTRAINT lojas_codigo_numeracao_formato CHECK (codigo_numeracao IS NULL OR codigo_numeracao ~ '^[0-9A-Za-z]{2,12}$');
CREATE UNIQUE INDEX IF NOT EXISTS lojas_codigo_numeracao_key ON lojas (codigo_numeracao) WHERE codigo_numeracao IS NOT NULL;

CREATE TABLE IF NOT EXISTS contadores_numeracao (
  loja_id uuid NOT NULL REFERENCES lojas(id) ON DELETE CASCADE,
  tipo    text NOT NULL CHECK (tipo IN ('ORC', 'PED', 'OC', 'MED')),
  ultimo  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (loja_id, tipo)
);

-- A 2ª empresa (a única além da original) já nasce com 062006. Com mais de duas, o administrador define em Empresas.
UPDATE lojas SET codigo_numeracao = '062006'
 WHERE id <> loja_padrao() AND codigo_numeracao IS NULL AND (SELECT COUNT(*) FROM lojas) = 2;
