-- 0068 - Novo layout de PDF "PREMIUM" (proposta com cabeçalho de logo, tabela de itens, resumo e termo de aceite). Os layouts existentes não mudam.
ALTER TABLE config_pdf DROP CONSTRAINT IF EXISTS config_pdf_layout_check;
ALTER TABLE config_pdf ADD CONSTRAINT config_pdf_layout_check CHECK (layout IN ('ATUAL', 'EXECUTIVO', 'CARTOES', 'FICHA', 'FORMAL', 'PREMIUM'));
-- Cores extras do layout Premium (escura = cabeçalho da tabela/termo/título; fundo = faixa do topo e caixas). NULL = calculadas a partir da principal.
ALTER TABLE config_pdf
  ADD COLUMN cor_escura CHAR(7) CHECK (cor_escura ~ '^#[0-9A-F]{6}$'),
  ADD COLUMN cor_fundo  CHAR(7) CHECK (cor_fundo  ~ '^#[0-9A-F]{6}$');
