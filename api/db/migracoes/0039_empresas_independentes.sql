-- 0039 - Empresas independentes (pedido do Gabriel, 06/12/2026).
-- O sistema passa a atender mais de uma empresa (outro CNPJ), cada uma TOTALMENTE separada da outra.
-- Até aqui o catálogo era global (produtos, categorias, preços de barra, modelos, fornecedores, taxas do cartão e
-- plano de contas não tinham loja_id). Agora cada linha pertence a uma loja (empresa).
-- Os dados que já existem ficam TODOS na empresa que já existe (a mais antiga); nada muda para ela.
-- A 2ª empresa nasce por cópia (feita pela API ao criar a empresa) e depois não tem mais ligação nenhuma com a original.
-- Não mexe em: clientes, orçamentos, pedidos, agenda e financeiro (já tinham loja_id).

-- 1. Identidade completa da empresa (tudo por empresa: nome, CNPJ, contatos, site, endereço e logo).
ALTER TABLE lojas
  ADD COLUMN criada_em          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN site               VARCHAR(200),
  ADD COLUMN endereco           VARCHAR(250),
  ADD COLUMN logo_dados         BYTEA,
  ADD COLUMN logo_tipo          VARCHAR(20),
  -- SISTEMA = logo que veio com o sistema (a DHC, com as versões clara/escura da tela); ENVIADO = enviado pela empresa.
  ADD COLUMN logo_origem        VARCHAR(10) CHECK (logo_origem IN ('SISTEMA', 'ENVIADO')),
  ADD COLUMN logo_atualizado_em TIMESTAMPTZ;

-- Site que o botão flutuante "Site" já abria para a empresa existente.
UPDATE lojas SET site = 'https://rascunho.dhcpersianas.com.br/';

-- 2. Empresa original = a mais antiga. Só serve para preencher o que já existe e para scripts/seeds
--    (a API sempre grava a empresa explicitamente).
CREATE FUNCTION loja_padrao() RETURNS UUID LANGUAGE sql STABLE AS
  $$ SELECT id FROM lojas ORDER BY criada_em, id LIMIT 1 $$;

-- 3. Empresa de cada sessão: o administrador pode trocar de empresa; o vendedor fica na empresa dele.
ALTER TABLE sessoes ADD COLUMN loja_ativa_id UUID REFERENCES lojas(id);

-- 4. Tabelas que eram globais.
ALTER TABLE fornecedores         ADD COLUMN loja_id UUID REFERENCES lojas(id);
ALTER TABLE categorias_produto   ADD COLUMN loja_id UUID REFERENCES lojas(id);
ALTER TABLE produtos             ADD COLUMN loja_id UUID REFERENCES lojas(id);
ALTER TABLE modelos_cortina      ADD COLUMN loja_id UUID REFERENCES lojas(id);
ALTER TABLE modelos_persiana     ADD COLUMN loja_id UUID REFERENCES lojas(id);
ALTER TABLE taxas_pagamento      ADD COLUMN loja_id UUID REFERENCES lojas(id);
ALTER TABLE plano_contas         ADD COLUMN loja_id UUID REFERENCES lojas(id);

UPDATE fornecedores       SET loja_id = loja_padrao();
UPDATE categorias_produto SET loja_id = loja_padrao();
UPDATE produtos           SET loja_id = loja_padrao();
UPDATE modelos_cortina    SET loja_id = loja_padrao();
UPDATE modelos_persiana   SET loja_id = loja_padrao();
UPDATE taxas_pagamento    SET loja_id = loja_padrao();
UPDATE plano_contas       SET loja_id = loja_padrao();

ALTER TABLE fornecedores       ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();
ALTER TABLE categorias_produto ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();
ALTER TABLE produtos           ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();
ALTER TABLE modelos_cortina    ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();
ALTER TABLE modelos_persiana   ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();
ALTER TABLE taxas_pagamento    ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();
ALTER TABLE plano_contas       ALTER COLUMN loja_id SET NOT NULL, ALTER COLUMN loja_id SET DEFAULT loja_padrao();

CREATE INDEX idx_fornecedores_loja ON fornecedores (loja_id);
CREATE INDEX idx_categorias_loja   ON categorias_produto (loja_id);
CREATE INDEX idx_produtos_loja     ON produtos (loja_id);
CREATE INDEX idx_taxas_loja        ON taxas_pagamento (loja_id);

-- 5. O que era único no sistema todo passa a ser único DENTRO da empresa.
ALTER TABLE produtos DROP CONSTRAINT produtos_sku_key;
ALTER TABLE produtos ADD CONSTRAINT produtos_loja_sku_key UNIQUE (loja_id, sku);

DROP INDEX uq_categorias_produto_nome;
CREATE UNIQUE INDEX uq_categorias_produto_nome ON categorias_produto (loja_id, COALESCE(pai_id, 0), nome);

ALTER TABLE plano_contas DROP CONSTRAINT plano_contas_codigo_key;
ALTER TABLE plano_contas ADD CONSTRAINT plano_contas_loja_codigo_key UNIQUE (loja_id, codigo);

ALTER TABLE taxas_pagamento DROP CONSTRAINT taxas_pagamento_forma_parcelas_bandeira_key;
ALTER TABLE taxas_pagamento ADD CONSTRAINT taxas_pagamento_loja_forma_parcelas_bandeira_key UNIQUE (loja_id, forma_pagamento, parcelas, bandeira);

-- (Nome de modelo pode repetir desde a 0035: nada a mudar em modelos_cortina e modelos_persiana.)

-- 6. O mesmo cliente (CPF/CNPJ) pode comprar das duas empresas: o CPF/CNPJ é único só dentro da empresa.
ALTER TABLE clientes DROP CONSTRAINT clientes_cpf_cnpj_key;
ALTER TABLE clientes ADD CONSTRAINT clientes_loja_cpf_cnpj_key UNIQUE (loja_id, cpf_cnpj);
