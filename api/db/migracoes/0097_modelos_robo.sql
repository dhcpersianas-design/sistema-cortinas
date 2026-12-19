-- 0097 - Campos do robô nos modelos prontos (Gabriel, 19/12/2026): preparação para o robô do WhatsApp
-- montar orçamento sozinho. Só acrescenta colunas; nada existente é alterado ou apagado. Toda chave
-- "liberado para o robô" nasce DESLIGADA. Reversão: api/db/reversoes/0097_modelos_robo_reverter.sql

-- Cortina: código do robô, chave do robô, limites de venda e folga sobre o vão (o Gabriel ainda vai
-- preencher a folga de cada modelo; sem ela o modelo não pode ser liberado para o robô).
ALTER TABLE modelos_cortina
  ADD COLUMN codigo_robo      VARCHAR(20),
  ADD COLUMN liberado_robo    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN larg_min_robo_m  NUMERIC(5,2),
  ADD COLUMN larg_max_robo_m  NUMERIC(5,2),
  ADD COLUMN alt_min_robo_m   NUMERIC(5,2),
  ADD COLUMN alt_max_robo_m   NUMERIC(5,2),
  ADD COLUMN folga_largura_m  NUMERIC(5,2),
  ADD COLUMN folga_altura_m   NUMERIC(5,2);

-- Persiana: código do robô, chave do robô, limites de venda (além dos limites do produto no catálogo)
-- e se o modelo aceita motorização (acionamento manual/motorizado vira campo do item quando marcado).
ALTER TABLE modelos_persiana
  ADD COLUMN codigo_robo      VARCHAR(20),
  ADD COLUMN liberado_robo    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN larg_min_robo_m  NUMERIC(5,2),
  ADD COLUMN larg_max_robo_m  NUMERIC(5,2),
  ADD COLUMN alt_min_robo_m   NUMERIC(5,2),
  ADD COLUMN alt_max_robo_m   NUMERIC(5,2),
  ADD COLUMN area_max_robo_m2 NUMERIC(6,2),
  ADD COLUMN motorizavel      BOOLEAN NOT NULL DEFAULT FALSE;

-- Código do robô único por empresa e por tabela (ignora maiúscula/minúscula); em branco não entra na checagem.
CREATE UNIQUE INDEX modelos_cortina_codigo_robo ON modelos_cortina (loja_id, UPPER(codigo_robo)) WHERE codigo_robo IS NOT NULL;
CREATE UNIQUE INDEX modelos_persiana_codigo_robo ON modelos_persiana (loja_id, UPPER(codigo_robo)) WHERE codigo_robo IS NOT NULL;
