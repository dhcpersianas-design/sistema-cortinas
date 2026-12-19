# Atendimento WhatsApp com IA (base 0.0.136, robô 0.0.137)

API oficial da Meta (WhatsApp Cloud API), sem n8n, sem WhatsApp Web. Esta etapa (PR 1 de 4) recebe, guarda e envia mensagens e traz o painel
(pausa geral e por conversa, teto de gasto, log). O robô (Claude) entra no PR 2. Plano completo: projeto, `whatsapp-ia/plano-atendimento-whatsapp-ia.md`.

## Configurar (Gabriel)
1. No Easypanel, na API, crie as variáveis `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (ver docs/deploy-easypanel.md). Comece com o **número de teste** da Meta.
2. No app da Meta (produto WhatsApp > Configuração), cadastre o webhook: URL `https://SEU-DOMINIO/api/whatsapp/webhook`, token de verificação igual a `WHATSAPP_VERIFY_TOKEN`, assine o campo **messages**.
3. Em Administração > Atendimento IA > Controles, confira os 5 itens verdes.
4. Links do site no robô (0.0.151): `WHATSAPP_NUMEROS_TESTE` = ids dos números **de teste** (vírgula). O webhook grava em cada conversa o número que recebeu a mensagem (`wa_conversas.numero_meta_id`); só conversa cujo número está nessa lista é TESTE e pode receber link de rascunho. Sem a variável, ou com número fora da lista, a conversa é REAL e só recebe link oficial. Ao colocar o número real em `WHATSAPP_PHONE_NUMBER_ID`, tire-o da lista.

## Regras
- Webhook público, mas só grava com assinatura `X-Hub-Signature-256` válida (HMAC-SHA256 do corpo cru com o App Secret). Sem ela: 401.
- Só o `phone_number_id` configurado; mensagens repetidas da Meta são ignoradas (único por empresa + wamid).
- Tudo por empresa; a empresa nasce com a **pausa geral ligada** e modo TESTE.
- Texto livre só dentro de 24 h da última mensagem do cliente.
- Teto da IA: 80% avisa no chat (uma vez no mês), 100% liga a pausa geral; volta só com o teto aumentado.
- Log (`wa_acoes_robo`) nunca guarda token nem o texto das mensagens.

## Reversão
`api/db/reversoes/0094_whatsapp_ia_reverter.sql` (apaga conversas, mensagens e uso; faça backup antes).

## Robô (PR 2, Ver. 0.0.137, sem migração)
- Cérebro: API do Claude (`ANTHROPIC_API_KEY`), modelo da tela Controles (padrão `claude-sonnet-5-5`). Sem a chave o robô fica desligado.
- Manual da Gabrielly em `api/assets/whatsapp/manual-robo-vN.md`; vale o maior N (hoje v3, Ver. 0.0.142). O prompt (com cache) vai da seção 1 até antes da primeira seção marcada "fora do prompt" (roteiros de teste: 10 na v1, 11 na v2; os exemplos de tom da seção 10 da v2 entram). A v3 não numera as seções: o prompt começa depois do título "## Prompt do robô" (a "Instrução ao dev" fica fora) e vai até "## Roteiros de teste, fora do prompt". Mudar o manual = arquivo novo; a conversa registra a versão.
- Manual v2 no código: resposta sempre em UMA mensagem (parágrafos são juntados), frases fixas sem nome da equipe ("Já te retorno por aqui com isso."), fora do horário pede só nome e foto, rascunho com nome (ou o do perfil do WhatsApp), o que quer resolver, ambiente e medida ou foto (bairro e produto opcionais; ficha ganhou `endereco`, só para visita).
- Manual v3 no código (0.0.142): filtro de saída deixa passar só o percentual da tela solar (1%, 3%, 5%, quando a mensagem fala de "tela solar", "tela" ou "abertura" e não fala de dinheiro: desconto, juros, acréscimo, Pix, parcela, preço, valor, barato, R$; ajuste da 0.0.143) e do blackout (70% ou 100%, colado à palavra). Qualquer outro % continua bloqueando. Novo motivo de chamada `FOTOS_NOSSAS` (pediu fotos ou referências da DHC). Correções de 19/12 (0.0.144): atalho "fechado" ignora contexto de produto (tecido/luz); `acharClientePorTelefone` reconhece o cadastro antigo sem o 9 quando a Meta manda com o 9; faixa de medida de PERSIANA (cobre o painel) vai a 6 m de largura; painel mostra o motivo da chamada (lista, conversa, log).
- Modos: **Teste** responde; **Sombra** só grava a sugestão (`wa_sugestoes`, tela no PR 3); **Automático** ainda não responde (PR 4).
- Ciclo: a cada 3 s pega conversas com mensagem do cliente sem resposta e 8 s de silêncio, junta as mensagens picadas, uma conversa por vez. Máx. 6 rodadas de ferramenta, 20 chamadas/hora e 80/dia por conversa.
- Ferramentas: `registrar_ficha` (log), `criar_cliente_e_rascunho` (serviço da tela, usuário Atendente `WHATSAPP_USUARIO_ID`, rascunho VAZIO com a ficha nas observações internas), `chamar_gabriel`, `encerrar_conversa`. Não há ferramenta de preço, proposta, PDF, link de pagamento, financeiro, custo ou agenda.
- Travas em código (`robo/filtro.ts`): travessão vira vírgula; preço, percentual, parcela calculada, "grátis", custo, outra empresa, fingir humano, data confirmada e pedido de dado sensível BLOQUEIAM o envio e passam ao Gabriel. Atalhos sem IA para pedido de pessoa, desconto e fechamento. Medida fora da faixa: pede confirmação; persistindo, chama o Gabriel.
- Fora do horário (padrão 22h às 7h): uma confirmação de recebimento (origem SISTEMA, sem IA); de manhã continua.
- Custo: cada chamada grava tokens e R$ em `wa_uso`, ligada à primeira mensagem enviada; teto de 80%/100% conferido a cada chamada.
- Chamado ao Gabriel: conversa vira "Aguardando Gabriel", registro `CHAMOU_GABRIEL` e aviso no #Geral do chat do Sistema.
