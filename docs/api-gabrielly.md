# API da Gabrielly (v1, Fases 1 e 2)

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

## Conferir a conexão e ler este documento
- `GET /api/v1/docs`: devolve este documento (Markdown) na versão em vigor.

```
GET /api/v1/ping
-> { "sucesso": true, "https": true, "agora": "2026-12-17T10:20:50-03:00", "usuario": { "nome": "Gabrielly Pazello (API)" }, "versaoSistema": "0.0.126",
     "permissoes": { "terceirizados": true, "agenda": true, "clientes": true, "orcamentos": true, "pedidos": true, "financeiro": true, "chat": true, "social": true, "socialEditar": true, "podeVerCustos": true } }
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
| `GET /terceirizados/relatorio?mes=AAAA-MM` | **Relatório do mês em leitura** (padrão: mês atual; ou `de`/`ate`; `empresa` filtra por parte do nome). Devolve `totais` (serviços, peças, totalReceber, recebido, aReceber, cancelados), `porEmpresa` e `pendencias`: `semEndereco` (vazio ou "-", "a definir"...) e `semHora` (agendado sem hora e sem período). "Empresa" é o campo Cliente do serviço. Cancelado não entra nos totais. |

**Extras e taxa de retorno:** `PATCH /terceirizados/:id` com `"extras": [{ "descricao": "Taxa de retorno", "quantidade": 1, "valor": 30 }]` (a lista inteira substitui a anterior; o total soma o principal + extras). **Observação:** o campo `observacoes` (até 1000 letras) serve para a observação do pedido da fábrica; um campo separado exigiria migração e não foi criado.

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

### Agenda inteligente (só leitura, `medicoes.proprias`)
Mesmas regras e mesmo código da Agenda por proximidade da tela. **A base residencial do Presidente nunca sai**: nem endereço, nem coordenada, nem traçado do mapa; só distâncias e tempos **estimados** (sem trânsito). Nada é remarcado por estas rotas (aceitar uma sugestão continua na tela, com a confirmação do Presidente). A logística considera a Agenda do **Presidente**; o resto vale para qualquer responsável.
| Rota | O que faz |
|---|---|
| `GET /agenda/sugestoes?de=&ate=` | Sugestões de agrupar (padrão: 7 dias a partir de hoje): instalação+instalação e visita **antes** de instalação, raio e economia mínima vigentes, com `economia` (km, min, reais se houver consumo e preço cadastrados), `entreKm`, `aproximada`. Usa só distâncias já guardadas (`pendentesDeDistancia` conta as que ainda faltam). |
| `GET /agenda/rota?dia=&responsavel=` | Rota do dia na ordem do relógio: `paradas` com `ordem`, `de`/`ate`, `trechoKm`, `trechoMin` (da parada anterior ou da base), `volta` e `total`. Sem `responsavel` = o Presidente da empresa. |
| `GET /agenda/janelas-livres?dia=&duracaoHoras=1&tipo=INSTALACAO&responsavel=` | **Horários de início possíveis** do dia (07:00 a 19:00, de 30 em 30 min) pelas regras: sem sobreposição, **2h30 do fim ao início**, exceção manhã+tarde e visita antes da instalação. Devolve `janelasLivres` (`inicioDe`, `inicioAte`, `terminaAte`), `iniciosPossiveis` e `ocupados`. `tipo`: MEDICAO (visita), INSTALACAO, REUNIAO, TERCEIRIZADO. Responsável padrão: dono do token. |

## Clientes (`clientes.ver` para ler, `clientes.editar` para gravar)
Criar e editar passam pelo **mesmo serviço da tela**: mesma validação (telefone com DDD, CPF/CNPJ com dígitos conferidos, UF), WhatsApp e CPF/CNPJ únicos e a mesma trava de edição concorrente. Valem as regras de visibilidade da tela.

| Rota | O que faz |
|---|---|
| `GET /clientes?busca=maria&limite=` | Nome ou telefone (mínimo 2 letras ou 4 números; até 50). |
| `GET /clientes/duplicado?telefone=&documento=` | **Chame antes de criar.** Compara pelos 8 últimos dígitos (tolera 55, 0 e nono dígito). `{ existe, clientes:[{id,nome,telefone,ativo}], outrosVendedores }`. |
| `GET /clientes/:id` | Ficha com o endereço (`cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`). |
| `POST /clientes` | Cria. Aceita `Idempotency-Key` e `id` (UUID seu). Duplicado: `409 CLIENTE_DUPLICADO` com `clienteId`. |
| `PATCH /clientes/:id` | Edita só o que for enviado, inclusive o endereço. Transferir vendedor e inativar seguem **só com o Presidente** (`403`). `atualizadoEmBase` opcional: se o cadastro mudou depois, `409 CONFLITO`. |
| `GET /clientes/:id/historico` | `orcamentos`, `pedidos`, `instalacoes`, `visitas`, `reunioes` e `ultimaInteracao` (fato mais recente já ocorrido; compromisso futuro não conta). |

```
POST /api/v1/clientes   Idempotency-Key: cli-20261218-001
{ "nomeCompleto": "Maria Souza", "telefoneWhatsapp": "(11) 98765-4321", "documento": "123.456.789-09",
  "cep": "01001-000", "logradouro": "Rua das Flores", "numero": "100", "bairro": "Centro", "cidade": "São Paulo", "uf": "SP", "obsAcessoInstalacao": "Portaria 24h" }
-> 201 { "sucesso": true, "cliente": { "id": "...", ... }, "jaExistia": false }
```
O cadastro tem **um endereço por cliente** (o da tela); o endereço de um compromisso específico se informa no próprio compromisso. Excluir cliente não existe na API.

## Orçamentos (`orcamentos.proprios`) — Fase 2
Só **rascunho**. Nada é enviado ao cliente, não muda status, não dá desconto, não libera margem, não gera link nem WhatsApp, e **não há DELETE**. O cálculo é o mesmo da tela (motor, catálogo, instalação, PIX, semáforo).

| Rota | O que faz |
|---|---|
| `GET /orcamentos?situacao=&cliente=&busca=&limite=` | Lista (versão mais nova de cada projeto). `situacao`: ATIVOS (padrão), NAO_ENVIADO, AGUARDANDO_RETORNO, PEDIDO_FECHADO, NAO_FECHOU, ARQUIVADOS, TODOS. |
| `GET /orcamentos/parados?dias=7` | Rascunho não enviado ou proposta sem retorno, sem mexer há N dias (`diasParado`). |
| `GET /orcamentos/:ref` | Por id ou código (`ORC-2026-0042`): itens, componentes, totais, semáforo, liberação e `atencao`. |
| `GET /modelos?tipo=CORTINA\|PERSIANA&busca=` | Modelos prontos ativos e aprovados (id para usar no item). |
| `POST /orcamentos` | Cria o rascunho: `{ "clienteId", "titulo"?, "observacoesCliente"?, "observacoesInternas"? }`. Aceita `Idempotency-Key`. |
| `POST /orcamentos/:id/itens/simular` | Mesmo corpo do item. Calcula e **desfaz**: devolve o orçamento COMO FICARIA (`"simulacao": true, "gravado": false`). Não entra na auditoria. |
| `POST /orcamentos/:id/itens` | Inclui o item por modelo pronto (só por UUID do orçamento). Aceita `Idempotency-Key`. |

Item (persiana):
```
POST /api/v1/orcamentos/{id}/itens          Idempotency-Key: item-20261218-001
{ "tipo": "PERSIANA", "ambiente": "Sala", "modeloId": "<id de GET /modelos>", "larguraM": 1.4, "alturaM": "1,6",
  "cor": "Areia", "acionamento": "MANUAL",
  "persiana": { "tipoMedida": "MEDIDA_FINAL", "ladoComando": "ESQUERDO", "alturaComando": "1,50", "enrolamento": "NORMAL",
                "bando": false, "guiaLateral": false, "hubWifi": 0, "dividirPecas": 1, "corComponentes": "Branco" } }
-> 201 { "sucesso": true, "itemId": "...", "orcamento": { "id": "...", "codigo": "ORC-2026-0042", "status": "RASCUNHO", "editavel": true,
         "itens": [ { "id": "...", "ambiente": "Sala", "tipo": "PERSIANA", "valor": "826.80", "componentes": [ { "sku": "PER-001", "quantidade": "2.2400", "precoTotal": "..." } ] } ],
         "totais": { "subtotal": "826.80", "total": "790.96", "totalPix": "...", "semaforo": "VERDE", "margemLiquidaPct": "61.77" }, "liberacao": { ... } },
       "atencao": { "precisaAtencao": false, "componentesSemPreco": [], "alertasDoSistema": [], "produtosIndisponiveis": [], "liberacaoPendente": false, "motivosLiberacao": [] },
       "mostraMargem": true }
```
Cortina: `"tipo": "CORTINA"`, `"cortina": { "folhas": 2, "barraCm": 20, "tipoBarra": "Padrao", "fatorFranzimento": 2.8, "trilhoSku": "...", "corForro": "...", "corTrilho": "..." }` (todos opcionais; o modelo traz tecido, forro, trilho, acessórios e mão de obra).

- **Margem e custo:** `totais.margemLiquidaPct`, `margemBrutaPct`, `custo` e `custoUnitario` só aparecem para quem tem **"Pode ver custos"** (`"mostraMargem": true`). Sem isso vem só o `semaforo`.
- **`atencao`:** `componentesSemPreco` (preço zero), `alertasDoSistema` (alertas do motor, com severidade), `produtosIndisponiveis` (em falta, sob consulta, fora de linha) e `liberacaoPendente`. Use a **simulação** para conferir antes de gravar e sinalizar ao Presidente.
- Orçamento enviado, congelado, aprovado ou de outra versão: `409` com a mensagem. Modelo inexistente ou pendente de aprovação: `400 VALIDACAO`.

### Orçamento inteiro em rascunho (item 4)
Tudo passa pelo mesmo gravador da tela (motor, instalação, PIX, semáforo e liberação), só em **rascunho da versão mais nova**, por **UUID** e com **auditoria "Gabrielly (API)" com antes/depois**. Orçamento enviado/congelado: `409` (use `nova-versao`).

| Rota | O que faz |
|---|---|
| `PATCH /orcamentos/:id/itens/:itemId` | Edita o item (`ambiente`, `modeloId`, `larguraM`, `alturaM`, `cor`, `acionamento`, e os blocos `cortina`, `persiana` ou `servico`). **`motivo` obrigatório** (mín. 3 letras). O que não vier fica como estava. |
| `POST /orcamentos/:id/itens/:itemId/remover` | Tira o item do rascunho. `{ "motivo" }` obrigatório; fica na auditoria do orçamento (não há DELETE). |
| `POST /orcamentos/:id/itens/servico` | Item de **serviço** do catálogo ou **avulso "a combinar"**: `{ "ambiente", "servicoSku", "quantidade", "descricao"?, "valor"? }`. `valor` (preço de 1 unidade) só vale para serviço "a combinar" (ex.: taxa de retorno, andaime); serviço com preço de catálogo recusa `valor`. Mesmas travas de margem. |
| `GET /orcamentos/:id/itens/:itemId/componentes` | Componentes do item com `precoUnitario`, `precoTotal`, `origem`, `quantidadeCalculada`/`quantidadeManual`, `semPreco: true` quando o preço é zero e `ajustes`. Custo só com "Pode ver custos". |
| `POST /orcamentos/:id/itens/:itemId/ajustes` | Ajusta componente: `{ "tipo": "QUANTIDADE"\|"REMOVER"\|"ADICIONAR"\|"SUBSTITUIR", "sku", "quantidade"?, "novoSku"?, "motivo" }`. **`motivo` obrigatório.** A troca refaz o cálculo com o produto novo. Um ajuste por componente (o novo substitui o anterior). |
| `POST /orcamentos/:id/itens/:itemId/ajustes/desfazer` | `{ "sku", "motivo" }`: volta o componente ao cálculo do sistema. |
| `PATCH /orcamentos/:id/condicoes` | `validadeAte`, `formaPagamento`, `parcelas` (2 a 12 no crédito parcelado), `prazoEntregaDias`, `garantiaTexto`, `condicoesPagamentoTexto`, `observacoesCliente`, `observacoesInternas` (separadas), `mostrarMedidasPdf`, `titulo`. **Desconto e acréscimo ficam só na tela** (mexem no preço): campo desconhecido = `400`. A instalação é calculada pelo sistema (regra global), não é condição. |
| `POST /orcamentos/:ref/duplicar` | Copia os itens para um orçamento **novo** em rascunho (`clienteId`? outro cliente, `titulo`?), recalculado pelo catálogo de hoje. Aceita `Idempotency-Key`. |
| `POST /orcamentos/:ref/nova-versao` | `{ "motivo", "atualizarPrecos"? }`. Se já há rascunho aberto, devolve ele (`jaEraRascunho: true`, 200); senão abre a v2 (201). |
| `GET /orcamentos/:ref/proposta.pdf?detalhar=1` | **Gera e devolve o PDF** da proposta (arquivo, autenticado pelo mesmo token; sem link público). Exige `proposta.pdf`; `409 LIBERACAO_PENDENTE` se a margem/desconto pedem liberação. **Não envia, não muda o status e não congela** o orçamento. O PDF nunca mostra custo nem margem. |

## Catálogo (leitura, `catalogo.ver`)
`GET /catalogo?tipo=tecido|persiana|trilho|servico|componente|todos&busca=&situacao=&limite=`: `sku`, `nome`, `tipo`, `categoria`, `unidade`, `precoVenda`, `precoPor` (persiana: **m²**), `valorACombinar`, `situacao` (DISPONIVEL, EM_FALTA, FORA_DE_LINHA, SOB_CONSULTA), `previsao`, `cores`. **`custo` só com "Pode ver custos"** (`mostraCusto`). **Nenhuma escrita** em catálogo, preço, custo, markup ou modelo.

## Pedidos (leitura, `pedidos.proprios`)
- `GET /pedidos?busca=&status=&abertos=true&limite=`: lista (situação, valor, previsão de entrega, instalação, atrasado, sem nota).
- `GET /pedidos/:id`: situação, cliente, entrega, instalação, forma de pagamento, sinal, `saldoAReceber`, itens e `lancamentos` (só com permissão do Financeiro). **Sem custo, lucro, compras nem ações.**

### Instalação do pedido (`instalacao.gerenciar`)
O detalhe `GET /pedidos/:id` agora traz também `ordensDeCompra` (número, tipo, status, fornecedor, previsão, atrasada, itens), `statusFabrica` (ordens, em aberto, recebidas, atrasadas, próxima previsão), `instalador` e `obsInstalacao`. **Sem custo e sem telefone do fornecedor.**

| Rota | O que faz |
|---|---|
| `GET /instaladores` | Instaladores cadastrados (`id` e `nome`), para usar em agendar. |
| `POST /pedidos/:id/instalacao/agendar` | `{ "data": "2026-12-18T14:00:00-03:00", "instaladorId", "duracaoHoras"?, "observacoes"?, "confirmarPedidoNaoPronto"? }`. Agenda ou **reagenda** (`reagendado`). Pedido ainda em compra/produção: `409 PEDIDO_NAO_PRONTO` até você mandar `"confirmarPedidoNaoPronto": true` (vira pré-agendamento, `preAgendado: true`). Pedido sem compras liberadas ou já instalado: `409`. `avisos` traz conflito com outro compromisso a menos de 2h30 (não bloqueia). **Não mexe no financeiro:** a previsão da conta a pagar do instalador e o vencimento do saldo se acertam quando o agendamento é salvo na tela. |
| `POST /pedidos/:id/instalacao/realizada` | `{ "data"?: "AAAA-MM-DD" (padrão hoje, não pode ser futura), "observacoes"? }`. **Grava só a data** da instalação realizada: o pedido **não é concluído**, não cria pós-venda e não mexe em recebimento nem em contas a pagar. A conclusão continua pelo aceite assinado do cliente na tela. Repetir: `409`. |

## Financeiro (leitura, `financeiro.gerenciar`)
Sem dado bancário (nada de número ou limite de cartão, anexos, observações nem conta bancária do lançamento) e **sem escrita**: quitar, lançar e configurar continuam só na tela. A API **não dispara** a rotina de contas fixas que a tela roda ao abrir.
- `GET /financeiro/resumo`: `aReceber` e `aPagar` (vencido, hoje, próximos 7 e 30 dias, total em aberto), `aCaminhoDaMaquininha`, `contas` com saldo (sem cartão de crédito), `saldoTotal` e `pedidosComSaldoAReceber`.
- `GET /financeiro/a-receber?situacao=ABERTO|VENCIDO&de=&ate=&busca=`: receitas em aberto.
- `GET /financeiro/vencimentos?dias=7&tipo=`: tudo em aberto que vence até daqui a N dias (inclui atrasados). **Por período:** `?de=&ate=&situacao=ABERTO|VENCIDO|PAGO|TODOS&tipo=`. Cada linha traz `cliente`, `fornecedor` e `origem` (SALDO, SINAL, INSTALACAO, FATURA_CARTAO, MANUAL...).
- `GET /financeiro/a-pagar/categorias?de=&ate=&situacao=ABERTO|VENCIDO|PAGO|TODOS`: despesas por categoria do plano de contas (`codigo`, `categoria`, `grupo`, `quantidade`, `total`, `vencidos`, `totalVencido`) e o `total` geral.
- `GET /financeiro/cartoes`: cartões de crédito com `diaFechamento` e `diaVencimento` e as faturas de 2 meses atrás em diante (`mes`, `fechamento`, `vencimento`, `total`, `situacao` ABERTA/FECHADA/VENCIDA/PAGA). Sem número, limite nem compras.
- `GET /financeiro/dre?mes=AAAA-MM&regime=competencia|caixa`: a mesma DRE gerencial da tela. Mostra custo (CMV) e lucro: **exige também "Pode ver custos"** (`403` sem isso).
- `GET /financeiro/meta?mes=AAAA-MM` (padrão: mês atual, America/Sao_Paulo): **meta de ganho líquido do mês** (não é faturamento bruto), só leitura. Devolve `semMeta` (true quando o Presidente ainda não cadastrou; então `meta`, `faltam`, `percentual` e `ritmo` vêm `null`), `meta`, `realizado`, `faltam`, `percentual`, `batida`, `ritmo` (`dia`, `diasNoMes`, `esperadoAteHoje`, `selo` NO_RITMO/ATRAS/ADIANTADO), `faltaPorDiaUtil` (`diasUteisRestantes` seg a sex, `valor`), `origens` (`dhcLiquido`, `terceirizado`, `fixo`, `comissao`) e `mesAnterior`. O realizado é pela data do recebimento/baixa: pedidos DHC (recebido menos custo de fábrica, costura e material, pago ou em aberto, contado uma vez por pedido) + terceirizados recebidos + valor fixo (conta 1.06) + comissão (1.07). Não entram empréstimo, Pronampe, transferência nem fatura de cartão. Insumos com estoque entram pelo custo unitário do pedido; a compra do pacote não entra na meta. `dhcDetalhe` (recebido e custos, incluindo `custoEstoque`) só aparece com "Pode ver custos".
- `GET /financeiro/lancamentos?tipo=&situacao=ABERTO|VENCIDO|PAGO|TODOS&de=&ate=&busca=&pedidoId=`.

## Estoque de insumos (leitura, `compras.gerenciar`)

Deslizante, entretela, garra e terminal (itens que o Presidente marcou como "controla estoque" na tela Estoque). **Só leitura**: entrada de compra, ajuste, inventário e estorno ficam na tela.
- `GET /estoque`: `total`, `abaixoDoMinimo` e `itens` com `produtoId`, `sku`, `nome`, `unidade` (de consumo: UN ou ML), `local` (COSTUREIRA/CASA/OUTRO) e `localNome`, `saldo`, `minimo`, `situacao` (OK, BAIXO, ZERADO, NEGATIVO), `abaixoDoMinimo`, `embalagem` e `unidadesPorEmbalagem` (pacote/rolo), `embalagensNoSaldo`, `baixaEm` (COSTURA, INSTALACAO ou MANUAL) e `baixaEmNome`, `ultimoMovimento`, `mediaPorPedido` e `pedidosQueAtende` (estimativa pelo consumo médio dos pedidos dos últimos 120 dias; `null` sem histórico). `custoMedio` só com "Pode ver custos".
- `GET /estoque/alertas`: os mesmos campos, só dos itens zerados, negativos ou no mínimo ou abaixo dele.
- O custo do pedido continua pelo custo unitário do produto; o caixa sai só na compra do pacote (lançamento "Compra de estoque" no Financeiro). Saldo negativo é permitido e aparece como `NEGATIVO`.

## Chat interno (`chat.usar`): conversas diretas e canais do cargo, só texto
O Sistema (avisos automáticos) é só leitura. Senha no texto continua barrada; o conteúdo **nunca** vai para o log (só "mensagem enviada"). **Anexos** (foto, PDF, voz) ficam para depois.
- `GET /chat/conversas`: canais que o cargo enxerga (`tipo: "canal"`, `conversa: "financeiro"`...) e colegas/Sistema (`conversa: "d:<id>"`). Cada item traz `naoLidas`, `mencoesNaoLidas`, `ultima` e `podeResponder`. O Funcionário comum não tem canal; **"Lê avisos financeiros" libera só o #Financeiro, só leitura**.
- `GET /chat/mensagens?conversa=financeiro|d:<id>&antes=&depois=&limite=`: cada mensagem tem `mencionaMim`, `resolvida` e `temAnexo`. Canal fora do cargo: `403 SEM_PERMISSAO`.
- `POST /chat/mensagens`: `{ "conversa": "d:<id>" | "<canal>", "texto": "...", "respostaA"? }` (aceita `Idempotency-Key`). Em canal em que o cargo só lê: `403 SEM_PERMISSAO`. Menção por `@Nome` avisa o colega, como na tela.
- `POST /chat/leituras`: `{ "conversa": "...", "ateId"? }` zera as não lidas e as menções.

## Avisos: o que mudou desde uma data (`GET /api/v1/avisos?desde=`)

A agente **consulta**; não há webhook. Só leitura, nada é enviado a cliente. `desde` aceita `2026-12-17` ou `2026-12-17T08:00:00-03:00` (padrão: últimas 24 h). `limite` (1 a 200, padrão 100).

| Tipo | O que é | Permissão |
|---|---|---|
| `ORCAMENTO_RESPONDIDO` | orçamento que saiu de Enviado (em negociação, aguardando medição, perdido) ou virou pedido, desde a data | `orcamentos.proprios` |
| `PEDIDO_PRONTO` | pedido que passou a Pronto, desde a data | `pedidos.proprios` |
| `INSTALACAO_AMANHA` | instalações de pedido e serviços terceirizados agendados para amanhã (situação de agora) | `pedidos.proprios` / `terceirizados.gerenciar` |
| `VENCIMENTO_HOJE` | lançamentos previstos que vencem hoje (situação de agora) | `financeiro.gerenciar` |
| `MENSAGEM_NOVA` | conversas com mensagens não lidas desde a data (só contagem e menções; o texto não vai no aviso, leia por `/chat/mensagens`) | `chat.usar` |

- **"Sem confirmação":** o sistema não registra confirmação da instalação com o cliente. Por isso toda instalação de amanhã vem com `confirmacaoDoCliente: "NAO_REGISTRADA"`, além de `pedidoNaoPronto` e `semInstalador`. Confirme com o cliente por fora.
- Tipos sem permissão para o token não aparecem e vêm listados em `semPermissao`.
- Resposta: `desde`, `geradoEm`, `hoje`, `amanha`, `total`, `contagem` por tipo e `avisos[]` (`tipo`, `quando`, `titulo`, `detalhe`, `ref`), do mais recente ao mais antigo.

## Social Mídia (`social.ver` para ler, `social.editar` para gravar)
Mesmas regras da tela. A Gabrielly (Funcionária) tem acesso total ao Social, inclusive **Publicado**. **Sem DELETE.** Fotos e vídeos (arquivos) continuam pela tela; "Enviado ao Presidente" exige pacote completo (arquivo, legenda, data e hora), então um criativo só chega a Enviado depois de ter arquivo ligado na tela.

| Rota | O que faz |
|---|---|
| `GET /social/postagens?de=&ate=&status=&rede=&campanha=&limite=` | Calendário por período (`AAAA-MM-DD`). Sem data de postagem só aparece sem filtro de período. |
| `GET /social/postagens/:id` | Uma postagem, com arquivos. |
| `POST /social/postagens` | Cria o criativo: `{ "titulo", "rede": "INSTAGRAM"\|"FACEBOOK"\|"WHATSAPP_STATUS", "formato": "FOTO"\|"CARROSSEL"\|"VIDEO" (tipo de layout), "dataPostagem"?, "horario"? (HH:MM), "legenda"?, "modelo"? (nome do modelo do criativo), "observacao"?, "campanhaId"? }`. Aceita `Idempotency-Key`. |
| `PATCH /social/postagens/:id` | Edita só o que vier. Pacote já Enviado volta para "Em produção" (`voltouParaProducao`). Publicado: só quem tem `social.publicar`. |
| `POST /social/postagens/:id/status` | `{ "status": "IDEIA"\|"EM_PRODUCAO"\|"APROVADO"\|"ENVIADO"\|"PUBLICADO" }` ou `{ "acao": "AVANCAR"\|"VOLTAR" }` (um passo). |
| `POST /social/postagens/:id/link` | Guarda o link do post publicado (`https://...`, ou `null` para limpar). Funciona também em postagem já Publicada: só o link muda. |

Auditoria "Gabrielly (API)" com antes/depois do criativo (título, rede, layout, modelo, status, data, hora, legenda, link).

## Links do site no robô do WhatsApp (`social.ver` para ler, `social.editar` para gravar) — 0.0.151
O robô do WhatsApp (Atendimento IA) manda ao cliente a página do site de cada modelo, num cartão com foto e botão. A lista de **22 chaves é fixa** (Site, Portfólio, Cortinas, Persianas, Instagram e os 17 modelos) e existe por empresa. **Sem DELETE.**

**O que a API pode e o que não pode:** só cadastra e troca a **URL** (oficial e de teste). **Trocar a URL sempre deixa aquele ambiente inativo** (e apaga a última conferência dele). A API **não ativa** link, **não marca** "a página tem fotos reais" e **não muda** o estado do recurso (Desligado, Teste, Ativo): isso é só do Presidente, no painel Atendimento IA > Links do site, depois de testar. Enviar a mesma URL que já está cadastrada não muda nada (continua ativo).

| Rota | O que faz |
|---|---|
| `GET /links-site` | `estado` do recurso, `dominioOficial`, `dominioTeste` e as 22 chaves. Cada uma: `chave`, `nome`, `tipo` (`GERAL` ou `MODELO`), `categoria` (`CORTINA`, `PERSIANA`, `ESPECIAL` ou `null`), `urlOficial`, `urlTeste`, `ativoOficial`, `ativoTeste`, `fotosReais`, `conferenciaOficial` e `conferenciaTeste` (`conferidoEm`, `respondeu`, `previaCompleta`, `erro`, `foraDeCirculacao`, `falhasSeguidas`), `atualizadoPor`, `atualizadoEm`. |
| `PUT /links-site/:chave` | `{ "urlOficial"?: "https://...", "urlTeste"?: "https://..." }` (`null` limpa). Só esses dois campos; qualquer outro dá `400`. Devolve `{ "link": {...} }`. |
| `GET /links-site/lacunas?desde=&ate=&ambiente=` | Modelos que clientes pediram e **não tinham página ativa**, o mais pedido primeiro: `lacunas: [{ chave, nome, quantidade }]`. Padrão: últimos 30 dias e ambiente `REAL` (clientes de verdade); `ambiente=TESTE` mostra só as conversas de teste. Datas `AAAA-MM-DD`. |

Regras de validação (as mesmas do painel, erro `400 VALIDACAO` com a mensagem clara):
- só `https`, sem usuário, senha, porta nem `?` (o sistema acrescenta o rastreio `?wa=` sozinho); âncora `#secao` é aceita;
- `urlOficial`: só o domínio oficial da empresa (na DHC, `dhcpersianas.com.br`); sem encurtador e sem endereço de rascunho;
- `urlTeste`: só o domínio de rascunho (`rascunho.dhcpersianas.com.br`) ou o oficial;
- `INSTAGRAM`: só `urlOficial`, e só o perfil cadastrado da empresa (`https://www.instagram.com/dhcpersianas/`); link de rede social em outro campo é recusado;
- sem telefone nem código longo no endereço.

Exemplo:
```
PUT /api/v1/links-site/CAIXA_BOX
{ "urlOficial": "https://dhcpersianas.com.br/persianas/caixa-box", "urlTeste": "https://rascunho.dhcpersianas.com.br/persianas/caixa-box" }
-> { "sucesso": true, "link": { "chave": "CAIXA_BOX", "nome": "Caixa Box", "ativoOficial": false, "ativoTeste": false, "fotosReais": false, ... } }
```
Auditoria "Gabrielly (API)" com antes/depois (chave, URLs e ativo por ambiente). Erros: `404 NAO_ENCONTRADO` (chave que não existe), `400 VALIDACAO`.

## Modelos do robô (`modelos.criar`) — 0.0.156
Primeiro passo do robô do WhatsApp montar orçamento sozinho (ainda não liga nada automático). Completa, num modelo de cortina/persiana **já cadastrado na tela**, os campos que faltam para ele poder entrar no automático: código curto, limites de largura/altura de venda e, só na cortina, a folga sobre o vão (persiana usa `areaMaxM2` e `motorizavel` em vez disso). **Nunca cria nem duplica modelo, nunca muda produto, preço, acessório ou acionamento cadastrado na tela.** Toda edição aqui **desliga de novo** a chave que libera o modelo para o robô; só o Presidente liga, pela tela "Modelos do robô", e só com o modelo completo.

| Rota | O que faz |
|---|---|
| `GET /modelos-robo` | Lista os modelos ativos e aprovados (cortina e persiana) com os campos do robô e `completo` (tudo preenchido ou não). |
| `PATCH /modelos-robo/CORTINA/:id` ou `/PERSIANA/:id` | `{ "codigoRobo"?, "larguraMinM"?, "larguraMaxM"?, "alturaMinM"?, "alturaMaxM"?, "folgaLarguraM"?, "folgaAlturaM"? }` (cortina) ou `{ ..., "areaMaxM2"?, "motorizavel"? }` (persiana). Números em metros/m² (aceita vírgula), `codigoRobo` até 20 caracteres (letras, números, hífen), único na empresa nas duas tabelas. |

Exemplo:
```
PATCH /api/v1/modelos-robo/PERSIANA/<id>
{ "codigoRobo": "ROLO-TS1", "larguraMaxM": "2,80", "alturaMaxM": "2,60", "areaMaxM2": "6", "motorizavel": true }
-> { "sucesso": true, "modelo": { "id": "...", "tipo": "PERSIANA", "codigoRobo": "ROLO-TS1", "liberadoRobo": false, "motorizavel": true, ..., "completo": true } }
```
Motorizável: com `motorizavel: true`, o item do orçamento (`POST .../itens`) pode escolher `"acionamento": "MOTORIZADO"` mesmo num modelo cadastrado como manual na tela; sem isso, o item precisa ser do mesmo acionamento do modelo, como sempre foi.
Erros: `400 VALIDACAO` (número fora da faixa, mínimo ≥ máximo, código repetido), `404 NAO_ENCONTRADO`. Auditoria "Dados do robô no modelo pronto editados (API)" com antes/depois. Reversão do banco: `api/db/reversoes/0097_modelos_robo_reverter.sql`.

## Fora do escopo (de propósito)
Exclusão definitiva, ativar link do site ou mudar o estado do recurso (só o Presidente, no painel), catálogo/preço/markup (e o modelo em si: produto, acessório, acionamento — só os campos do robô em "Modelos do robô" são escritos por aqui), envio de WhatsApp ou proposta, status e desconto do orçamento, escrita financeira, anexos do chat, ligar a chave "liberado para o robô" (só o Presidente, na tela).

## Se algo não funcionar
- `403 HTTPS_OBRIGATORIO` logo após a implantação: chame `GET /ping` pelo endereço público. Se a cadeia de proxies não repassar `X-Forwarded-Proto`, ajuste o proxy ou, em emergência, defina `API_EXIGIR_HTTPS=false` no Easypanel (volta a aceitar http; use só até corrigir).
- Reversão do banco: `api/db/reversoes/0090_api_gabrielly_reverter.sql`.
