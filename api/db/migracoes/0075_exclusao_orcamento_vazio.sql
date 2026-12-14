-- Rascunho que ficou sem itens (incluiu um produto e removeu) pode ser descartado sem motivo de perda.
ALTER TABLE orcamentos_excluidos DROP CONSTRAINT IF EXISTS orcamentos_excluidos_motivo_check;
ALTER TABLE orcamentos_excluidos ADD CONSTRAINT orcamentos_excluidos_motivo_check
  CHECK (motivo IN ('PERDIDO', 'PEDIDO_ADMIN', 'SEM_ATUALIZACAO', 'VAZIO'));
