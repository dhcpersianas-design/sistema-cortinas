-- 0081 - Financeiro, etapa 2 (Gabriel, 16/12/2026): contas fixas.
-- Evolui despesas_recorrentes (já existente): valor fixo ou variável, conta/cartão de débito, fim e observação.
-- Tudo por empresa (loja_id).
ALTER TABLE despesas_recorrentes
  ADD COLUMN IF NOT EXISTS valor_variavel BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS conta_id       UUID REFERENCES contas_financeiras(id),
  ADD COLUMN IF NOT EXISTS fim            DATE,
  ADD COLUMN IF NOT EXISTS observacoes    TEXT;

-- Mês de conta variável nasce com o valor estimado e fica "a confirmar" até o valor real ser informado.
ALTER TABLE lancamentos_financeiros
  ADD COLUMN IF NOT EXISTS valor_estimado BOOLEAN NOT NULL DEFAULT FALSE;

-- Categorias novas em cada empresa (empresas novas copiam o plano de contas da origem).
INSERT INTO plano_contas (loja_id, codigo, nome, grupo_dre)
  SELECT l.id, v.codigo, v.nome, 'DESPESA_FIXA' FROM lojas l,
    (VALUES ('5.06', 'Financiamento / Emprestimo (parcela principal)'), ('5.07', 'Juros de Financiamento / Emprestimo')) AS v(codigo, nome)
ON CONFLICT (loja_id, codigo) DO NOTHING;
