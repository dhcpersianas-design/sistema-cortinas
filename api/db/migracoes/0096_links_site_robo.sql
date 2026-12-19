-- 0096 - Robô do WhatsApp envia o site como portfólio (Gabriel, 19/12/2026): cadastro de links por empresa, ambiente da conversa e log de envios.
-- Só acrescenta (colunas e tabelas novas). Nada existente é alterado ou apagado. O recurso nasce DESLIGADO e todos os links nascem inativos.
-- Reversão: api/db/reversoes/0096_links_site_robo_reverter.sql

-- Estado do recurso e domínios cadastrados (por empresa). Domínio sem https e sem barra.
ALTER TABLE wa_config
  ADD COLUMN links_estado VARCHAR(10) NOT NULL DEFAULT 'DESLIGADO' CHECK (links_estado IN ('DESLIGADO', 'TESTE', 'ATIVO')),
  ADD COLUMN links_dominio_oficial VARCHAR(120),
  ADD COLUMN links_dominio_teste VARCHAR(120);
UPDATE wa_config SET links_dominio_oficial = 'dhcpersianas.com.br', links_dominio_teste = 'rascunho.dhcpersianas.com.br'
 WHERE loja_id = '00000000-0000-0000-0000-000000000001';

-- Número da Meta que recebeu a última mensagem da conversa. É só ele que diz se a conversa é de TESTE ou REAL (nulo = REAL).
ALTER TABLE wa_conversas ADD COLUMN numero_meta_id VARCHAR(40);

-- Cartão de link enviado pelo robô: o endereço enviado e a chave do modelo.
ALTER TABLE wa_mensagens
  ADD COLUMN link_url TEXT,
  ADD COLUMN link_chave VARCHAR(20);

-- Cadastro de links: uma linha por chave fixa e por empresa. Oficial e teste são campos separados.
CREATE TABLE wa_links_site (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id                UUID NOT NULL REFERENCES lojas(id),
  chave                  VARCHAR(20) NOT NULL,
  url_oficial            TEXT,
  url_teste              TEXT,
  ativo_oficial          BOOLEAN NOT NULL DEFAULT FALSE,
  ativo_teste            BOOLEAN NOT NULL DEFAULT FALSE,
  fotos_reais            BOOLEAN NOT NULL DEFAULT FALSE,
  of_conferido_em        TIMESTAMPTZ,
  of_ok                  BOOLEAN,
  of_previa_ok           BOOLEAN,
  of_erro                TEXT,
  of_imagem              TEXT,
  of_titulo              TEXT,
  of_falhas              INTEGER NOT NULL DEFAULT 0,
  of_fora_circulacao     BOOLEAN NOT NULL DEFAULT FALSE,
  te_conferido_em        TIMESTAMPTZ,
  te_ok                  BOOLEAN,
  te_previa_ok           BOOLEAN,
  te_erro                TEXT,
  te_imagem              TEXT,
  te_titulo              TEXT,
  te_falhas              INTEGER NOT NULL DEFAULT 0,
  te_fora_circulacao     BOOLEAN NOT NULL DEFAULT FALSE,
  atualizado_por         UUID REFERENCES usuarios(id) ON DELETE SET NULL,
  atualizado_em          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (loja_id, chave)
);

-- As 22 chaves fixas para todas as empresas que já existem (empresa nova ganha as linhas na primeira abertura da tela).
INSERT INTO wa_links_site (loja_id, chave)
SELECT l.id, c.chave
  FROM lojas l
 CROSS JOIN (VALUES
   ('SITE'), ('PORTFOLIO'), ('CORTINAS'), ('PERSIANAS'), ('INSTAGRAM'),
   ('WAVE'), ('PREGA_MACHO'), ('FRANZIDA'),
   ('ROLO_TELA_SOLAR'), ('ROLO_BLACKOUT'), ('CAIXA_BOX'), ('DOUBLE_VISION'), ('ROMANA'), ('CELULAR'),
   ('PH_25'), ('PH_50'), ('PAINEL'), ('VERTICAL'), ('SHANGRILA'),
   ('MOTORIZACAO'), ('IRREGULAR'), ('PE_DIREITO')
 ) AS c(chave)
ON CONFLICT (loja_id, chave) DO NOTHING;

-- Log de cada envio de link (e de cada lacuna: modelo pedido sem página). Sem dado pessoal: só ids da conversa e a URL canônica (sem o ?wa).
CREATE TABLE wa_links_envios (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  conversa_id   UUID NOT NULL REFERENCES wa_conversas(id) ON DELETE CASCADE,
  ambiente      VARCHAR(5) NOT NULL CHECK (ambiente IN ('TESTE', 'REAL')),
  momento_id    UUID NOT NULL,
  momento       VARCHAR(12) NOT NULL CHECK (momento IN ('PEDIU_FOTO', 'DUVIDA', 'HESITOU', 'VOU_PENSAR', 'PEDIU_REDE')),
  iniciativa    VARCHAR(7) NOT NULL CHECK (iniciativa IN ('CLIENTE', 'ROBO')),
  chave         VARCHAR(20),
  url_canonica  TEXT,
  mensagem_id   UUID REFERENCES wa_mensagens(id) ON DELETE SET NULL,
  resultado     VARCHAR(10) NOT NULL CHECK (resultado IN ('ENVIADA', 'FALHOU', 'SEM_PAGINA')),
  erro          TEXT,
  dia           DATE NOT NULL,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_wa_links_envios_loja ON wa_links_envios (loja_id, criado_em);
CREATE INDEX idx_wa_links_envios_conversa_dia ON wa_links_envios (conversa_id, dia);
