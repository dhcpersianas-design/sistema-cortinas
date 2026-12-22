-- 0100 - Atalhos de teclado da empresa (Gabriel, 22/12/2026): só as teclas que o Presidente trocou (id da ação -> "Alt+X").
-- NULL = tudo no padrão do sistema. Só acrescenta uma coluna; nenhum dado existente é alterado.
-- Reversão: api/db/reversoes/0100_atalhos_teclado_reverter.sql
ALTER TABLE lojas ADD COLUMN atalhos_teclado JSONB;
