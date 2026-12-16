-- 0076 - Serviços terceirizados: serviços adicionais no mesmo registro (Gabriel, 16/12/2026).
-- Ex.: instalação do modelo X + taxa de retorno + outras instalações. Lista de {descricao, quantidade, valor};
-- total_receber passa a ser a SOMA do serviço principal com os adicionais (calculado no servidor).
ALTER TABLE servicos_terceirizados ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '[]'::jsonb;
