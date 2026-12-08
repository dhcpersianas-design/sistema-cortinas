-- Mostrar medidas (L x A) no PDF do cliente; padrão LIGADO (orçamentos antigos mantêm as medidas).
ALTER TABLE orcamentos ADD COLUMN mostrar_medidas_pdf BOOLEAN NOT NULL DEFAULT TRUE;
