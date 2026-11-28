-- 0020 - Regras de instalação por linha de persiana (Gabriel, 28/11/2026).
--
-- Cada categoria pode dizer qual serviço de instalação vale para a persiana manual e para a
-- motorizada. Vazio = usa o da categoria de cima; nenhuma tem = padrão SRV-002 / SRV-003.
-- O produto ainda pode ter a sua própria exceção (metadata_tecnica.skus.instalacaoManual/Motorizada).
ALTER TABLE categorias_produto
  ADD COLUMN instalacao_manual_sku     VARCHAR(30),
  ADD COLUMN instalacao_motorizada_sku VARCHAR(30);
