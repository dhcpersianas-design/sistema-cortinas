-- 0038 - Configuração do PDF da proposta (pedido do Gabriel, 06/12/2026), uma por empresa (loja).
-- Nada muda no sistema atual: cada loja nasce com o layout 'ATUAL' (o PDF de sempre).
-- Na tela "Configurar PDF" o administrador escolhe os layouts novos (EXECUTIVO ou CARTOES), as cores
-- (principal e destaque), o efeito (cor LISA ou DEGRADE) e as letras do selo.
-- Nome, CNPJ e contatos continuam no cadastro da loja (tabela lojas).
CREATE TABLE config_pdf (
  loja_id        UUID PRIMARY KEY REFERENCES lojas(id),
  -- Letras do selo dos layouts novos (ex.: DHC).
  sigla          VARCHAR(6) NOT NULL DEFAULT '',
  layout         VARCHAR(12) NOT NULL DEFAULT 'ATUAL' CHECK (layout IN ('ATUAL', 'EXECUTIVO', 'CARTOES')),
  cor_principal  CHAR(7) NOT NULL DEFAULT '#0E3B43' CHECK (cor_principal ~ '^#[0-9A-F]{6}$'),
  cor_destaque   CHAR(7) NOT NULL DEFAULT '#B8893B' CHECK (cor_destaque ~ '^#[0-9A-F]{6}$'),
  efeito         VARCHAR(8) NOT NULL DEFAULT 'LISO' CHECK (efeito IN ('LISO', 'DEGRADE')),
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO config_pdf (loja_id, sigla)
SELECT l.id, UPPER(LEFT(REGEXP_REPLACE(SPLIT_PART(TRIM(l.nome), ' ', 1), '[^A-Za-z0-9&]', '', 'g'), 6)) FROM lojas l
ON CONFLICT DO NOTHING;
