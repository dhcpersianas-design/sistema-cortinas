-- 0025 - Exclusão de orçamentos (Gabriel, 30/11/2026).
-- - Perdido COM motivo: quem vê o orçamento pode excluir.
-- - Virou pedido: só o ADMIN, com a senha de exclusão (variável SENHA_EXCLUSAO_PEDIDO).
-- - Sem atualização há 6 meses e sem pedido: o servidor exclui sozinho (ORCAMENTOS_EXCLUIR_APOS_MESES).
-- O orçamento some de verdade (todas as versões). Fica só este registro, para saber o que saiu,
-- quando e por quê (o conteúdo completo continua nos backups diários).

CREATE TABLE orcamentos_excluidos (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id         UUID NOT NULL REFERENCES lojas(id),
  grupo_id        UUID NOT NULL,          -- sem FK: o orçamento não existe mais
  codigo          VARCHAR(30) NOT NULL,
  versoes         INT NOT NULL,
  status          VARCHAR(30) NOT NULL,   -- status da versão mais nova
  cliente_nome    VARCHAR(200),
  vendedor_nome   VARCHAR(150),
  valor_total     NUMERIC(12,2),
  motivo_perda    VARCHAR(120),
  pedido_numero   VARCHAR(30),            -- quando o ADMIN excluiu um pedido junto
  motivo          VARCHAR(20) NOT NULL CHECK (motivo IN ('PERDIDO', 'PEDIDO_ADMIN', 'SEM_ATUALIZACAO')),
  excluido_por_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,  -- vazio = rotina automática
  excluido_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_orcamentos_excluidos_loja ON orcamentos_excluidos (loja_id, excluido_em DESC);

-- A rotina procura grupos parados há meses: índice por grupo e data.
CREATE INDEX IF NOT EXISTS idx_orcamentos_grupo_atualizado ON orcamentos (grupo_id, atualizado_em);
