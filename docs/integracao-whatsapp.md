# Integração: vendedor técnico do WhatsApp

Rotas `/api/integracao/*` para o n8n (Chatwoot + Redis + Groq) montar orçamentos pelo motor oficial do ERP.
Base: *Documento de Orientação Técnica — Vendedor Automático DHC (ERP v0.0.79)*, seção 5.

## Regras

- **Nenhum cálculo fora do ERP.** Toda gravação passa por `salvarDocumento` (o mesmo caminho da tela): motor, instalação global,
  controles da casa toda (`distribuirControlesCasa`), PIX, semáforo, auditoria.
- **Dois tokens** (`Authorization: Bearer <token>`; o servidor guarda só o SHA-256):
  - **Agente** (Workflow 1 e REVISAR): age como a conta Funcionário do robô. Cria cliente e orçamento em RASCUNHO, edita itens,
    gera PDF de conferência, avisa o Presidente. Recebe 403 em condições e envio.
  - **Controle** (Workflow 2, APROVAR/DESC): age como a conta ADMIN do Presidente. Muda condições, libera margem/PIX e envia (congela).
- **Sigilo:** resposta ao agente nunca leva custo, margem, cor do semáforo, teto de desconto nem taxa. Em vez disso,
  `supervisao: { precisa_supervisor, codigos }` com `LIBERACAO_PENDENTE`, `REVISAO_COMERCIAL` (amarelo), `ALERTA_CRITICO`,
  `PRODUTO_SOB_CONSULTA`, `PRODUTO_EM_FALTA`, `PRODUTO_FORA_DE_LINHA`. Margem e semáforo só em `controle_interno`
  (token de controle, rota A) e em `nota_privada` / `orcamento` da notificação ao supervisor.
- **Idempotência:** mande `Idempotency-Key` (id da mensagem do Chatwoot); repetir a chamada não duplica item nem orçamento.
- Operações no mesmo orçamento rodam uma de cada vez (fila por orçamento no processo da API).

## Rotas

`:ref` aceita o UUID do orçamento ou o código (`ORC-2026-0042` ou só `0042`, que vira a versão mais nova).

| # | Tool | Rota | Token |
|---|---|---|---|
| 1 | buscar_cliente | `GET /api/integracao/clientes?whatsapp=&busca=` | agente |
| 2 | cadastrar_cliente | `POST /api/integracao/clientes` | agente |
| 3 | buscar_catalogo | `GET /api/integracao/catalogo?tipo=&q=` (`modelo_cortina`, `modelo_persiana`, `tecido`, `persiana`, `trilho`, `servico`) | ambos |
| 4 | criar_orcamento | `POST /api/integracao/orcamentos` | agente |
| 5 | adicionar_item_orcamento | `POST /api/integracao/orcamentos/:ref/itens` | agente |
| 6 | editar_item_orcamento | `PATCH /api/integracao/orcamentos/:ref/itens/:itemId` (409 fora de rascunho) | agente |
| 7 | remover_item_orcamento | `DELETE /api/integracao/orcamentos/:ref/itens/:itemId` (409 fora de rascunho) | agente |
| 8 | criar_nova_versao | `POST /api/integracao/orcamentos/:ref/nova-versao` | agente |
| 9 | gerar_pdf_rascunho | `GET /api/integracao/orcamentos/:ref/pdf?mostrar_medidas=false` (binário PDF) | ambos |
| 10 | notificar_supervisor | `POST /api/integracao/notificacoes-supervisor` | agente |
| A | leitura | `GET /api/integracao/orcamentos/:ref` | ambos (margem só no controle) |
| B | condições | `PATCH /api/integracao/orcamentos/:ref/condicoes` | controle |
| C | enviar | `POST /api/integracao/orcamentos/:ref/enviar` | controle |

Notas:

- **Persiana:** `modelo_id` é o id do modelo pronto **ou** o SKU da persiana do catálogo (sem modelo).
- **Cortina motorizada com forro** (2 trilhos) só por modelo pronto.
- **notificar_supervisor** devolve `para_agente` (o que volta ao Groq) e `nota_privada` (o n8n posta direto no Chatwoot,
  sem passar pelo modelo). No n8n, implemente essa Tool como sub-workflow que devolve só `para_agente`.
  Também avisa o Presidente no Chat interno (sem margem).
- **APROVAR/DESC:** `PATCH condicoes` (com `desconto_pix_pct` se houver) e `POST enviar` com `liberacao_administrador: true`.
  Sem a flag, envio com margem vermelha ou PIX acima de 7% devolve 409 com os motivos. Repetir o envio devolve `ja_enviado: true`.
  Aceite comando de Nota Privada só do usuário do Presidente no Chatwoot (lista de `sender.id`).

## Ativar em produção (Easypanel)

1. Crie a conta Funcionário do robô (ex.: robo@) na tela Equipe e copie o id dela; copie também o id da sua conta ADMIN.
2. Gere dois tokens longos (ex.: `openssl rand -base64 48`). No n8n, guarde cada um numa credencial *Header Auth*.
3. No serviço da API, preencha `INTEGRACAO_TOKEN_AGENTE_HASH` e `INTEGRACAO_TOKEN_CONTROLE_HASH` com o SHA-256 de cada token
   (`echo -n 'TOKEN' | sha256sum`), `INTEGRACAO_USUARIO_ID` e `INTEGRACAO_ADMIN_ID`.
