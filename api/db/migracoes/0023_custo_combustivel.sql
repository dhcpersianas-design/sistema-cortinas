-- 0023 - Custo operacional de combustível por cliente (pedido do Gabriel, 28/11/2026).
-- INTERNO E CONFIDENCIAL: só o administrador vê. Nunca vai para proposta, PDF ou WhatsApp do cliente.
--
-- Cada ida de carro é uma VIAGEM com seus TRECHOS (ex.: base -> cliente -> base). O km de cada
-- trecho vem do serviço de mapas (chave GOOGLE_MAPS_API_KEY) ou é digitado. O custo é
-- km / (km por litro) x preço do litro, com os valores da configuração no dia em que a viagem nasce.
-- Rota padrão: visita de medição (base -> cliente -> base) e instalação
-- (base -> fábrica buscar material -> cliente -> base). Visitas a mais entram como viagens novas.
-- Ciclo de 30 dias por cliente: começa na data da primeira viagem e vai até 29 dias depois;
-- uma viagem fora disso abre um ciclo novo (o custo de compras antigas não se soma ao atual).

CREATE TABLE combustivel_config (
  loja_id           UUID PRIMARY KEY REFERENCES lojas(id),
  endereco_base     VARCHAR(250) NOT NULL,
  nome_fabrica      VARCHAR(100) NOT NULL,
  endereco_fabrica  VARCHAR(250) NOT NULL,
  km_por_litro      NUMERIC(6,2) NOT NULL CHECK (km_por_litro > 0),
  preco_litro       NUMERIC(8,2) NOT NULL CHECK (preco_litro > 0),
  atualizado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_por_id UUID REFERENCES usuarios(id)
);

INSERT INTO combustivel_config (loja_id, endereco_base, nome_fabrica, endereco_fabrica, km_por_litro, preco_litro)
SELECT id, 'Rua Rosamélia de Oliveira, 666 - Curitiba - PR', 'Slim Persianas',
       'Rua Cezinando Dias Paredes, 100 - Curitiba - PR', 8, 6.50
  FROM lojas ON CONFLICT DO NOTHING;

-- Distâncias já consultadas (por par de endereços, no sentido da ida): não consulta o mapa de novo.
-- fonte MANUAL = km digitado pelo administrador (vale para as próximas viagens com o mesmo par).
CREATE TABLE distancias_cache (
  origem        VARCHAR(300) NOT NULL,
  destino       VARCHAR(300) NOT NULL,
  metros        INT NOT NULL CHECK (metros >= 0),
  fonte         VARCHAR(10) NOT NULL CHECK (fonte IN ('MAPA', 'MANUAL')),
  consultado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (origem, destino)
);

CREATE TABLE viagens_combustivel (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id        UUID NOT NULL REFERENCES lojas(id),
  cliente_id     UUID NOT NULL REFERENCES clientes(id),
  pedido_id      UUID REFERENCES pedidos(id) ON DELETE SET NULL,
  medicao_id     UUID REFERENCES medicoes(id) ON DELETE SET NULL,
  -- MEDICAO e INSTALACAO nascem sozinhas (medição registrada / aceite do cliente).
  -- VISITA, RETORNO, BUSCA_MATERIAL e OUTRA são lançadas pelo administrador.
  tipo           VARCHAR(16) NOT NULL CHECK (tipo IN ('MEDICAO', 'INSTALACAO', 'VISITA', 'RETORNO', 'BUSCA_MATERIAL', 'OUTRA')),
  data           DATE NOT NULL,
  -- Evento que criou a viagem (MEDICAO:<id>, ACEITE:<pedido>): repetir o evento não duplica.
  origem_evento  VARCHAR(60) UNIQUE,
  -- [{de, para, deEndereco, paraEndereco, km, fonte}] (km nulo = ainda não calculado)
  trechos        JSONB NOT NULL DEFAULT '[]'::jsonb,
  km_total       NUMERIC(10,2),
  km_por_litro   NUMERIC(6,2) NOT NULL,
  preco_litro    NUMERIC(8,2) NOT NULL,
  litros         NUMERIC(10,2),
  custo          NUMERIC(12,2),
  pendencia      VARCHAR(250),
  observacao     VARCHAR(250),
  criado_por_id  UUID REFERENCES usuarios(id),
  criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_viagens_cliente ON viagens_combustivel (cliente_id, data);
CREATE INDEX idx_viagens_pedido  ON viagens_combustivel (pedido_id) WHERE pedido_id IS NOT NULL;
CREATE INDEX idx_viagens_data    ON viagens_combustivel (loja_id, data);
