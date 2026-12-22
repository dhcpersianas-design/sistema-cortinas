-- 0099 - Foto do produto do catálogo (Gabriel, 22/12/2026): uma foto por produto, guardada no banco
-- (JPEG reduzido pelo navegador), isolada por empresa. Só acrescenta uma tabela; nada existente é alterado.
-- Reversão: api/db/reversoes/0099_produto_fotos_reverter.sql
CREATE TABLE produto_fotos (
  produto_id    UUID PRIMARY KEY REFERENCES produtos(id) ON DELETE CASCADE,
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  tipo          VARCHAR(20) NOT NULL,
  dados         BYTEA NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_produto_fotos_loja ON produto_fotos (loja_id);
