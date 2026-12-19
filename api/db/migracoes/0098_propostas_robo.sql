-- 0098 - Robô monta orçamento e envia PDF sozinho, fase 1, PR B (Gabriel, 19/12/2026): tabela de controle
-- das propostas que o robô monta, confere e manda sozinho, e o modo da proposta automática por empresa.
-- Nada existente é alterado; só coluna nova e tabela nova. A empresa nasce DESLIGADA (nada muda sozinho).
-- Reversão: api/db/reversoes/0098_propostas_robo_reverter.sql

ALTER TABLE wa_config ADD COLUMN modo_proposta_robo VARCHAR(12) NOT NULL DEFAULT 'DESLIGADO'
  CHECK (modo_proposta_robo IN ('DESLIGADO', 'TESTE', 'SOMBRA', 'AUTOMATICO'));

-- Uma linha por tentativa de proposta (conversa + orçamento + versão): dá a idempotência (não manda
-- a mesma versão duas vezes) e o histórico das 3 conferências (dados, dinheiro, documento).
CREATE TABLE wa_propostas_robo (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id               UUID NOT NULL REFERENCES lojas(id),
  conversa_id           UUID NOT NULL REFERENCES wa_conversas(id) ON DELETE CASCADE,
  orcamento_id          UUID NOT NULL REFERENCES orcamentos(id) ON DELETE CASCADE,
  versao                INTEGER NOT NULL,
  estado                VARCHAR(14) NOT NULL DEFAULT 'MONTANDO'
                          CHECK (estado IN ('MONTANDO', 'REPROVADA', 'RETIDA', 'ENVIANDO', 'ENVIADA', 'ERRO', 'FORA_DA_JANELA')),
  conferencia_dados     JSONB NOT NULL DEFAULT '{}'::jsonb,
  conferencia_dinheiro  JSONB NOT NULL DEFAULT '{}'::jsonb,
  conferencia_documento JSONB NOT NULL DEFAULT '{}'::jsonb,
  motivo                TEXT,
  -- Id da mensagem (wa_mensagens): o status (enviada/entregue/lida/falhou) vem de lá, pelo webhook que já existe.
  mensagem_id           UUID REFERENCES wa_mensagens(id) ON DELETE SET NULL,
  tentativas            INTEGER NOT NULL DEFAULT 0,
  proxima_tentativa_em  TIMESTAMPTZ,
  criado_em             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (orcamento_id, versao)
);
CREATE INDEX idx_wa_propostas_robo_pendentes ON wa_propostas_robo (proxima_tentativa_em) WHERE estado = 'ERRO';
CREATE INDEX idx_wa_propostas_robo_conversa  ON wa_propostas_robo (conversa_id, criado_em DESC);
CREATE INDEX idx_wa_propostas_robo_loja_dia  ON wa_propostas_robo (loja_id, criado_em DESC);
