# Deploy na VPS (Easypanel)

Referência técnica. O passo a passo para leigos está no guia entregue ao Gabriel.

## Arquitetura

```
Internet ──HTTPS──> Traefik (Easypanel) ──> serviço "sistema" (porta 3000)
                                               ├─ Next.js (site/PWA, porta 3000)
                                               └─ API Fastify (porta 3333, só interna)
                                                        │
                                               serviço "banco" (PostgreSQL 17, rede interna)
```

- **Uma imagem só** (`Dockerfile` na raiz) com API + site. O site repassa `/api/*` para a
  API em `127.0.0.1:3333`, então navegador e cookie de sessão ficam na mesma origem.
  `deploy/iniciar.mjs` sobe os dois; se um cair, o container sai e o Docker reinicia.
- **Banco:** serviço PostgreSQL nativo do Easypanel (imagem `postgres:17`). Sem porta pública.
- **HTTPS:** domínio configurado no Easypanel (Let's Encrypt automático). Obrigatório para o
  PWA/offline e para o cookie `Secure` (ligado com `NODE_ENV=production`).

## A cada início do container

`api/dist/scripts/preparar-producao.js`:
1. espera o banco aceitar conexão (até 60 s);
2. aplica as migrações pendentes de `api/db/migracoes` (inclui os dados base da `0002`);
3. `LOJA_NOME` (opcional) renomeia a loja;
4. se **não existe nenhum ADMIN ativo**, cria um com `ADMIN_EMAIL` / `ADMIN_NOME` /
   `ADMIN_SENHA_INICIAL`, com troca de senha obrigatória no 1º acesso. Se já existe, ignora
   (nunca redefine senha). O catálogo fictício de exemplo **não** é carregado em produção.

## Variáveis de ambiente (aba Environment do serviço)

| Variável | Obrigatória | Exemplo / padrão | Para quê |
|---|---|---|---|
| `DATABASE_URL` | sim | Internal Connection URL do serviço PostgreSQL | Conexão com o banco |
| `ADMIN_EMAIL` | 1ª vez | `voce@empresa.com.br` | E-mail do primeiro ADMIN |
| `ADMIN_NOME` | não | `Gabriel` | Nome do primeiro ADMIN |
| `ADMIN_SENHA_INICIAL` | 1ª vez | 8+ caracteres, letras e números | Senha provisória; pode apagar depois |
| `LOJA_NOME` | não | nome da empresa | Nome da loja |
| `SESSAO_DIAS` | não | `30` | Dias até a sessão expirar |
| `LIMITE_LOGIN_POR_MINUTO` | não | `10` | Proteção contra tentativa de senha |
| `BACKUP_MANTER` | não | `14` | Quantos backups diários manter |
| `BACKUP_HORA` | não | `3` | Hora (Brasília) a partir da qual roda o backup |
| `RECUPERACAO_CHAVE` | não | (desligado) | Chave que só o dono guarda: permite, na tela "Redefinir senha" do login, voltar a senha de um Presidente para @123. Use algo longo (16+ caracteres). Sem ela o botão não funciona |
| `WHATSAPP_TOKEN` | não | (desligado) | Token permanente do usuário do sistema da Meta (WhatsApp Cloud API). Só no Easypanel; nunca no código, no chat nem no banco. Ver docs/whatsapp-ia.md |
| `WHATSAPP_APP_SECRET` | não | (desligado) | App Secret do app da Meta: valida a assinatura do webhook. Sem ele o webhook responde 503 |
| `WHATSAPP_VERIFY_TOKEN` | não | (desligado) | Texto combinado ao cadastrar o webhook na Meta |
| `WHATSAPP_PHONE_NUMBER_ID` | não | (desligado) | Id do número na Meta; o webhook só aceita eventos deste número |
| `WHATSAPP_LOJA_ID` | não | empresa original (DHC) | Empresa dona do número. Outra empresa nunca recebe |
| `WHATSAPP_API_VERSION` | não | `v23.0` | Versão da Graph API |
| `WHATSAPP_URL_PUBLICA` | não | (sem logo no cartão) | Endereço https público do sistema (ex.: `https://sistema.seudominio.com.br`, sem barra no fim). Serve a logo da empresa como foto do cartão do Instagram quando o Site não tem imagem de prévia |
| `ANTHROPIC_API_KEY` | não | (robô desligado) | Chave da API do Claude, **exclusiva do robô** (crie no Console da Anthropic com limite mensal próprio). Só no Easypanel |
| `WHATSAPP_NUMEROS_TESTE` | não | (vazio: todo número é REAL) | Ids de número da Meta (`phone_number_id`) que são **de teste**, separados por vírgula. É a única coisa que diz ao sistema se uma conversa é de TESTE (pode receber link de rascunho do site) ou REAL (só link oficial). Vazio, desconhecido ou conversa antiga = REAL. Ver docs/whatsapp-ia.md |
| `WHATSAPP_USUARIO_ID` | não | (robô não grava no ERP) | Id do usuário **Atendente - Nível 1** do robô, da mesma empresa. Nunca o Presidente nem o token da Gabrielly |
| `SENHA_EXCLUSAO_PEDIDO` | não | `1234` | Senha que o ADMIN digita para excluir orçamento que virou pedido. A padrão é fraca: troque se quiser |
| `ORCAMENTOS_EXCLUIR_APOS_MESES` | não | `6` | Orçamento sem pedido e sem atualização há esse tempo é excluído sozinho (`0` desliga) |

Já definidas na imagem: `NODE_ENV=production`, `TZ=America/Sao_Paulo`, `BACKUP_PASTA=/dados/backups`.

## Volume

Montar um **Volume** em `/dados` no serviço "sistema" (guarda os backups entre atualizações). Também guarda os arquivos e áudios do chat (`/dados/chat`, variável opcional `CHAT_PASTA`) e do Social Mídia: faça backup do volume além do banco.

## Backup

- Todo dia, a partir de `BACKUP_HORA`, a API roda `pg_dump --format=custom` e grava
  `/dados/backups/cortinas-AAAA-MM-DD.dump`; mantém os `BACKUP_MANTER` mais recentes.
  Se o container estava parado no horário, faz assim que voltar.
- Tela **Backups** (só ADMIN): lista, "Fazer backup agora" e baixar. Recomendação: baixar 1×
  por semana e guardar fora da VPS (o volume fica no mesmo disco).
- `pg_dump` da imagem é o 17: funciona com PostgreSQL até 17. Se o banco for atualizado para 18,
  trocar `postgresql17-client` no `Dockerfile`.
- Camada extra opcional: aba Backups do próprio serviço PostgreSQL no Easypanel (para S3) e
  backup/snapshot da VPS no painel da Hostinger.

### Restaurar

Num banco vazio (ex.: serviço PostgreSQL novo), de um computador com o cliente do PostgreSQL 17:

```bash
pg_restore --no-owner --no-privileges --dbname "postgres://USUARIO:SENHA@HOST:5432/BANCO" cortinas-AAAA-MM-DD.dump
```

Ou pelo Console do serviço "sistema" no Easypanel, com o arquivo em `/dados/backups`:

```bash
pg_restore --no-owner --no-privileges --clean --if-exists --dbname "$DATABASE_URL" /dados/backups/cortinas-AAAA-MM-DD.dump
```

## Atualizar

Merge na `main` → no Easypanel, botão **Deploy** do serviço (ou ligar o deploy automático
pelo webhook do GitHub). As migrações novas rodam sozinhas no início.

## Recursos (KVM 1: 1 vCPU, 4 GB)

Estimativa (não medida na VPS): ~250 MB (Next + API) + ~100 MB (PostgreSQL). O build da imagem usa ~1,5 GB por
alguns minutos; evite fazer deploy em horário de uso intenso.

## Vendedor do WhatsApp (opcional)

Variáveis `INTEGRACAO_*` (tokens do n8n e contas do robô e do Presidente): passo a passo em
[`integracao-whatsapp.md`](integracao-whatsapp.md). Sem elas, `/api/integracao/*` responde 503 e nada mais muda.
