-- Mostrar medidas (L x A) no PDF do cliente.
-- Orçamentos que já existem mantêm as medidas (TRUE); os novos nascem com o padrão DESLIGADO (FALSE).
-- Orçamento APROVADO (cliente fechou) sempre mostra as medidas no PDF, independentemente desta chave.
ALTER TABLE orcamentos ADD COLUMN mostrar_medidas_pdf BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE orcamentos ALTER COLUMN mostrar_medidas_pdf SET DEFAULT FALSE;
