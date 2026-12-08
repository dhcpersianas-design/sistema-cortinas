-- 0047 - Texto padrão das "Observações internas" do orçamento, por empresa (Gabriel, 08/12/2026).
-- Entra preenchido em todo orçamento NOVO (editável) e nunca vai para o PDF, link ou WhatsApp.
-- Nasce vazio: o administrador cola o texto em Empresas (o repositório é público, então dados bancários não ficam no código).
ALTER TABLE lojas ADD COLUMN IF NOT EXISTS obs_internas_padrao text;
