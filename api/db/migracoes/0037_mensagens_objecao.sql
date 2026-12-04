-- 0037 - Respostas para objeções do cliente nas Mensagens rápidas (pedido do Gabriel, 04/12/2026).
-- 5 mensagens identificadas por [CONT-1] a [CONT-5] no título, entram no fim da lista de cada loja.
-- Sem prometer desconto (nada de 7%/8%), sem margem nem taxa: só as condições que a proposta já mostra.
-- Não duplica: se a loja já tem algum título [CONT-n], aquele não entra de novo.
INSERT INTO mensagens_rapidas (loja_id, ordem, titulo, texto)
SELECT l.id,
       (SELECT COALESCE(MAX(x.ordem), 0) FROM mensagens_rapidas x WHERE x.loja_id = l.id) + m.n,
       m.titulo, m.texto
FROM lojas l
CROSS JOIN (VALUES
  (1, '[CONT-1] Achei caro', E'Entendo, {nome}! Obrigado por me falar. 😊\nNossas cortinas e persianas são feitas sob medida para a sua janela, com medição no local, instalação pela nossa equipe e garantia.\nPara facilitar, temos desconto à vista no PIX e parcelamento sem juros no cartão (as condições estão na proposta).\nSe preferir, também monto uma opção com outro modelo ou tecido para chegar num valor mais confortável. Quer que eu faça?'),
  (2, '[CONT-2] Vou pensar', E'Claro, {nome}, fique à vontade! 😊\nSe ficou alguma dúvida sobre modelo, cor, medida ou pagamento, me fala que eu te explico. Às vezes um detalhe faz toda a diferença na escolha.\nLembrando que a proposta vale por 15 dias. Posso te chamar em alguns dias para saber o que achou?'),
  (3, '[CONT-3] Achei mais barato', E'Obrigado por me contar, {nome}!\nVale comparar com atenção, porque nem sempre as propostas incluem a mesma coisa. Confira se a outra tem:\n• o mesmo modelo, tecido e acionamento\n• medição no local e instalação inclusas\n• garantia do produto\nSe quiser, me manda a outra proposta que eu comparo item por item com você.'),
  (4, '[CONT-4] Vou falar com cônjuge/sócio', E'Claro, {nome}! Decisão da casa a gente toma junto. 😊\nSe ajudar, explico a proposta para vocês dois: por aqui, por ligação ou numa visita.\nVeja também alguns trabalhos nossos: {instagram}\nQuando conversarem, me conta o que acharam?'),
  (5, '[CONT-5] Prazo de entrega', E'Entendo a pressa, {nome}!\nComo tudo é feito sob medida, o prazo de entrega é de 14 dias úteis depois da confirmação das medidas no local.\nQuanto antes aprovar, antes a gente agenda a medição e o seu pedido já entra na produção. Quer que eu veja um horário para medir?')
) AS m(n, titulo, texto)
WHERE NOT EXISTS (
  SELECT 1 FROM mensagens_rapidas e WHERE e.loja_id = l.id AND e.titulo LIKE '[CONT-' || m.n || ']%'
);
