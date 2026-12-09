-- Log de auditoria (09/12/2026): quem fez o quê e quando. Guardado 30 dias (limpeza automática).
-- Imutável: o banco recusa alterar ou apagar registros; só a rotina de limpeza (que liga a chave
-- app.limpeza_auditoria dentro da própria transação) remove os que passaram de 30 dias.
CREATE TABLE auditoria_log (
  id           BIGSERIAL PRIMARY KEY,
  em           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario_id   UUID,
  usuario_nome VARCHAR(120) NOT NULL,
  perfil       VARCHAR(20),
  loja_id      UUID,
  tipo         VARCHAR(30) NOT NULL,
  acao         VARCHAR(120) NOT NULL,
  alvo         VARCHAR(200),
  detalhes     JSONB,
  ip           VARCHAR(64)
);
CREATE INDEX auditoria_log_em_idx ON auditoria_log (em DESC);
CREATE INDEX auditoria_log_usuario_idx ON auditoria_log (usuario_id, em DESC);
CREATE INDEX auditoria_log_tipo_idx ON auditoria_log (tipo, em DESC);

CREATE FUNCTION auditoria_log_proteger() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.limpeza_auditoria', true) = 'on' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'O log de auditoria não pode ser alterado nem apagado.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER auditoria_log_imutavel BEFORE UPDATE OR DELETE ON auditoria_log
  FOR EACH ROW EXECUTE FUNCTION auditoria_log_proteger();
CREATE TRIGGER auditoria_log_sem_truncate BEFORE TRUNCATE ON auditoria_log
  FOR EACH STATEMENT EXECUTE FUNCTION auditoria_log_proteger();
