-- 0092 - Meta do mês (Gabriel, 17/12/2026): meta de GANHO LÍQUIDO mensal, no Financeiro e na tela inicial.
-- A meta fica em parametros_sistema (chave META_MENSAL_LIQUIDA, vigente_desde = 1º dia do mês em que passou a valer),
-- então mudar a meta não reescreve os meses passados. Nenhum valor é chumbado: o Presidente cadastra na tela.
-- Aqui só entram duas contas de receita por empresa, para lançar valor fixo mensal e comissão recebidos com categoria própria.
-- Reversão: api/db/reversoes/0092_meta_mensal_reverter.sql
INSERT INTO plano_contas (loja_id, codigo, nome, grupo_dre)
  SELECT l.id, x.codigo, x.nome, 'RECEITA' FROM lojas l,
    (VALUES ('1.06', 'Valor Fixo Mensal'), ('1.07', 'Comissao Recebida')) AS x(codigo, nome)
ON CONFLICT (loja_id, codigo) DO NOTHING;
