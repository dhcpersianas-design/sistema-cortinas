-- Aprovação de modelos prontos (Gabriel, 09/12/2026): o Master Vendas cria o modelo, mas ele só pode ser USADO depois que o administrador aprova.
-- Modelos que já existem ficam APROVADOS (padrão), nada muda para eles.
ALTER TABLE modelos_cortina
  ADD COLUMN IF NOT EXISTS aprovacao varchar(12) NOT NULL DEFAULT 'APROVADO' CHECK (aprovacao IN ('APROVADO', 'PENDENTE')),
  ADD COLUMN IF NOT EXISTS criado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS aprovado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS aprovado_em timestamptz;
ALTER TABLE modelos_persiana
  ADD COLUMN IF NOT EXISTS aprovacao varchar(12) NOT NULL DEFAULT 'APROVADO' CHECK (aprovacao IN ('APROVADO', 'PENDENTE')),
  ADD COLUMN IF NOT EXISTS criado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS aprovado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS aprovado_em timestamptz;
