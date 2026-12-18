-- 0093 - Estoque de insumos (Gabriel, 17/12/2026): deslizante, entretela, garra, terminal.
-- Tudo por empresa (loja_id). O produto continua no catálogo com o mesmo custo unitário (preço e margem não mudam);
-- aqui só nasce o CONTROLE de quanto resta. Unidade de consumo = unidade do produto (UN, ML...); a compra é em pacote/rolo de N unidades.
-- Reversão: api/db/reversoes/0093_estoque_insumos_reverter.sql

-- Item que controla estoque (configuração + saldo atual). "ativo" desliga o controle sem apagar o histórico.
CREATE TABLE estoque_itens (
  produto_id          UUID PRIMARY KEY REFERENCES produtos(id),
  loja_id             UUID NOT NULL REFERENCES lojas(id),
  ativo               BOOLEAN NOT NULL DEFAULT TRUE,
  embalagem           VARCHAR(30) NOT NULL DEFAULT 'pacote',
  fator_embalagem     NUMERIC(14,4) NOT NULL CHECK (fator_embalagem > 0),
  local               VARCHAR(12) NOT NULL DEFAULT 'COSTUREIRA' CHECK (local IN ('COSTUREIRA', 'CASA', 'OUTRO')),
  minimo              NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK (minimo >= 0),
  baixa_em            VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (baixa_em IN ('COSTURA', 'INSTALACAO', 'MANUAL')),
  saldo               NUMERIC(16,4) NOT NULL DEFAULT 0,
  custo_medio         NUMERIC(14,6) NOT NULL DEFAULT 0,
  ultimo_movimento_em TIMESTAMPTZ,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_estoque_itens_loja ON estoque_itens (loja_id) WHERE ativo;

-- Log de TODO movimento. Nunca se apaga: erro se corrige com estorno (movimento contrário ligado ao original).
-- quantidade = variação do saldo na unidade de consumo (entrada +, baixa -, ajuste +/-, estorno = inverso do original).
-- custo_total = dinheiro da compra (entrada) ou custo unitário do produto x quantidade (baixa); só informação.
CREATE TABLE estoque_movimentos (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id        UUID NOT NULL REFERENCES lojas(id),
  produto_id     UUID NOT NULL REFERENCES produtos(id),
  tipo           VARCHAR(10) NOT NULL CHECK (tipo IN ('ENTRADA', 'BAIXA', 'AJUSTE', 'ESTORNO')),
  quantidade     NUMERIC(16,4) NOT NULL,
  saldo_apos     NUMERIC(16,4) NOT NULL,
  custo_unitario NUMERIC(14,6),
  custo_total    NUMERIC(14,2),
  embalagens     NUMERIC(14,4),
  data           DATE NOT NULL,
  motivo         TEXT,
  momento        VARCHAR(10) CHECK (momento IN ('COSTURA', 'INSTALACAO', 'MANUAL')),
  fornecedor_id  UUID REFERENCES fornecedores(id),
  pedido_id      UUID REFERENCES pedidos(id),
  lancamento_id  UUID REFERENCES lancamentos_financeiros(id) ON DELETE SET NULL,
  estorno_de     UUID REFERENCES estoque_movimentos(id),
  estornado_em   TIMESTAMPTZ,
  usuario_id     UUID REFERENCES usuarios(id),
  criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_estoque_mov_item   ON estoque_movimentos (loja_id, produto_id, criado_em DESC);
CREATE INDEX idx_estoque_mov_pedido ON estoque_movimentos (pedido_id) WHERE pedido_id IS NOT NULL;

-- A linha da ordem de compra que é de item com estoque fica na ordem (para a costureira saber o que levar),
-- mas NÃO entra no valor a pagar da ordem: o caixa sai só na compra do pacote.
ALTER TABLE ordem_compra_itens ADD COLUMN estoque BOOLEAN NOT NULL DEFAULT FALSE;

-- Origem nova nos lançamentos: ESTOQUE (compra de pacote/rolo).
ALTER TABLE lancamentos_financeiros DROP CONSTRAINT IF EXISTS lancamentos_financeiros_origem_check;
ALTER TABLE lancamentos_financeiros ADD CONSTRAINT lancamentos_financeiros_origem_check CHECK (origem IN (
  'SINAL', 'SALDO', 'ADITIVO', 'RECEBIDO', 'CARTAO', 'ORDEM_COMPRA', 'INSTALACAO',
  'COMISSAO', 'DEVOLUCAO', 'RECORRENTE', 'MANUAL', 'TERCEIRIZADO', 'FATURA_CARTAO', 'ESTOQUE'));

-- Conta 3.06 por empresa: compra de insumos em estoque (CMV pelo caixa; o custo do pedido segue pelo custo unitário).
INSERT INTO plano_contas (loja_id, codigo, nome, grupo_dre)
  SELECT l.id, '3.06', 'Compra de insumos em estoque', 'CMV' FROM lojas l
ON CONFLICT (loja_id, codigo) DO NOTHING;
