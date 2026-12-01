-- 0026 - Título de identificação do modelo de cortina (Gabriel, 01/12/2026).
-- Só para quem monta o orçamento achar o modelo rápido: aparece entre [ ] nos cards e na escolha
-- do modelo. NUNCA vai para o item do orçamento, a proposta (PDF) ou o cliente. Opcional: modelos
-- antigos ficam sem título e continuam funcionando.
ALTER TABLE modelos_cortina ADD COLUMN titulo VARCHAR(60);
