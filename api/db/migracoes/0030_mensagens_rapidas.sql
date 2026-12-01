-- 0030 - Mensagens rápidas para o WhatsApp (pedido do Gabriel, 01/12/2026).
-- Cliente chega pelo WhatsApp (anúncio) e o Gabriel está ocupado (instalando, por exemplo):
-- mensagens prontas, NUMERADAS na ordem de envio, para copiar ou abrir no WhatsApp com 1 toque.
-- O administrador cria, edita, reordena e exclui. Todos os usuários usam.
--
-- Variáveis trocadas na hora de enviar (tela /mensagens-rapidas):
--   {nome}      primeiro nome do cliente (se ficar vazio, some junto com a vírgula: "Olá!")
--   {saudacao}  Bom dia / Boa tarde / Boa noite (horário de Curitiba)
--   {vendedor}  primeiro nome de quem está enviando
--   {loja}      nome da loja (o mesmo da proposta em PDF)
--   {instagram} Instagram da loja (se vazio, a linha inteira sai)
CREATE TABLE mensagens_rapidas (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loja_id       UUID NOT NULL REFERENCES lojas(id),
  ordem         INTEGER NOT NULL,
  titulo        VARCHAR(60) NOT NULL,
  texto         TEXT NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 1500),
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX mensagens_rapidas_loja ON mensagens_rapidas (loja_id, ordem);

-- Conjunto inicial sugerido (o Gabriel ajusta pelo sistema). Sem preço e sem promessa fora das
-- decisões do projeto: proposta vale 15 dias; entrega em 14 dias úteis depois da conferência das medidas;
-- crédito em até 12x (a taxa fica embutida, por isso não se fala em "sem juros").
INSERT INTO mensagens_rapidas (loja_id, ordem, titulo, texto)
SELECT l.id, m.ordem, m.titulo, m.texto
FROM lojas l
CROSS JOIN (VALUES
  (1, 'Boas-vindas', E'{saudacao}, {nome}! Tudo bem? 😊\nAqui é {vendedor}, da {loja}. Obrigado pelo contato e pelo interesse nas nossas cortinas e persianas sob medida!\nVou te ajudar com o seu orçamento.'),
  (2, 'O que você precisa', E'Para eu preparar o seu orçamento, me conta, por favor:\n1. Qual produto procura (cortina, persiana rolô, double vision, romana, vertical, horizontal...)\n2. Para qual ambiente (sala, quarto, escritório...)\n3. Medidas aproximadas de cada janela (largura x altura)\n4. Se puder, fotos da janela e do local\nSe ainda não sabe qual modelo escolher, sem problema: eu te ajudo a decidir.'),
  (3, 'Como funciona', E'Funciona assim:\n• Com as medidas aproximadas e as fotos, eu preparo a sua proposta (válida por 15 dias).\n• Aprovando, fazemos a medição exata no local.\n• O prazo de entrega é de 14 dias úteis depois da confirmação das medidas.\n• A instalação é feita pela nossa equipe.'),
  (4, 'Formas de pagamento', E'Formas de pagamento: PIX, dinheiro, cartão de débito ou cartão de crédito em até 12x.\nAs condições ficam descritas na proposta.'),
  (5, 'Aviso de retorno', E'Recebi suas informações, obrigado! 🙌\nNeste momento estou em atendimento, mas já anotei tudo. Assim que terminar, preparo a sua proposta e te retorno por aqui.\nEnquanto isso, veja alguns trabalhos nossos no Instagram: {instagram}'),
  (6, 'Lembrete (sem resposta)', E'Oi, {nome}! Tudo bem?\nPassando para saber se conseguiu separar as medidas ou as fotos das janelas. Assim que me enviar, preparo a sua proposta.\nSe preferir, podemos agendar uma visita para medir no local.'),
  (7, 'Lembrete da proposta', E'Oi, {nome}! Conseguiu ver a proposta que te enviei?\nLembrando que ela vale por 15 dias. Se quiser ajustar algum item, modelo ou cor, é só me falar que eu refaço.')
) AS m(ordem, titulo, texto);
