-- 0072 - Botão flutuante "Muse" (Gabriel, 13/12/2026): foto do agente e link por empresa. Nada é apagado.
ALTER TABLE lojas
  ADD COLUMN IF NOT EXISTS muse_foto_dados BYTEA,
  ADD COLUMN IF NOT EXISTS muse_foto_tipo TEXT,
  ADD COLUMN IF NOT EXISTS muse_foto_atualizado_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS muse_url TEXT;
