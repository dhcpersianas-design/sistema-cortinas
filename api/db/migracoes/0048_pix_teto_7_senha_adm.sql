-- 0048 - Desconto PIX: 5% padrão, até 7% o vendedor libera, acima de 7% só com a senha do administrador (Gabriel, 08/12/2026).
-- Só orçamentos novos (tabela comercial 2). Guarda o desconto do PIX em % da base (produtos e confecção) e o valor liberado pelo adm.
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS desconto_pix_pct_base NUMERIC(6,2);
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS liberado_pix_pct_base NUMERIC(6,2);
UPDATE parametros_sistema SET valor = '7' WHERE chave = 'PIX_DESCONTO_TETO_PCT' AND valor = '8';
