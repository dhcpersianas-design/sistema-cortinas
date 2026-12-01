-- 0035 - Nome de modelo repetido (Gabriel, 01/12/2026).
-- O nome do modelo de cortina e de persiana deixa de ser único: o modelo é identificado pelo id
-- (e pelo título de identificação). Só remove a trava; nenhum dado é alterado ou apagado.
DROP INDEX IF EXISTS modelos_cortina_nome;
DROP INDEX IF EXISTS modelos_persiana_nome;
