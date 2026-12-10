-- 0068 - Novo layout de PDF "PREMIUM" (proposta com cabeçalho de logo, tabela de itens, resumo e termo de aceite). Os layouts existentes não mudam.
ALTER TABLE config_pdf DROP CONSTRAINT IF EXISTS config_pdf_layout_check;
ALTER TABLE config_pdf ADD CONSTRAINT config_pdf_layout_check CHECK (layout IN ('ATUAL', 'EXECUTIVO', 'CARTOES', 'FICHA', 'FORMAL', 'PREMIUM'));
