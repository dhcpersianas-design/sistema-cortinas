-- Pente fino 09/12/2026: prazo padrão de entrega é 12 dias úteis para qualquer produto (Gabriel).
-- As mensagens rápidas ([CONT-5] e "Como funciona") ainda diziam 14.
UPDATE mensagens_rapidas SET texto = REPLACE(texto, '14 dias úteis', '12 dias úteis')
 WHERE texto LIKE '%14 dias úteis%';
