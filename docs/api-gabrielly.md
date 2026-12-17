# API da Gabrielly (v1, Fase 1)

Porta de máquina para a agente operar o sistema DHC sem passar pelas telas. As regras são **as mesmas da tela** (validação no servidor, conflito de agenda, intervalo de 2h30, espelhamento na Agenda). Empresas continuam isoladas: o token é de **uma empresa e um usuário**.

## Endereço base e autenticação
- **Base:** o mesmo endereço do sistema, caminho `/api/v1`. Ex.: `https://SEU-DOMINIO/api/v1`. Só **HTTPS** (o proxy envia `X-Forwarded-Proto: https`; sem isso a API responde `403 HTTPS_OBRIGATORIO`).
- **Token:** o Presidente gera em **Administração > Token da API** (só ele). Aparece **uma vez** (formato `dhc_...`); o banco guarda só o hash. Um token ativo por usuário; Presidente e Gerente Geral não recebem token. Revogar vale na hora.
- **Cabeçalho:** `Authorization: Bearer dhc_...`. O cookie de sessão não vale em `/api/v1`, e o token não vale fora dele.
- **Permissões:** as do usuário dono do token (cargo Funcionário: terceirizados, agenda e clientes). Sem permissão na tela, sem permissão na API (`403 SEM_PERMISSAO`).
- **Limite:** 120 leituras e 30 escritas por minuto por token (`429 LIMITE_EXCEDIDO`).
- **Auditoria:** toda escrita entra no log como **"Gabrielly Pazello (API)"**, com `antes` e `depois`.

## Formato
- Sucesso: `{ "sucesso": true, "fuso": "America/Sao_Paulo", ... }`.
- Erro: `{ "sucesso": false, "codigo": "VALIDACAO", "mensagem": "...", "erro": "..." }`. Códigos: `VALIDACAO` (400), `NAO_AUTENTICADO` (401), `SEM_PERMISSAO` (403), `HTTPS_OBRIGATORIO` (403), `NAO_ENCONTRADO` (404), `ROTA_INEXISTENTE` (404), `CONFLITO` (409), `CONFLITO_AGENDA` (409), `EM_ANDAMENTO` (409), `CHAVE_REUTILIZADA` (422), `LIMITE_EXCEDIDO` (429), `ERRO_INTERNO` (500, sem detalhe de banco).
- **Datas e horas:** sempre `America/Sao_Paulo` com deslocamento (`2026-12-18T14:00:00-03:00`). Na entrada vale `2026-12-18T14:00` (lido como São Paulo) ou com deslocamento. Datas de dia: `AAAA-MM-DD`.
- **Idempotency-Key** (opcional, recomendada nas criações): 8 a 120 caracteres. Mesma chave + mesmo corpo devolve o registro já criado (`200`, `"idempotenteRepetido": true`); mesma chave com outro corpo dá `422 CHAVE_REUTILIZADA`.
- **Conflito de agenda:** horário igual ou menos de 2h30 de intervalo devolve `409 CONFLITO_AGENDA` com `conflitos: [...]` e `exigeConfirmacao: true`. Só grava com `"confirmarConflito": true` (decisão do Gabriel).
- **Sem DELETE.** Cancelar sim (com motivo e registro).

## Conferir a conexão
```
GET /api/v1/ping
-> { "sucesso": true, "https": true, "agora": "2026-12-17T10:20:50-03:00", "usuario": { "nome": "Gabrielly Pazello (API)" }, "permissoes": { "terceirizados": true, "agenda": true, "clientes": true } }
```

## Serviços terceirizados (`terceirizados.gerenciar`)
| Rota | O que faz |
|---|---|
| `GET /terceirizados?de=&ate=&situacao=&status=&cliente=` | Lista por período (padrão: hoje + 30 dias). `situacao`: AGENDADO, CONCLUIDO, CANCELADO. `status`: A_RECEBER, RECEBIDO. `cliente`: parte do nome. |
| `GET /terceirizados/tabela-itens` | Tabela de itens e valores (Produto, valorUnidade), só leitura. |
| `GET /terceirizados/:id` | Um serviço. |
| `POST /terceirizados` | Cria. |
| `PATCH /terceirizados/:id` | Edita só o que for enviado. |
| `POST /terceirizados/:id/cancelar` | `{ "motivo": "..." }`. Sai da Agenda e do A receber; não aceita baixa nem edição. Já recebido: estorne a baixa antes. |
| `POST /terceirizados/:id/concluir` | Marca como feito. Não mexe no valor nem na baixa. |

Criar:
```
POST /api/v1/terceirizados          Idempotency-Key: tentativa-20261218-001
{ "dataServico": "2026-12-18", "horaInicio": "14:00", "duracaoHoras": 2,
  "cliente": "Maria Souza", "endereco": "Rua das Flores", "numero": "100",
  "produto": "Persiana Rolô", "quantidade": 2, "totalReceber": 150,
  "extras": [ { "descricao": "Taxa de retorno", "quantidade": 1, "valor": 30 } ],
  "observacoes": "Portaria 24h" }
-> 201 { "sucesso": true, "servico": { "id": "...", "pedido": "0012", "situacao": "AGENDADO", "status": "A_RECEBER", "totalReceber": "180.00", ... } }
```
`horaInicio` (HH:MM) ou `periodo` (`MANHA`, `TARDE`, `DIA_TODO`) são opcionais; sem os dois o serviço fica na faixa "Sem hora definida". `totalReceber` é o valor do serviço principal; o total gravado soma os `extras`. `responsavelId` opcional (padrão: o dono do token).

Mover a data:
```
PATCH /api/v1/terceirizados/{id}   { "dataServico": "2026-12-22" }
```
Conflito:
```
-> 409 { "sucesso": false, "codigo": "CONFLITO_AGENDA", "mensagem": "Horário em conflito ou com menos de 2h30 ...", "conflitos": ["Medição de Maria às 10:00 (menos de 2h30 de intervalo)"], "exigeConfirmacao": true }
```

## Agenda (`medicoes.proprias`)
| Rota | O que faz |
|---|---|
| `GET /agenda?de=&ate=&responsavel=` | Todos os tipos já espelhados: medições/instalações, `reunioes` (inclui ligação e pessoal) e `terceirizados` (os cancelados não aparecem). |
| `POST /visitas` · `GET/PATCH /visitas/:id` · `POST /visitas/:id/cancelar` | Visita = medição existente. Corpo: `clienteId`, `inicio`, `duracaoHoras`, `responsavelId?`, `orcamentoId?`, `observacoes?`, `id?` (UUID seu, repetir não duplica). Concluir a visita continua pelo registro da medição na obra. |
| `POST /compromissos` · `GET/PATCH /compromissos/:id` | `tipo`: `REUNIAO`, `LIGACAO` ou `PESSOAL`. Corpo: `titulo`, `inicio`, `duracaoHoras?`, `local?`, `observacoes?`, `clienteId?`, `responsavelId?`. |
| `POST /compromissos/:id/cancelar` | `{ "motivo": "..." }` |
| `POST /compromissos/:id/concluir` | Marca como realizado. |

```
POST /api/v1/compromissos
{ "tipo": "LIGACAO", "titulo": "Ligar para Maria", "inicio": "2026-12-18T15:00", "duracaoHoras": 0.5, "clienteId": "..." }
-> 201 { "sucesso": true, "compromisso": { "id": "...", "tipo": "LIGACAO", "status": "AGENDADA", "inicio": "2026-12-18T15:00:00-03:00" }, "avisos": [] }
```

## Clientes, só leitura (`clientes.ver`)
- `GET /clientes?busca=maria` (nome ou telefone; mínimo 2 letras ou 4 números; `limite` até 50).
- `GET /clientes/:id`.
Valem as mesmas regras de visibilidade da tela (Funcionário vê todos da empresa).

## Fora desta fase
Orçamentos, Pedidos e Financeiro (Fase 2), exclusão definitiva, catálogo/preço/markup/modelo, envio de WhatsApp ou proposta.

## Se algo não funcionar
- `403 HTTPS_OBRIGATORIO` logo após a implantação: chame `GET /ping` pelo endereço público. Se a cadeia de proxies não repassar `X-Forwarded-Proto`, ajuste o proxy ou, em emergência, defina `API_EXIGIR_HTTPS=false` no Easypanel (volta a aceitar http; use só até corrigir).
- Reversão do banco: `api/db/reversoes/0090_api_gabrielly_reverter.sql`.
