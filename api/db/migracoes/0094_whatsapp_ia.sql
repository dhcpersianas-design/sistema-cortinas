-- 0094 - Atendimento WhatsApp com IA, base (Gabriel, 18/12/2026): API oficial da Meta (Cloud API), webhook no ERP.
-- Tudo por empresa (loja_id). Nada existente é alterado ou apagado: só tabelas novas (wa_*).
-- Seguro por padrão: a empresa nasce com a PAUSA GERAL ligada e no modo TESTE.
-- Reversão: api/db/reversoes/0094_whatsapp_ia_reverter.sql

-- Configuração e controles de uma empresa (1 linha por loja, criada na primeira abertura do painel).
CREATE TABLE wa_config (
  loja_id              UUID PRIMARY KEY REFERENCES lojas(id),
  modo                 VARCHAR(10) NOT NULL DEFAULT 'TESTE' CHECK (modo IN ('TESTE', 'SOMBRA', 'AUTOMATICO')),
  pausa_geral          BOOLEAN NOT NULL DEFAULT TRUE,
  pausa_motivo         TEXT,
  pausa_em             TIMESTAMPTZ,
  hora_inicio          SMALLINT NOT NULL DEFAULT 7  CHECK (hora_inicio BETWEEN 0 AND 23),
  hora_fim             SMALLINT NOT NULL DEFAULT 22 CHECK (hora_fim BETWEEN 1 AND 24),
  teto_mensal_brl      NUMERIC(12,2) NOT NULL DEFAULT 150 CHECK (teto_mensal_brl > 0),
  cambio_usd_brl       NUMERIC(8,4) NOT NULL DEFAULT 5.5 CHECK (cambio_usd_brl > 0),
  modelo_ia            VARCHAR(60) NOT NULL DEFAULT 'claude-sonnet-5-5',
  preco_entrada_usd    NUMERIC(10,4) NOT NULL DEFAULT 2   CHECK (preco_entrada_usd >= 0),
  preco_saida_usd      NUMERIC(10,4) NOT NULL DEFAULT 10  CHECK (preco_saida_usd >= 0),
  preco_cache_usd      NUMERIC(10,4) NOT NULL DEFAULT 0.1 CHECK (preco_cache_usd >= 0),
  alerta80_mes         CHAR(7),
  teto_estourado_mes   CHAR(7),
  manual_versao        VARCHAR(30),
  atualizado_em        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_por       UUID REFERENCES usuarios(id) ON DELETE SET NULL
);

-- Uma conversa por telefone (wa_id da Meta, só dígitos, com 55) em cada empresa.
CREATE TABLE wa_conversas (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id               UUID NOT NULL REFERENCES lojas(id),
  telefone              VARCHAR(20) NOT NULL,
  nome_perfil           VARCHAR(120),
  cliente_id            UUID REFERENCES clientes(id) ON DELETE SET NULL,
  status                VARCHAR(22) NOT NULL DEFAULT 'ROBO' CHECK (status IN ('ROBO', 'PAUSADA', 'AGUARDANDO_GABRIEL', 'AGUARDANDO_APROVACAO', 'ENCERRADA')),
  pausada_ate           TIMESTAMPTZ,
  pausa_motivo          TEXT,
  ultima_msg_cliente_em TIMESTAMPTZ,
  ultima_msg_em         TIMESTAMPTZ,
  nao_lidas             INTEGER NOT NULL DEFAULT 0,
  manual_versao         VARCHAR(30),
  criado_em             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (loja_id, telefone)
);
CREATE INDEX idx_wa_conversas_recentes ON wa_conversas (loja_id, ultima_msg_em DESC NULLS LAST);
CREATE INDEX idx_wa_conversas_cliente  ON wa_conversas (cliente_id) WHERE cliente_id IS NOT NULL;

-- Todas as mensagens (entrada e saída). wamid é o id da Meta: a Meta reenvia o mesmo evento, então é único por empresa.
CREATE TABLE wa_mensagens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  conversa_id   UUID NOT NULL REFERENCES wa_conversas(id) ON DELETE CASCADE,
  wamid         VARCHAR(200),
  direcao       VARCHAR(7) NOT NULL CHECK (direcao IN ('ENTRADA', 'SAIDA')),
  origem        VARCHAR(8) NOT NULL CHECK (origem IN ('CLIENTE', 'HUMANO', 'ROBO', 'SISTEMA')),
  tipo          VARCHAR(20) NOT NULL DEFAULT 'text',
  texto         TEXT,
  midia_id      VARCHAR(200),
  midia_tipo    VARCHAR(80),
  midia_dados   BYTEA,
  midia_status  VARCHAR(10) CHECK (midia_status IN ('PENDENTE', 'BAIXADA', 'FALHOU', 'IGNORADA')),
  status_entrega VARCHAR(10) NOT NULL DEFAULT 'RECEBIDA' CHECK (status_entrega IN ('RECEBIDA', 'ENVIANDO', 'ENVIADA', 'ENTREGUE', 'LIDA', 'FALHOU')),
  erro          TEXT,
  usuario_id    UUID REFERENCES usuarios(id) ON DELETE SET NULL,
  momento_meta  TIMESTAMPTZ,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX wa_mensagens_wamid_key ON wa_mensagens (loja_id, wamid) WHERE wamid IS NOT NULL;
CREATE INDEX idx_wa_mensagens_conversa ON wa_mensagens (conversa_id, criado_em);

-- Log de tudo que o robô e o sistema fazem (e dos controles do Presidente). Nunca guarda token nem o texto das mensagens.
CREATE TABLE wa_acoes_robo (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id     UUID NOT NULL REFERENCES lojas(id),
  conversa_id UUID REFERENCES wa_conversas(id) ON DELETE CASCADE,
  cliente_id  UUID REFERENCES clientes(id) ON DELETE SET NULL,
  tipo        VARCHAR(40) NOT NULL,
  detalhe     JSONB NOT NULL DEFAULT '{}'::jsonb,
  usuario_id  UUID REFERENCES usuarios(id) ON DELETE SET NULL,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_wa_acoes_loja     ON wa_acoes_robo (loja_id, criado_em DESC);
CREATE INDEX idx_wa_acoes_conversa ON wa_acoes_robo (conversa_id, criado_em);

-- Sugestões do robô no modo sombra (usadas a partir do PR 3; a tabela já nasce para não precisar de nova migração).
CREATE TABLE wa_sugestoes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id      UUID NOT NULL REFERENCES lojas(id),
  conversa_id  UUID NOT NULL REFERENCES wa_conversas(id) ON DELETE CASCADE,
  mensagem_id  UUID REFERENCES wa_mensagens(id) ON DELETE SET NULL,
  texto        TEXT NOT NULL,
  texto_final  TEXT,
  status       VARCHAR(10) NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'ENVIADA', 'EDITADA', 'DESCARTADA')),
  decidido_por UUID REFERENCES usuarios(id) ON DELETE SET NULL,
  decidido_em  TIMESTAMPTZ,
  criado_em    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_wa_sugestoes_pendentes ON wa_sugestoes (loja_id, criado_em DESC) WHERE status = 'PENDENTE';

-- Gasto: IA (tokens x tabela de preço da config) e Meta (templates). mes = 'AAAA-MM' no fuso de Curitiba.
CREATE TABLE wa_uso (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id          UUID NOT NULL REFERENCES lojas(id),
  conversa_id      UUID REFERENCES wa_conversas(id) ON DELETE SET NULL,
  mensagem_id      UUID REFERENCES wa_mensagens(id) ON DELETE SET NULL,
  tipo             VARCHAR(4) NOT NULL CHECK (tipo IN ('IA', 'META')),
  modelo           VARCHAR(60),
  tokens_entrada   INTEGER NOT NULL DEFAULT 0,
  tokens_saida     INTEGER NOT NULL DEFAULT 0,
  tokens_cache     INTEGER NOT NULL DEFAULT 0,
  custo_brl        NUMERIC(14,4) NOT NULL CHECK (custo_brl >= 0),
  mes              CHAR(7) NOT NULL,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_wa_uso_mes ON wa_uso (loja_id, mes, tipo);
