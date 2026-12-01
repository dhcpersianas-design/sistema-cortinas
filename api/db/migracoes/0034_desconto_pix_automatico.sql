-- 0034 - Desconto do PIX automático (Gabriel, 01/12/2026).
-- O desconto do pagamento à vista no PIX passa a ser sempre o máximo que mantém a margem saudável
-- (margem verde), calculado a cada vez que o orçamento é gravado. Fica guardado aqui para o PDF, o
-- link do cliente e o pedido usarem o mesmo valor, qualquer que seja a forma escolhida.
-- NULL = orçamento gravado antes desta regra (o PDF usa o desconto digitado, como antes).
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS desconto_pix_valor NUMERIC(14,2);
-- Chave liga/desliga (1 = automático, 0 = só o desconto digitado pelo vendedor, como antes).
INSERT INTO parametros_sistema (loja_id, chave, valor, vigente_desde)
  SELECT id, 'DESCONTO_PIX_AUTOMATICO', 1, '2026-01-01' FROM lojas
ON CONFLICT (loja_id, chave, vigente_desde) DO NOTHING;
