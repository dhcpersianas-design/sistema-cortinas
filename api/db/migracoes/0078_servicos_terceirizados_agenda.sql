-- 0078 - Serviços terceirizados na Agenda (Gabriel, 16/12/2026): hora, duração, responsável e observações.
-- A Agenda lê o próprio serviço (vínculo real, sem cópia). Hora é opcional: sem hora o serviço aparece na faixa "Sem hora definida" do dia.
-- Não altera nenhum valor, data nem baixa existente (colunas novas ficam vazias nos serviços antigos).
ALTER TABLE servicos_terceirizados
  ADD COLUMN IF NOT EXISTS hora_inicio time,
  ADD COLUMN IF NOT EXISTS duracao_horas numeric(4,1),
  ADD COLUMN IF NOT EXISTS responsavel_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS observacoes text,
  ADD COLUMN IF NOT EXISTS criado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS atualizado_por_id uuid REFERENCES usuarios(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS servicos_terceirizados_resp ON servicos_terceirizados (loja_id, responsavel_id, data_servico);
