-- 0072 - Ícone do app instalado no celular (PWA), um só para o sistema (Gabriel, 13/12/2026).
-- Linha única; sem linha = ícone padrão do sistema. Guarda as duas versões já em PNG quadrado.
CREATE TABLE IF NOT EXISTS app_icone (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  png512 bytea NOT NULL,
  png192 bytea NOT NULL,
  versao integer NOT NULL DEFAULT 1,
  atualizado_em timestamptz NOT NULL DEFAULT NOW()
);
