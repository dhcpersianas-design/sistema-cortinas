-- 0087 - Período do serviço terceirizado (Gabriel, 16/12/2026): Manhã, Tarde ou Dia todo, além de hora e duração.
-- Coluna nova e opcional; não altera nenhum valor, data nem baixa existente (serviços antigos ficam sem período).
-- Reversão: ALTER TABLE servicos_terceirizados DROP COLUMN periodo;
ALTER TABLE servicos_terceirizados
  ADD COLUMN IF NOT EXISTS periodo text CHECK (periodo IS NULL OR periodo IN ('MANHA', 'TARDE', 'DIA_TODO'));
