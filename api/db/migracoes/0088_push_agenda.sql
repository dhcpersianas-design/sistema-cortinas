-- 0088 - Avisos no celular da Agenda (push, Gabriel, 16/12/2026).
-- Tabelas novas; não altera nenhum dado existente. Reversão: DROP TABLE agenda_lembretes, push_inscricoes, push_chaves;
-- push_chaves: um par de chaves VAPID gerado pelo próprio sistema na primeira vez (a chave privada nunca sai do servidor).
CREATE TABLE IF NOT EXISTS push_chaves (
  id integer PRIMARY KEY CHECK (id = 1),
  publica text NOT NULL,
  privada text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT NOW()
);
-- Um aparelho (endpoint) por linha, sempre de uma pessoa e de uma empresa.
CREATE TABLE IF NOT EXISTS push_inscricoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id uuid NOT NULL,
  usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  receber_todos boolean NOT NULL DEFAULT false,
  agente text,
  criado_em timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS push_inscricoes_usuario ON push_inscricoes (usuario_id);
CREATE INDEX IF NOT EXISTS push_inscricoes_loja ON push_inscricoes (loja_id) WHERE receber_todos;
-- Controle para cada lembrete sair uma única vez (mesmo se o servidor reiniciar). O início entra na chave: remarcou, avisa de novo.
CREATE TABLE IF NOT EXISTS agenda_lembretes (
  loja_id uuid NOT NULL,
  tipo text NOT NULL,
  compromisso_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  lembrete text NOT NULL CHECK (lembrete IN ('VESPERA', 'UMA_HORA')),
  inicio timestamptz NOT NULL,
  enviado_em timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tipo, compromisso_id, usuario_id, lembrete, inicio)
);
CREATE INDEX IF NOT EXISTS agenda_lembretes_inicio ON agenda_lembretes (inicio);
