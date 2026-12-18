# Atendimento WhatsApp com IA (base, Ver. 0.0.136)

API oficial da Meta (WhatsApp Cloud API), sem n8n, sem WhatsApp Web. Esta etapa (PR 1 de 4) recebe, guarda e envia mensagens e traz o painel
(pausa geral e por conversa, teto de gasto, log). O robô (Claude) entra no PR 2. Plano completo: projeto, `whatsapp-ia/plano-atendimento-whatsapp-ia.md`.

## Configurar (Gabriel)
1. No Easypanel, na API, crie as variáveis `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (ver docs/deploy-easypanel.md). Comece com o **número de teste** da Meta.
2. No app da Meta (produto WhatsApp > Configuração), cadastre o webhook: URL `https://SEU-DOMINIO/api/whatsapp/webhook`, token de verificação igual a `WHATSAPP_VERIFY_TOKEN`, assine o campo **messages**.
3. Em Administração > Atendimento IA > Controles, confira os 5 itens verdes.

## Regras
- Webhook público, mas só grava com assinatura `X-Hub-Signature-256` válida (HMAC-SHA256 do corpo cru com o App Secret). Sem ela: 401.
- Só o `phone_number_id` configurado; mensagens repetidas da Meta são ignoradas (único por empresa + wamid).
- Tudo por empresa; a empresa nasce com a **pausa geral ligada** e modo TESTE.
- Texto livre só dentro de 24 h da última mensagem do cliente.
- Teto da IA: 80% avisa no chat (uma vez no mês), 100% liga a pausa geral; volta só com o teto aumentado.
- Log (`wa_acoes_robo`) nunca guarda token nem o texto das mensagens.

## Reversão
`api/db/reversoes/0094_whatsapp_ia_reverter.sql` (apaga conversas, mensagens e uso; faça backup antes).
