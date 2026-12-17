-- 0090 - API da Gabrielly (Fase 1), Gabriel, 17/12/2026.
-- Tabelas NOVAS (tokens e idempotência) + colunas novas com padrão (nenhum dado existente é apagado ou reescrito).
-- Única mudança em dado existente (aprovada pelo Gabriel): serviço terceirizado já RECEBIDO passa a situacao CONCLUIDO; os demais ficam AGENDADO (padrão).
-- Reversão pronta (idempotente): api/db/reversoes/0090_api_gabrielly_reverter.sql

-- 1) Tokens de API: o token em si nunca é guardado, só o SHA-256. Um ativo por usuário.
CREATE TABLE IF NOT EXISTS api_tokens (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id         UUID NOT NULL REFERENCES lojas(id),
  usuario_id      UUID NOT NULL REFERENCES usuarios(id),
  nome            VARCHAR(80) NOT NULL,
  prefixo         VARCHAR(12) NOT NULL,
  token_hash      CHAR(64) NOT NULL UNIQUE,
  criado_por_id   UUID REFERENCES usuarios(id),
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ultimo_uso_em   TIMESTAMPTZ,
  revogado_em     TIMESTAMPTZ,
  revogado_por_id UUID REFERENCES usuarios(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_api_tokens_ativo ON api_tokens (usuario_id) WHERE revogado_em IS NULL;

-- 2) Idempotência das criações pela API (Idempotency-Key): repetir a mesma chamada devolve a resposta guardada.
CREATE TABLE IF NOT EXISTS api_idempotencia (
  usuario_id  UUID NOT NULL REFERENCES usuarios(id),
  chave       VARCHAR(120) NOT NULL,
  rota        VARCHAR(120) NOT NULL,
  hash_corpo  CHAR(64) NOT NULL,
  status      INTEGER,
  resposta    JSONB,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (usuario_id, chave)
);

-- 3) Serviço terceirizado: situação do serviço (separada do status financeiro A_RECEBER/RECEBIDO).
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS situacao VARCHAR(10) NOT NULL DEFAULT 'AGENDADO'
  CHECK (situacao IN ('AGENDADO', 'CONCLUIDO', 'CANCELADO'));
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS concluido_em TIMESTAMPTZ;
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS concluido_por_id UUID REFERENCES usuarios(id);
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS cancelado_em TIMESTAMPTZ;
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS cancelado_por_id UUID REFERENCES usuarios(id);
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS motivo_cancelamento VARCHAR(200);
UPDATE servicos_terceirizados SET situacao = 'CONCLUIDO', concluido_em = COALESCE(baixado_em, NOW()) WHERE status = 'RECEBIDO' AND situacao = 'AGENDADO';

-- 4) Reunião: tipo (Reunião, Ligação, Compromisso pessoal).
ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS tipo VARCHAR(10) NOT NULL DEFAULT 'REUNIAO' CHECK (tipo IN ('REUNIAO', 'LIGACAO', 'PESSOAL'));
