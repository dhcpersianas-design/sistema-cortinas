-- 0049 - Bloco "Pague com PIX / no cartão" no PDF da proposta (Gabriel, 08/12/2026).
-- Chave PIX, recebedor e InfiniteTag ficam POR EMPRESA (tela Empresas). Nada disso vai no código: o repositório é público.
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS pix_chave text;
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS pix_nome text;
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS pix_cidade text;
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS infinitepay_tag text;
-- Quando o pagamento no PDF foi configurado pela 1ª vez: só orçamentos criados depois dessa data ganham o bloco (os antigos não mudam).
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS pagamento_pdf_desde timestamptz;

-- Link do cartão (InfinitePay) gerado por orçamento; guarda o valor e a tag para só gerar outro se mudarem.
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS link_cartao_url text;
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS link_cartao_valor numeric(12, 2);
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS link_cartao_tag text;
