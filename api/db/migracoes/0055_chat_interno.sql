-- Chat interno entre funcionários (09/12/2026). Só funcionários logados; separado do WhatsApp do cliente.
-- Canais fixos ficam no código (api/src/chat/canais.ts). conversa = id do canal ('geral', 'vendas'...) ou 'd:<idA>:<idB>' (ids em ordem).
CREATE TABLE chat_mensagens (
  id                BIGSERIAL PRIMARY KEY,
  loja_id           UUID NOT NULL,
  conversa          VARCHAR(90) NOT NULL,
  autor_id          UUID NOT NULL,
  autor_nome        VARCHAR(120) NOT NULL,
  autor_perfil      VARCHAR(20) NOT NULL,
  texto             TEXT NOT NULL DEFAULT '',
  em                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resposta_a        BIGINT REFERENCES chat_mensagens(id),
  mencoes           UUID[] NOT NULL DEFAULT '{}',
  tem_anexo         BOOLEAN NOT NULL DEFAULT FALSE,
  resolvida_em      TIMESTAMPTZ,
  resolvida_por     VARCHAR(120)
);
CREATE INDEX chat_mensagens_conversa_idx ON chat_mensagens (loja_id, conversa, id DESC);
CREATE INDEX chat_mensagens_resposta_idx ON chat_mensagens (resposta_a) WHERE resposta_a IS NOT NULL;

CREATE TABLE chat_anexos (
  mensagem_id BIGINT PRIMARY KEY REFERENCES chat_mensagens(id) ON DELETE CASCADE,
  tipo        VARCHAR(40) NOT NULL,
  dados       BYTEA NOT NULL
);

CREATE TABLE chat_leituras (
  usuario_id UUID NOT NULL,
  conversa   VARCHAR(90) NOT NULL,
  ate_id     BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (usuario_id, conversa)
);

CREATE TABLE usuario_fotos (
  usuario_id UUID PRIMARY KEY,
  tipo       VARCHAR(40) NOT NULL,
  dados      BYTEA NOT NULL,
  em         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
