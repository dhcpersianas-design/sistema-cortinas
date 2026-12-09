-- Orçamento "quente" (Gabriel, 09/12/2026): marca, na lista, o orçamento amarelo (aguardando retorno) que está
-- prestes a fechar. Fica só na versão mais nova do projeto; a bolinha amarela com o foguinho animado é a tela.
ALTER TABLE orcamentos ADD COLUMN IF NOT EXISTS quente boolean NOT NULL DEFAULT false;
