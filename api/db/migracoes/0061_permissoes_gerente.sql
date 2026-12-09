-- Permissões do Gerente Geral (Gabriel, 09/12/2026): o Administrador liga e desliga, numa tela, o que o Gerente Geral pode fazer.
-- Só ficam aqui as escolhas DIFERENTES do padrão (padrão = tudo ligado, menos enviar por WhatsApp). Vale para todas as empresas.
CREATE TABLE IF NOT EXISTS permissoes_gerente (
  chave          varchar(40) PRIMARY KEY,
  ligado         boolean NOT NULL,
  atualizado_em  timestamptz NOT NULL DEFAULT NOW(),
  atualizado_por uuid REFERENCES usuarios(id) ON DELETE SET NULL
);
