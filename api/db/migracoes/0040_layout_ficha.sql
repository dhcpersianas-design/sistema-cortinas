-- 0040 - Novo layout de PDF "FICHA" (ficha técnica, 2ª empresa). Os layouts existentes não mudam.
ALTER TABLE config_pdf DROP CONSTRAINT IF EXISTS config_pdf_layout_check;
ALTER TABLE config_pdf ADD CONSTRAINT config_pdf_layout_check CHECK (layout IN ('ATUAL', 'EXECUTIVO', 'CARTOES', 'FICHA'));
