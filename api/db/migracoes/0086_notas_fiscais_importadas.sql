-- 0086 - Importação de nota fiscal (XML) para consulta, vinculada a pedido/cliente (Gabriel, 16/12/2026). SÓ ADITIVA: tabela nova.
-- Não altera nem apaga nenhum dado. Reversão (se preciso): DROP TABLE notas_fiscais_importadas;
CREATE TABLE IF NOT EXISTS notas_fiscais_importadas (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id            uuid NOT NULL REFERENCES lojas(id),
  pedido_id          uuid REFERENCES pedidos(id) ON DELETE SET NULL,
  cliente_id         uuid REFERENCES clientes(id) ON DELETE SET NULL,
  tipo               varchar(8) NOT NULL,            -- NFE ou NFSE
  chave              varchar(60) NOT NULL,           -- NF-e: 44 dígitos; NFS-e nacional: 50
  numero             varchar(20) NOT NULL,
  serie              varchar(10),
  emissao            date,
  emitente_nome      varchar(160),
  emitente_doc       varchar(18),
  destinatario_nome  varchar(160),
  destinatario_doc   varchar(18),
  valor_total        numeric(14,2) NOT NULL,
  xml                text NOT NULL,
  importado_por_id   uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  importado_em       timestamptz NOT NULL DEFAULT NOW(),
  vinculado_por_id   uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  vinculado_em       timestamptz
);
-- Uma chave por empresa: impede importar a mesma nota duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_imp_chave ON notas_fiscais_importadas (loja_id, chave);
CREATE INDEX IF NOT EXISTS idx_nf_imp_pedido ON notas_fiscais_importadas (pedido_id) WHERE pedido_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_nf_imp_cliente ON notas_fiscais_importadas (cliente_id) WHERE cliente_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_nf_imp_emissao ON notas_fiscais_importadas (loja_id, emissao DESC);
