-- 0089 - Logística da Agenda por proximidade (Gabriel, 16/12/2026).
-- Só tabelas NOVAS; não altera nem apaga nenhum dado existente. Nada de endereço, chave ou valor vem pronto: a base é digitada pelo Presidente na tela.
-- Reversão pronta (idempotente): api/db/reversoes/0089_logistica_proximidade_reverter.sql
--   DROP TABLE IF EXISTS agrupamentos_recusados, rotas_cache, geo_cache, locais_compromisso, logistica_config;
--   DELETE FROM migracoes_aplicadas WHERE arquivo = '0089_logistica_proximidade.sql';

-- Uma linha por empresa: base (ponto de partida e chegada da rota), regras e dados do carro (opcionais).
CREATE TABLE IF NOT EXISTS logistica_config (
  loja_id uuid PRIMARY KEY,
  base_cep text, base_logradouro text, base_numero text, base_bairro text, base_cidade text, base_uf char(2),
  base_lat double precision, base_lon double precision,
  base_origem text CHECK (base_origem IN ('CEP', 'ENDERECO', 'MANUAL')),
  base_status text NOT NULL DEFAULT 'PENDENTE' CHECK (base_status IN ('PENDENTE', 'OK', 'SEM_LOCALIZACAO')),
  base_chave text,
  raio_km numeric(5,1) NOT NULL DEFAULT 15 CHECK (raio_km > 0 AND raio_km <= 200),
  economia_min_km numeric(5,1) NOT NULL DEFAULT 10 CHECK (economia_min_km >= 0),
  economia_min_min integer NOT NULL DEFAULT 30 CHECK (economia_min_min >= 0),
  -- Combustível em R$ só com dado digitado pelo Presidente (consumo e preço, com a data da atualização do preço).
  consumo_km_l numeric(5,2) CHECK (consumo_km_l IS NULL OR consumo_km_l > 0),
  preco_combustivel numeric(6,3) CHECK (preco_combustivel IS NULL OR preco_combustivel > 0),
  preco_atualizado_em date,
  atualizado_em timestamptz NOT NULL DEFAULT NOW(),
  atualizado_por_id uuid
);

-- Endereço e ponto no mapa de cada compromisso. Sem linha (ou proprio = false) = usa o endereço do cadastro (cliente, serviço ou local da reunião).
CREATE TABLE IF NOT EXISTS locais_compromisso (
  loja_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('MEDICAO', 'INSTALACAO', 'REUNIAO', 'TERCEIRIZADO')),
  compromisso_id uuid NOT NULL,
  proprio boolean NOT NULL DEFAULT false,
  cep text, logradouro text, numero text, bairro text, cidade text, uf char(2),
  lat double precision, lon double precision,
  origem text CHECK (origem IN ('CEP', 'ENDERECO', 'MANUAL')),
  status text NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'OK', 'SEM_LOCALIZACAO')),
  endereco_chave text,
  tentativas integer NOT NULL DEFAULT 0,
  tentar_apos timestamptz,
  localizado_em timestamptz,
  atualizado_em timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tipo, compromisso_id)
);
CREATE INDEX IF NOT EXISTS locais_compromisso_loja ON locais_compromisso (loja_id, status);

-- Cache PERMANENTE de geocodificação (só endereço, nunca nome ou telefone): cada endereço é consultado uma única vez.
CREATE TABLE IF NOT EXISTS geo_cache (
  loja_id uuid NOT NULL,
  chave text NOT NULL,
  lat double precision,
  lon double precision,
  origem text CHECK (origem IN ('CEP', 'ENDERECO')),
  encontrado boolean NOT NULL,
  consultado_em timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (loja_id, chave)
);

-- Cache de distância e tempo por rua entre dois pontos (coordenadas em 1e-5 grau, ~1 m). Tempo SEM trânsito (estimado).
CREATE TABLE IF NOT EXISTS rotas_cache (
  loja_id uuid NOT NULL,
  o_lat integer NOT NULL, o_lon integer NOT NULL, d_lat integer NOT NULL, d_lon integer NOT NULL,
  km numeric(8,2) NOT NULL,
  minutos numeric(8,1) NOT NULL,
  consultado_em timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (loja_id, o_lat, o_lon, d_lat, d_lon)
);

-- Pares de compromissos cuja sugestão de agrupar foi recusada. A assinatura (data, horário e endereço dos dois) muda quando algo muda: aí pode sugerir de novo.
CREATE TABLE IF NOT EXISTS agrupamentos_recusados (
  loja_id uuid NOT NULL,
  chave text NOT NULL,
  assinatura text NOT NULL,
  recusado_em timestamptz NOT NULL DEFAULT NOW(),
  recusado_por_id uuid,
  PRIMARY KEY (loja_id, chave)
);
