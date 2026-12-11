-- Chat interno: arquivos (PDF, JPG, PNG) e áudios (Gabriel, 11/12/2026).
-- O arquivo em si fica em disco (CHAT_PASTA, padrão /dados/chat, volume do Easypanel), nunca no banco nem no repositório.
-- mensagem_id fica vazio só entre o envio do arquivo e o envio da mensagem (rascunho); sobras são limpas depois de 1 dia.
CREATE TABLE chat_arquivos (
  id          UUID PRIMARY KEY,
  loja_id     UUID NOT NULL,
  autor_id    UUID NOT NULL,
  conversa    VARCHAR(90) NOT NULL,
  mensagem_id BIGINT REFERENCES chat_mensagens(id) ON DELETE SET NULL,
  nome        VARCHAR(200) NOT NULL,
  tipo        VARCHAR(40) NOT NULL,
  tamanho     BIGINT NOT NULL,
  duracao_ms  INTEGER,
  caminho     TEXT NOT NULL,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX chat_arquivos_mensagem_idx ON chat_arquivos (mensagem_id) WHERE mensagem_id IS NOT NULL;
CREATE INDEX chat_arquivos_rascunho_idx ON chat_arquivos (criado_em) WHERE mensagem_id IS NULL;
