-- Chat interno (09/12/2026): apagar mensagem (o texto e a foto somem de verdade, fica só "mensagem apagada"),
-- fixar conversa no topo e ocultar conversa (só para quem ocultou; volta sozinha quando chega mensagem nova).
ALTER TABLE chat_mensagens ADD COLUMN apagada_em TIMESTAMPTZ;
ALTER TABLE chat_mensagens ADD COLUMN apagada_por VARCHAR(120);

CREATE TABLE chat_preferencias (
  usuario_id   UUID NOT NULL,
  conversa     VARCHAR(90) NOT NULL,
  fixada_em    TIMESTAMPTZ,
  oculta_ate_id BIGINT,
  PRIMARY KEY (usuario_id, conversa)
);
