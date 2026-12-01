-- 0032 - Modelos prontos de PERSIANA (Gabriel, 01/12/2026).
-- Igual aos modelos de cortina: o administrador monta a persiana uma vez (produto, acionamento,
-- lado e altura do comando, cor dos componentes, bandô, opcionais e itens obrigatórios ou
-- recomendados) e o vendedor, no orçamento, escolhe o modelo, digita largura e altura e a cor.
-- O item do orçamento guarda a entrada pronta (cópia): mudar ou excluir o modelo não mexe em orçamento feito.
CREATE TABLE modelos_persiana (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome                VARCHAR(160) NOT NULL,
  -- Título de identificação: só interno, entre [ ] em destaque. Nunca vai para o item nem para a proposta.
  titulo              VARCHAR(60),
  sku                 VARCHAR(30) NOT NULL,
  acionamento         VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (acionamento IN ('MANUAL', 'MOTORIZADO')),
  modelo_acionamento  VARCHAR(10),
  lado_comando        VARCHAR(10) NOT NULL DEFAULT 'DIREITO' CHECK (lado_comando IN ('DIREITO', 'ESQUERDO')),
  sentido_enrolamento VARCHAR(10) NOT NULL DEFAULT 'NORMAL' CHECK (sentido_enrolamento IN ('NORMAL', 'REVERSO')),
  altura_comando_m    NUMERIC(5,2),
  cor_componentes     VARCHAR(40),
  -- Cor padrão do tecido (opcional): no orçamento já vem escolhida; o vendedor troca se precisar.
  cor                 VARCHAR(60),
  modo_medida         VARCHAR(12) NOT NULL DEFAULT 'PRODUCAO' CHECK (modo_medida IN ('PRODUCAO', 'DENTRO_VAO', 'FORA_VAO', 'TETO')),
  possui_bando        BOOLEAN NOT NULL DEFAULT FALSE,
  sku_bando           VARCHAR(30),
  possui_guia_lateral BOOLEAN NOT NULL DEFAULT FALSE,
  -- Opcionais da linha já marcados (códigos de metadata.adicionais do produto).
  adicionais          JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- [{ "sku": "...", "regra": "PECA|ML_LARGURA|ML_ALTURA|M2", "quantidade": "1", "recomendado": true }]
  extras              JSONB NOT NULL DEFAULT '[]'::jsonb,
  controle_sku        VARCHAR(30),
  ativo               BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX modelos_persiana_nome ON modelos_persiana (LOWER(nome));

-- Exemplos para o Gabriel entender (só criam se o Rolo Screen 1% existir; os testes apagam).
-- [EXEMPLO ROLÔ MANUAL]: comando à direita com corrente de 1,50 m, componentes brancos, bandô de alumínio.
INSERT INTO modelos_persiana (nome, titulo, sku, acionamento, modelo_acionamento, lado_comando, altura_comando_m, cor_componentes,
                              modo_medida, possui_bando, sku_bando)
SELECT 'Persiana Rolô Screen 1% - Manual com bandô', 'EXEMPLO ROLÔ MANUAL', p.sku, 'MANUAL', 'D', 'DIREITO', 1.50, 'Branco',
       'PRODUCAO', EXISTS (SELECT 1 FROM produtos b WHERE b.sku = 'SLIACP-0007'),
       (SELECT b.sku FROM produtos b WHERE b.sku = 'SLIACP-0007')
FROM produtos p
WHERE p.sku = 'SLIPER-0146'
  AND NOT EXISTS (SELECT 1 FROM modelos_persiana m WHERE m.titulo = 'EXEMPLO ROLÔ MANUAL');

-- [EXEMPLO ROLÔ MOTORIZADO]: mesmo tecido, motorizado, controle de 1 canal (o vendedor troca no orçamento).
INSERT INTO modelos_persiana (nome, titulo, sku, acionamento, lado_comando, cor_componentes, modo_medida, possui_bando, sku_bando, controle_sku)
SELECT 'Persiana Rolô Screen 1% - Motorizada com bandô', 'EXEMPLO ROLÔ MOTORIZADO', p.sku, 'MOTORIZADO', 'DIREITO', 'Branco', 'PRODUCAO',
       EXISTS (SELECT 1 FROM produtos b WHERE b.sku = 'SLIACP-0007'),
       (SELECT b.sku FROM produtos b WHERE b.sku = 'SLIACP-0007'),
       (SELECT c.sku FROM produtos c WHERE c.ativo AND (c.metadata_tecnica->>'canais')::numeric = 1 ORDER BY (c.sku = 'SLIMOT-0001') DESC, c.sku LIMIT 1)
FROM produtos p
WHERE p.sku = 'SLIPER-0146'
  AND NOT EXISTS (SELECT 1 FROM modelos_persiana m WHERE m.titulo = 'EXEMPLO ROLÔ MOTORIZADO');
