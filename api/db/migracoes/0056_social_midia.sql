-- Setor Social Mídia (09/12/2026): perfil novo, calendário de postagens, banco de conteúdo e campanhas.
-- Os arquivos (fotos, vídeos, .zip) NÃO ficam no banco: ficam na pasta /dados/social do servidor (volume do Easypanel);
-- o banco guarda só o nome, o tipo, o tamanho e a ligação com a postagem.
ALTER TYPE perfil_usuario_enum ADD VALUE IF NOT EXISTS 'SOCIAL';

CREATE TABLE social_campanhas (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id     UUID NOT NULL,
  nome        VARCHAR(120) NOT NULL,
  meta        TEXT NOT NULL DEFAULT '',
  inicio      DATE,
  fim         DATE,
  alcance     INTEGER,
  curtidas    INTEGER,
  mensagens   INTEGER,
  resultados  TEXT NOT NULL DEFAULT '',
  criado_por  VARCHAR(120) NOT NULL,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE social_postagens (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id        UUID NOT NULL,
  titulo         VARCHAR(140) NOT NULL,
  rede           VARCHAR(20) NOT NULL CHECK (rede IN ('INSTAGRAM', 'FACEBOOK', 'WHATSAPP_STATUS')),
  formato        VARCHAR(20) NOT NULL DEFAULT 'FOTO' CHECK (formato IN ('FOTO', 'CARROSSEL', 'VIDEO')),
  data_postagem  DATE,
  horario        TIME,
  legenda        TEXT NOT NULL DEFAULT '',
  status         VARCHAR(20) NOT NULL DEFAULT 'IDEIA' CHECK (status IN ('IDEIA', 'EM_PRODUCAO', 'APROVADO', 'ENVIADO', 'PUBLICADO')),
  campanha_id    UUID REFERENCES social_campanhas(id) ON DELETE SET NULL,
  observacao     TEXT NOT NULL DEFAULT '',
  criado_por     VARCHAR(120) NOT NULL,
  criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  enviado_em     TIMESTAMPTZ,
  publicado_em   TIMESTAMPTZ,
  publicado_por  VARCHAR(120)
);
CREATE INDEX social_postagens_data_idx ON social_postagens (loja_id, data_postagem);

CREATE TABLE social_arquivos (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL,
  nome          VARCHAR(200) NOT NULL,
  extensao      VARCHAR(8) NOT NULL,
  tipo          VARCHAR(10) NOT NULL CHECK (tipo IN ('FOTO', 'VIDEO', 'ZIP')),
  tamanho       BIGINT NOT NULL,
  produto       VARCHAR(120) NOT NULL DEFAULT '',
  ambiente      VARCHAR(120) NOT NULL DEFAULT '',
  enviado_por   VARCHAR(120) NOT NULL,
  enviado_em    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  apagado_em    TIMESTAMPTZ
);
CREATE INDEX social_arquivos_loja_idx ON social_arquivos (loja_id, enviado_em DESC);

CREATE TABLE social_postagem_arquivos (
  postagem_id UUID NOT NULL REFERENCES social_postagens(id) ON DELETE CASCADE,
  arquivo_id  UUID NOT NULL REFERENCES social_arquivos(id) ON DELETE CASCADE,
  ordem       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (postagem_id, arquivo_id)
);
