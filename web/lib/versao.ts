/**
 * Versão do sistema mostrada na tela inicial (abaixo de "Acesso total").
 *
 * Único lugar para mudar a versão. A cada atualização entregue ao Gabriel, suba o último número
 * (0.0.2 -> 0.0.3 ...) no mesmo PR da mudança. Histórico:
 *   0.0.1  sistema até 28/11/2026 (antes da regra nova de altura do tecido)
 *   0.0.2  regra de altura do tecido (sobra do rolo para a barra) e versão na tela inicial
 *   0.0.3  instalação com custo 0; 2ª peça em diante pela metade da venda; instalação fora do markup
 *   0.0.4  custo de combustível por cliente (interno, só administrador)
 *   0.0.5  combustível removido; favoritos e menus organizáveis na tela inicial; tema areia/escuro sem azul
 *   0.0.6  orçamentos por importância com bolinhas e legenda; arquivados; exclusão (perdido, pedido com senha, 6 meses)
 *   0.0.7  datas no fuso de Curitiba (proposta, validade e "hoje" do banco não viram o dia seguinte depois das 21h)
 *   0.0.8  título de identificação nos modelos de cortina (só interno, entre [ ] em destaque)
 *   0.0.9  modelo de cortina motorizada (trilho motorizado no modelo, faixa de 0,50 m) e [EXEMPLO MOTORIZADO]
 *   0.0.10 modelo de exemplo [EXEMPLO PÉ DIREITO ALTO] (3,50 x 6,20) e testes do corte por altura
 *   0.0.11 cortina motorizada: 1 trilho motorizado por tecido (Wave no principal + Stander no forro)
 *   0.0.12 menu Mensagens rápidas: mensagens numeradas para o cliente do WhatsApp (copiar ou enviar, funciona offline)
 *   0.0.14 modelos prontos de persiana (comando, cores, bandô, itens obrigatórios/recomendados), alerta crítico de
 *          perda de garantia, botão "Dividir em N peças" e o orçamento lembra o último tipo (cortina/persiana)
 *   0.0.15 cores por produto (lista em Coleção / cor, alerta por cor) e cor obrigatória no orçamento
 *   0.0.16 tipo de barra (Padrão, Ponta Palito, Soutache, THOMA 1/2/3), SKU automático no cadastro, Vão Inteiro Por
 *          Junção (cortina acima de 6 m), WhatsApp só com o PDF, PDF sem "rascunho", orçamento vazio não é gravado
 *   0.0.17 Incluir Item em passo a passo (uma tela por passo, numerado), ambiente por toque, salvar montagem como
 *          modelo pronto; "Ver tudo numa tela" volta à tela anterior.
 *   0.0.18 Condição de pagamento: desconto do PIX automático (o máximo com margem saudável), TOTAL da proposta
 *          sempre à vista no PIX, débito e crédito até 3x pelo valor cheio, 4x a 12x com a taxa repassada.
 *   0.0.19 nome do modelo de cortina e de persiana pode se repetir (o modelo é identificado pelo id e pelo título).
 *   0.0.20 Busca pelo teclado: o seletor de produto abre com o cursor na busca (↑/↓ andam, Enter escolhe, Esc fecha),
 *          "+ Acessório"/"+ Item" já abrem o seletor, e as listas (clientes, catálogo, orçamentos, pedidos,
 *          fornecedores, modelos, agenda) aceitam digitar, ↑/↓ e Enter. No celular o teclado não abre sozinho.
 *   0.0.21 Tabela comercial nova (só orçamentos NOVOS): markup padrão 110% (2,10x), desconto à vista no PIX de 5% só em
 *          produtos e confecção (instalação integral; 7% e 8% só para renegociar), até 4x sem juros e taxa de 5x a 12x.
 *          Orçamentos que já existiam (e as novas versões deles) ficam na tabela antiga.
 *   0.0.22 Mensagens rápidas: 5 respostas para objeções do cliente, [CONT-1] a [CONT-5] (achei caro, vou pensar,
 *          achei mais barato, vou falar com cônjuge/sócio, prazo de entrega), no fim da lista.
 *   0.0.23 Botão flutuante "Site" (canto inferior esquerdo, todas as telas) abre o site da empresa em nova aba;
 *          endereço = o site cadastrado da empresa em uso.
 *   0.0.24 Menu "Configurar PDF" (só administrador): layout do PDF da proposta (Atual, Executivo ou Cartões), cores
 *          com seletor, degradê ou cor lisa, 2ª empresa (outro CNPJ e dados) e empresa que sai no PDF. Padrão: o de sempre.
 *   0.0.25 2ª empresa totalmente independente (outro CNPJ): catálogo, preços, modelos, fornecedores, taxas e plano de contas
 *          por empresa (criar copia o cadastro uma vez; depois nada reflete na outra); menu Empresas (dados, site, logo);
 *          seletor de empresa no topo (só administrador); vendedor preso à empresa escolhida em Equipe; saudação com o
 *          nome da empresa; logo da empresa no PDF; botão Site usa o site da empresa em uso.
 *   0.0.26 Correção: o seletor de empresa dava "Escolha a empresa" ao escolher a empresa original (id fora do padrão do UUID
 *          estrito); agora troca e volta normalmente.
 *   0.0.27 Novo layout de PDF "Ficha técnica" (Configurar PDF), exclusivo e original: só ambiente, produto, fixação,
 *          medidas e valor por linha; logo da empresa no canto, cores editáveis, degradê ou cor lisa. Outros layouts não mudam.
 *   0.0.28 Cor do sistema por empresa (Empresas > Cores do sistema): fundo e destaque editáveis com prévia, nos temas claro e
 *          escuro; empresa nova nasce branco e cinza escuro; DHC mantém o visual areia/laranja.
 *   0.0.29 Celular: barra do topo cabe na tela (seletor de empresa ocupa o lugar da logo, Voltar/Início só com ícone em telas
 *          estreitas), Equipe sem rolagem lateral, botões e cores com área de toque de 40 px. Nenhuma regra mudou.
 *   0.0.30 Auditoria geral (pente fino): nome/logo da empresa salvos já atualizam topo, seletor e saudação; WhatsApp do cliente
 *          único por empresa (antes valia para as duas); cópias offline limpas ao sair e quando outra pessoa entra no
 *          aparelho; cabeçalhos de segurança; testes de isolamento entre empresas e de proteção das rotas.
 *   0.0.31 Numeração separada por empresa: a 2ª empresa usa ORC-062006.1, ORC-062006.2... (pedido PED-, medição MED- e ordem de
 *          compra OC- também, cada um começando em 1); código da numeração definido ao criar a empresa; a DHC mantém o formato de sempre.
 *   0.0.32 PDF "Ficha técnica": removida a moldura cinza em volta da logo; a área serve só para a logo. Outros layouts não mudam.
 *   0.0.33 Menu Serviços terceirizados (só administrador): cadastro de instalações feitas para outra empresa (cliente, pedido,
 *          endereço, número, produto, quantidade, total a receber) e relatório "A receber" por período com total. Módulo à parte.
 *   0.0.34 Serviços terceirizados: número do pedido automático por empresa (0001, 0002...), sempre o último + 1; não se digita mais.
 *   0.0.35 Tabela de instalação (botão ao lado de Novo serviço): cadastro Produto | Valor Unidade por empresa, só administrador;
 *          no serviço, escolher o produto sugere valor x quantidade no total a receber (editável). Independente do motor.
 *   0.0.36 Serviços terceirizados: botão "Gerar relatório" (PDF ou Excel) do período, linha por linha, com colunas à escolha
 *          (padrão Cliente | Pedido | Produto | Total a receber) e total no fim.
 *   0.0.37 Observações internas padrão por empresa (Empresas, só administrador): o texto já vem preenchido nos orçamentos novos,
 *          editável, e nunca vai no PDF. Orçamentos existentes não mudam.
 *   0.0.38 Link de pagamento (InfinitePay): tabela de taxas do link em Financeiro > Configurar; até 4x sem juros (a loja paga a
 *          taxa do link), 5x a 12x com a taxa do link embutida; "Oferecer link" no orçamento põe o bloco no PDF; Negociação mostra
 *          a margem do link; ao receber do cliente escolhe Maquininha ou Link. Cartão e link caem integrais em 1 dia útil
 *          (um lançamento só, líquido da taxa), não mais parcela a parcela a cada 30 dias.
 *   0.0.40 Desconto no PIX: 5% padrão, até 7% o vendedor libera (renegociação) e acima de 7% só com a senha do administrador.
 *          Só orçamentos novos; os antigos não mudam.
 *   0.0.41 Bloco "Pague com PIX" no PDF novo da proposta (abaixo do total, em todos os layouts): QR Code do valor integral e do
 *          sinal de 50%, gerados no sistema com a chave PIX da empresa (Empresas > Pagamento no PDF); com "Oferecer link" ligado,
 *          "Pague no cartão em até 4x" com link InfinitePay do valor do orçamento. Baixa continua manual. PDFs antigos não mudam.
 *   0.0.42 PDF: QR Codes do PIX organizados no espaço ao lado do total (layout Atual; nos demais ficam num bloco compacto),
 *          link do cartão vira o botão "Pagar no cartão em até 4x" (sem URL longa); o link só sai se o cliente tiver CPF e
 *          endereço completo no cadastro, e o checkout da InfinitePay já abre com nome, e-mail, telefone e endereço preenchidos.
 *   0.0.43 PDF: QR Code PIX e "PIX copia e cola" removidos de todos os layouts (desconto PIX, link e botão do cartão seguem).
 *   0.0.44 PDF: formas de pagamento resumidas, uma opção por linha (PIX, débito, crédito, link).
 *   0.0.45 chave "Mostrar medidas no PDF" em Condições do orçamento (padrão desligada nos novos; antigos mantêm; aprovado sempre mostra).
 *   0.0.46 instalação: taxa fixa nos orçamentos novos (até 2 peças R$ 110 no total; 3+ peças R$ 35 por peça) (fora do desconto do PIX); antigos mantêm a regra da metade.
 *   0.0.47 Equipe: excluir membro (pode cadastrar de novo), empresa fixa no cadastro, cadastro com e-mail (interno), nome e cargo;
 *          login automático nome@ e senha inicial @123 com troca obrigatória; administrador redefine a senha (não vê senhas);
 *          bolinha online (verde piscando) / offline (vermelho); log de acessos de 14 dias com data e hora.
 *   0.0.48 Perfis de acesso: Administrador, Gerente Geral (só leitura), Vendas, Financeiro, Auxiliar Administrativo (orçamento só
 *          rascunho) e Responsável pela Agenda; cada um vê só os cards liberados; tela/rota sem permissão mostra
 *          "Acesso não autorizado para o seu perfil"; perfil escolhido em Equipe. Dados existentes não mudam.
 *   0.0.49 Logs e auditoria: registro automático (data, hora, usuário, perfil) de login, clientes, orçamentos, envio de proposta,
 *          pedidos, agenda, preços e liberação de margem; guardado 30 dias, imutável; card "Logs" (Administrador consulta e
 *          exporta; Gerente Geral só consulta). Auxiliar não vê mais o botão "Enviar proposta".
 *   0.0.50 Chat interno entre funcionários (entrega 1): canais Geral, Vendas, Financeiro, Agenda e Avisos (só o Administrador
 *          posta) por perfil, conversas diretas com foto/iniciais, mensagem com nome em negrito e hora:minuto, menção @nome,
 *          resposta em thread, foto de medição/instalação, não lidas, "marcar como resolvida", busca por palavra/canal/data,
 *          bloqueio de "senha:", tempo real com "digitando". Só com internet. Log registra o envio sem o conteúdo.
 *   0.0.51 Chat interno (entrega 2): botão "Painéis" (só Administrador, no computador) abre várias conversas lado a lado, ao vivo e
 *          sem atualizar a página; escolhe quantas ver (1 a 4), fixa as principais com o alfinete e fecha quando quiser; a escolha
 *          fica lembrada neste aparelho. Só canais e conversas do próprio Administrador (conversas diretas de outros continuam privadas).
 *   0.0.53 pente fino: prazo padrão 12 dias úteis (mensagem CONT-5), botão "Cliente aprovou" só para quem pode, Gerente vê custo e margem
 *          (só leitura), campos de PIX sem uso comentados, textos 110%/4x/PIX 5% (teto 7%), cache offline das páginas limpo ao trocar de pessoa.
 *   0.0.52 Setor Social Mídia: perfil novo "Social Mídia" (só os cards do setor, sem clientes, orçamentos, preços e financeiro),
 *          calendário de postagens (Instagram, Facebook, status do WhatsApp: data, horário, legenda e status até "Publicado"),
 *          banco de conteúdo (fotos, vídeos e .zip por produto e ambiente, guardados no disco do servidor), pacotes para o
 *          Presidente (baixar arquivos, copiar legenda, marcar "Publicado" só o Presidente), campanhas e metas anotadas à mão,
 *          canal "Social Mídia" no chat e registro no log de auditoria. Limpeza manual de arquivos com mais de 90 dias.
 *   0.0.54 Aviso de mensagem do chat na tela: em qualquer tela do sistema aparece um aviso (nome em negrito, conversa e começo do
 *          texto) quando chega mensagem; clicar abre a conversa certa (canal ou direta). Não avisa mensagem própria nem conversa já aberta;
 *          mensagens seguidas se juntam; some em 8 s; contador vermelho de não lidas no card Chat interno.
 *   0.0.55 Orçamento "quente": na lista, dar 2 cliques rápidos na bolinha amarela marca o orçamento como prestes a fechar (foguinho
 *          animado ao lado do nome, sobe para o topo dos amarelos); 2 cliques de novo desmarca. Só Administrador e Vendas; vai no log.

 *   0.0.56 Situações da lista de orçamentos com ícones 3D animados no lugar das bolinhas: aviãozinho (não enviado), relógio
 *          (aguardando retorno; o duplo clique para "quente" continua nele), caixa de encomenda com selo de etapa (pedido fechado) e
 *          selo X (não fechou). Mesmas cores e ordem; legenda atualizada; animação parada para quem pede menos movimento.
 *   0.0.57 Chat: balão flutuante no canto inferior direito em qualquer tela (janelinha no computador, folha que sobe no celular)
 *          com contador de não lidas, lista e conversa ao vivo; apagar mensagem (cada um apaga as suas, o Administrador qualquer uma;
 *          o texto some de verdade); fixar conversa no topo e ocultar para mim (só para quem pediu, volta com mensagem nova);
 *          balões de mensagem, resposta citando, emojis e dia separado. O log registra "mensagem apagada" sem o conteúdo.
 *   0.0.58 Só dois cargos: Administrador (Presidente) e Gerente Geral. O Gerente Geral pode TUDO (preços, catálogo, Equipe, Empresas, Backups,
 *          Configurar PDF, margem, exclusão, Publicado, Avisos do chat), com UMA restrição: não envia nada pelo WhatsApp (botões e links
 *          de WhatsApp somem). A conta do Presidente só ele mesmo altera. Vendas, Financeiro, Auxiliar, Agenda e Social ficam aposentados:
 *          quem tinha esses cargos foi inativado (nada apagado) e o Presidente reativa como Gerente Geral na Equipe.
 *   0.0.59 Tela "Permissões do Gerente Geral" (só o Administrador, em Equipe e no menu): interruptores liga/desliga por área e ação, para todas as
 *          empresas e valendo já na próxima ação do Gerente; "Restaurar padrão"; cada mudança no log. Padrão = Gerente faz tudo, menos
 *          WhatsApp. O servidor confere cada rota. Presidente nunca é alterado por outro cargo; só o Presidente cria/promove Administrador.
 *   0.0.60 Cortina montada do zero não avisa mais DES-001/002/003, FIX-001/002 ausentes: só vale o que está no Catálogo.
 *   0.0.61 Modelos de cortina: cards enxutos (só título [ ], nome em negrito e etiquetas coloridas: Wave, Prega macho, Franzido, Com forro,
 *          Motorizada, Trilho duplo, Inativo). Tecidos, trilho, acessórios e mão de obra saíram do card (seguem na edição).
 *   0.0.62 Manual de Treinamento do Robô Orçamentista (PDF, v1.1) disponível no card Equipe (botão no topo; Administrador e Gerente Geral).
 *   0.0.63 Tabela da Casa do Cortineiro de 23/09/26: nomes exatamente como na tabela (com código do tecido), custo e venda (markup da
 *          categoria) atualizados, 16 produtos novos, PÇ FECHADA, varões não suíços e acessórios/suportes deles inativados.
 *          Largura do rolo a confirmar em LINHO TELA, BLACKOUT DECORADO 80% e LINHO BORDADO. Orçamentos existentes não mudam.
 *   0.0.64 Só duas contas: Presidente (acesso total) e UM Funcionário (antes "Master Vendas"). O Funcionário faz todo o dia a dia de vendas, mas não
 *          altera cadastros (produtos, preços, regras, fornecedores, Empresas, Equipe), não vê custo/margem e não envia pelo WhatsApp (salva/baixa o PDF).
 *          Modelo de cortina ou persiana criado por ele fica "Aguardando aprovação do administrador" até o botão Aprovar (vai para o Log).
 *          Gerente Geral aposentado (quem era Gerente virou Funcionário); some a tela "Permissões do Gerente Geral". Manual do robô v1.2.
 *   0.0.65 Manuais removidos do sistema: botão "Manual do robô" saiu do card Equipe e o PDF não é mais servido (arquivos guardados, só desativados).
 *   0.0.66 Migração 0065: mantém só a conta gabriel@ (ADMIN); as demais são excluídas (histórico preservado) e as sessões derrubadas;
 *          gabriellypazello@ é apagada de vez quando não tem vínculo. Sem gabriel@ ADMIN ativo, a migração não exclui ninguém.
 *   0.0.67 Fase 1 do visual novo: menu lateral esquerdo por categorias (gaveta e barra inferior no celular, busca no menu). Cards seguem na tela inicial até a fase 2.
 *   0.0.68 Fase 2 do visual novo: painel inicial no lugar dos cards (números do dia, agenda de hoje, orçamentos quentes, pedidos, alertas de chat/MEI/medições e Favoritos); financeiro só para o Presidente.
 *   0.0.69 Fase 3 do visual novo (orçamentos): lista com filtros em pílulas; editor com resumo fixo à direita (PC) e barra de total no celular. Só visual.
 *   0.0.70 Fase 3 do visual novo (pedidos): lista com pílulas e barra de progresso; detalhe com abas (Resumo, Itens, Compras, Financeiro, Documentos, Histórico). Só visual.
 *   0.0.71 Fase 4 do visual novo (demais telas): peças comuns (components/pagina.tsx); Clientes, Fornecedores, Catálogo, Financeiro, Equipe, Agenda, Instalações, Pós-venda, Compras, Relatórios, Serviços terceirizados, Social, Empresas, Configurar PDF, Logs, Backups, Mensagens rápidas e login; cantos maiores. Só visual.
 *   0.0.72 Novo layout de PDF "Proposta formal" (Configurar PDF): faixas cinza, tabelas de Produtos e Serviços, pagamento e assinatura. Layouts existentes não mudam.
 *   0.0.73 Ajuste para celular: tela inicial não estoura mais para o lado, campos com 16 px (sem zoom no iPhone), toque com no mínimo 40 px, janelas cobrem os botões flutuantes, Equipe sem texto sobreposto. Só visual.
 *   0.0.74 Configurar PDF: o botão Salvar configuração ficava escondido atrás da barra do celular e do menu lateral; agora aparece acima deles. Só visual.
 *   0.0.75 Nome do PDF do orçamento: DHC-Cliente-Ref-orc-2026-0008-versão 17; a contagem do código ORC-AAAA-NNNN recomeça em 0001 a cada ano (só orçamentos novos).
 *   0.0.76 Novo layout de PDF "Proposta Premium" (Configurar PDF): cabeçalho com logo, tabela de itens, resumo financeiro e termo de aceite, 4 cores trocáveis (principal, destaque, escura, fundo) e 3 predefinições neutras. Layouts antigos não mudam.
 *   0.0.77 Nome do PDF no WhatsApp do celular sem acento quebrado (versão sai como "versao" no compartilhar; download e link mantêm "versão"); sigla da empresa com letras soltas (D.H.C) sai DHC.
 *   0.0.78 Chat interno estilo Telegram: envio de PDF, JPG e PNG (miniatura da imagem, cartão do PDF com nome e tamanho), mensagem de voz com gravação e player com barra de progresso, campo de escrever ajustado para celular, tablet e computador; funcionário novo não vê conversas, arquivos e áudios de antes de ser criado. Arquivos ficam em /dados/chat.
 *   0.0.79 Agenda única: medições, instalações e reuniões numa agenda só (Dia, Semana e Mês, horários, cores por tipo e alertas de atrasado, conflito, a conferir e sem data). Reunião é compromisso novo (marcar, editar, concluir, cancelar; cliente opcional). Instalações passaram para dentro da Agenda (aceite na obra continua offline); endereços antigos redirecionam.
 *   0.0.80 Clientes: a busca também acha cadastros inativos (com etiqueta) e o aviso de WhatsApp/CPF repetido diz o nome do cliente existente e se está inativo.

 *   0.0.81 Clientes: o Presidente pode EXCLUIR o cliente de vez (senha de exclusão); com histórico mostra o resumo do que será apagado (orçamentos, pedidos, medições, reuniões, combustível) e pede o nome do cliente; o já pago/recebido fica no financeiro. Entra no log e sai da cópia offline.
 *   0.0.82 Robô do WhatsApp: cliente inativo agora recebe resposta clara (existe, está inativo, acionar supervisor) em buscar/cadastrar/criar orçamento; chave de repetição inclui o item e o conteúdo (várias edições na mesma mensagem não são ignoradas); recusas ficam no log da API. Sem mudança de cálculo.
 *   0.0.83 Robô do WhatsApp: persiana exige só largura, altura e produto (cor, lado e acionamento têm padrão ou são ignorados); cortina sem pedido do cliente é sempre WAVE; null e texto vazio valem como não informado.
 *   0.0.84 Separação de logins por empresa: sem seletor de empresas; cada login vê só a sua empresa (equipe, logs, acessos); tela de login com a logo da desenvolvedora (provisória DEV) e sem nome de loja; contas matildevizare@ (Vizare) e joaoslim@ (C.G.A PERSIANAS, antiga Slim), senha inicial @123.
 *   0.0.85 Botão flutuante da Muse (só o Presidente de cada empresa): canto inferior direito, acima do balão do chat, com a foto do agente
 *          da empresa (Empresas > Muse) e abre a Muse em nova aba (padrão https://muse.ai/, editável por empresa). Sem foto, ícone padrão.
 *   0.0.87 Menu lateral: nova categoria Ajuda com "Manual do sistema (PDF)" (abre em nova aba, qualquer conta logada); PDF servido pela API autenticada.
 *   0.0.88 Menu lateral: o item da tela atual fica destacado também quando só a pesquisa muda (Novo orçamento x Orçamentos, Novo cliente x
 *          Clientes), no PC e no celular (gaveta e barra inferior); foco por teclado visível. Só visual.
 *   0.0.89 Ícone do app (celular e computador) por empresa: o Presidente de cada empresa troca em Empresas > Ícone do app; vale para o app instalado a partir do login daquela empresa; voltar ao padrão. Quem já instalou pode precisar reinstalar.
 *   0.0.90 Funcionário com acesso total ao menu Social mídia (calendário, pacotes, banco de conteúdo, campanhas, marcar Publicado, limpar antigos) e ao canal Social do chat; Agenda e obra já eram totais. Custo, margem, preços, cadastros e configuração seguem bloqueados.
 *   0.0.91 Social Mídia: "Marcar como Publicado" em um clique, de qualquer status (sem exigir a sequência); corrigido o botão do detalhe da postagem, que voltava para "Em produção". Botão flutuante da Muse removido (card em Empresas escondido).
 *   0.0.92 A chave "Pode ver custos de fábrica" (Equipe) passa a valer para o Funcionário, só leitura; quem não é o Presidente e vê custo fica no log de auditoria (1 registro por hora por alvo).
 *   0.0.94 Agenda: sábado e domingo em laranja negrito com fundo leve na coluna (só visual).
 *   0.0.95 Funcionário: Financeiro, Serviços terceirizados e Relatórios com acesso total (menos a aba Configurar, só Presidente) e Catálogo só leitura com consulta no log.
 *   0.0.93 Equipe: botão "Permissões" em cada integrante (ver custos, desconto máximo, comissão), vale também para quem já estava cadastrado; mudança vai ao log.
 *   0.0.96 Ajuda: novo item "Atualizações desde 0.0.79 (v3.1, complemento)" com o PDF complementar ao Manual v3.0 (que continua no menu). Só documentação.
 *   0.0.97 Busca rápida do catálogo: botão flutuante (ícone do card Catálogo, acima do chat) em todas as telas para quem vê o catálogo; janela grande só de
 *          leitura com busca, lista espaçada, ficha técnica do produto e botão Copiar. Mesma regra de custo e mesmo registro "Catálogo consultado" no log.
 *   0.0.98 Senha provisória de 6 dígitos (troca a cada 5 min, só o Presidente vê, no painel inicial com contador e Copiar) e Modo Auditoria do Funcionário:
 *          o Presidente digita a senha no campo do funcionário em Equipe e clica Ativar (ou o funcionário digita) e ele assume por 5 min as permissões do
 *          Presidente, menos excluir produto/serviço e alterar nome, preço de venda ou custo (Configurar, Equipe, Empresas, Backups e WhatsApp seguem bloqueados).
 *          Sem o Modo Auditoria o Funcionário só VÊ os modelos; editar/excluir pede a senha (1 min sem liberar volta ao início). Tudo marcado no log.
 *   0.0.99 Equipe: ao lado do contador do Modo Auditoria, botão PRORROGAR com +1 (cada clique soma 1 minuto, só o Presidente; vai ao log).
 *   0.0.100 PDF: tecido (ou forro/trilho) trocado na tela do item passa a aparecer no PDF; antes a linha "Tecido" sumia porque o PDF buscava o SKU original do modelo.
 *   0.0.101 Título do item da cortina acompanha o tecido/forro trocados nos componentes; formulário do modelo com exemplo, seleção de tecido/forro e nome automático; fator padrão do forro 1,6 (era 1,8).
 *   0.0.102 Barra padrão da cortina passa de 20 para 10 cm (opções 10, 12, 14, 16, 18, 20 e 30 a 70); forro exige sobra mínima de 10 cm para ficar deitado.
 *   0.0.103 Trocar um componente (tecido, forro, trilho, acessório, bandô...) refaz o cálculo com as regras do produto NOVO (rolo, corte, barra, faixa de preço, alertas). Orçamento que fica sem itens é descartado (rascunho v1) ou pode ser excluído sem motivo.
 *   0.0.104 Tela de login ganha "Esqueci minha senha": o Presidente (e só ele) volta a senha para @123 digitando o login e a chave de recuperação guardada no Easypanel (RECUPERACAO_CHAVE); troca obrigatória no próximo acesso.
 *   0.0.105 Serviços terceirizados: botão "Adicionar serviço" (quantos precisar, ex.: taxa de retorno) com soma no total a receber.
 *   0.0.106 Serviços terceirizados: baixa (individual e em lote) com data do recebimento, estorno, filtro A receber/Recebidos/Todos e relatório de recebidos; a baixa vira receita (conta 1.05) no Financeiro.
 *   0.0.107 Serviços terceirizados na Agenda: hora, duração, responsável e observações no serviço; compromisso espelhado na Agenda (tipo próprio, faixa "Sem hora definida"), conflito de horário com confirmação, baixa vira concluído. Edição só em Serviços terceirizados.
 *   0.0.108 Serviços terceirizados: botão "Reuniões duplicadas" lista as reuniões lançadas à mão que repetem um serviço (mesma data e cliente) e cancela as marcadas (nunca exclui); serviço, valor e baixa não mudam.
 *   0.0.109 Financeiro (etapa 1): cartão de crédito como tipo de conta (fechamento, vencimento, limite; fora do total de caixa e banco), forma de pagamento, conta/cartão, observação e anexos nos lançamentos, baixa com valor efetivamente pago (original preservado).
 *   0.0.110 Chat interno: canais e avisos do sistema só para o Presidente (Funcionário vê só conversas diretas); avisos automáticos com remetente "Sistema" e etiqueta colorida por setor (FINANCEIRO em #Financeiro e #Geral); ícone por canal (padrão por tipo, o Presidente troca).
 *   0.0.111 Financeiro (etapa 2): aba Contas fixas (Copel, condomínio, internet, financiamento): lançamento automático em A pagar nos próximos meses, valor fixo ou variável ("a confirmar"), ajuste de um mês sem mexer nos outros, pausar/encerrar mantendo o histórico, conta/cartão de débito, categorias 5.06 e 5.07.
 *   0.0.112 Reunião duplicada cancelada avisa o responsável no chat: conversa "Sistema" (só leitura, visível ao Funcionário) com etiqueta AGENDA.
 *   0.0.113 Financeiro (etapa 3): aba Faturas e cartão de crédito: compra parcelada cai nas faturas certas pelo fechamento do cartão, cada fatura vira uma conta em A pagar (total e vencimento), pagar a fatura só baixa o caixa (sem despesa nova no DRE), fatura fechada em valor único, saldo "usado" do cartão e alertas de fechamento/vencimento no Resumo.
 *   0.0.114 Alertas de conta a pagar (financeiro): aviso do Sistema no chat (#Financeiro e #Geral, etiqueta FINANCEIRO) quando faltam 2 dias ou menos para vencer e, uma vez, quando vence sem baixa; ícone de alerta com contador no menu Financeiro; some ao dar baixa.
 *   0.0.115 Chat: permissão por usuário "Lê avisos financeiros" (Equipe > Permissões, só o Presidente liga): lê só o canal #Financeiro, sem escrever e sem ver os outros canais (migração 0084).
 *   0.0.116 Novo cargo Atendente - Nível 1 (abaixo do Funcionário): agenda e clientes próprios, orçamento só em rascunho (Funcionário/Presidente enviam), chat só com conversas diretas, sem Financeiro/custos/avisos; permissões ajustáveis pelo Presidente por empresa (Equipe > Permissões do Atendente); troca de cargo no log (migração 0085).
 *   0.0.117 Importação de nota fiscal (XML) para consulta: NF-e e NFS-e do portal, vínculo ao pedido/cliente, aba Documentos do pedido, busca em Financeiro > Notas fiscais, bloqueio de duplicidade (migração 0086).

 *   0.0.118 Modo Auditoria do Funcionário sem restrições: tudo do Presidente (Equipe, preços, Backups, WhatsApp, Financeiro > Configurar), todos os canais do chat; só NÃO exclui produtos e cadastros; menu atualiza sozinho ao ativar/vencer; botão Abrir Contas e cartões nas Faturas (sem migração).
 *   0.0.119 Agenda única: período (Manhã/Tarde/Dia todo) no serviço terceirizado; intervalo mínimo de 2h30 entre compromissos de qualquer tipo (aviso); aviso quando a reunião parece instalação/duplica serviço; Agenda recarrega sozinha a cada 20 s (migração 0087, manual v3.15).
 *   0.0.120 Avisos da Agenda no celular (push): véspera às 18h e 1 hora antes de cada compromisso, com cliente, horário e endereço; botão Ativar avisos na Agenda; Presidente pode receber também os da equipe (migração 0088, manual v3.16).
 *   0.0.121 Intervalo mínimo de 2h30 corrigido: conta do FIM de um compromisso ao INÍCIO do próximo (antes: início a início), nos 4 tipos (sem migração, manual v3.17).
 *   0.0.122 Agenda: serviços terceirizados só por período (Manhã/Tarde, sem hora digitada) no mesmo dia não geram o aviso de 2h30; sobreposição continua conflitando (sem migração, manual v3.18).
 *   0.0.123 Agenda por proximidade (só o Presidente): base digitada na tela, endereço próprio por compromisso, sugestão de agrupar instalações/visitas próximas (visita sempre antes da instalação, 2h30, economia mínima), mapa do dia e combustível em R$ só com dados cadastrados (migração 0089, manual v3.19).
 *   0.0.124 API da Gabrielly (Fase 1, /api/v1 com token do Presidente): serviços terceirizados, Agenda (visita, ligação, reunião, pessoal) e consulta de clientes com as mesmas regras da tela; serviço terceirizado Concluído/Cancelado (cancelado sai da Agenda e do A receber); tela Token da API (migração 0090, manual v3.20).
 *   0.0.125 API da Gabrielly (Fase 2, /api/v1): orçamento em rascunho com item por modelo pronto (simular, totais, margem % e pontos de atenção), parados, pedidos e Financeiro só em leitura e chat em conversas diretas; sem migração (manual v3.21).
 *   0.0.126 API da Gabrielly (Fase 3, parte 1): GET /api/v1/docs com o documento vigente e ping com todas as permissões, podeVerCustos e versão do sistema; sem migração (manual v3.22).
 *   0.0.127 API da Gabrielly (Fase 3, clientes): criar e editar cliente (endereço incluso) pelo mesmo serviço da tela, duplicado por telefone/CPF antes de criar e histórico do cliente em leitura; sem migração (manual v3.23).
 *   0.0.128 API da Gabrielly (Fase 3, terceirizados): relatório mensal em leitura (serviços por empresa, peças, total, recebidos e pendências sem endereço ou sem hora); sem migração (manual v3.24).
 *   0.0.129 API da Gabrielly (Fase 3, Agenda inteligente): sugestões de agrupar, rota do dia e janelas livres em leitura, sem nunca expor a base; sem migração (manual v3.25).
 *   0.0.130 API da Gabrielly (Fase 3, Financeiro em leitura): vencimentos por período com origem, contas a pagar por categoria, cartões e faturas e DRE do mês (com Pode ver custos); sem migração (manual v3.26).
 *   0.0.131 API da Gabrielly: avisos desde uma data
 *   0.0.132 API da Gabrielly: orçamento inteiro em rascunho e catálogo
 *   0.0.133 API da Gabrielly: Social Mídia e pedidos
 *   0.0.134 Meta do mês (ganho líquido) no Financeiro e na tela inicial, com ritmo, falta por dia útil e API; migração 0092 (manual v3.30).
 *   0.0.135 Estoque de insumos (deslizante, entretela, garra, terminal): saldo, compra do pacote/rolo, baixa automática por momento, inventário, aviso de saldo e API em leitura; migração 0093 (manual v3.31).
 *   0.0.136 Atendimento IA (WhatsApp), base: webhook seguro da Meta (assinatura), recebe e envia, conversas, pausa geral e por conversa, teto de gasto da IA e log; só Presidente; migração 0094 (manual v3.32).
 *   0.0.137 Atendimento IA (WhatsApp), robô: Claude atende em modo Teste com o manual da Gabrielly (v1), filtro de saída, ficha, cliente e rascunho vazio, passa ao Gabriel, horário e teto; sem migração (manual v3.33).
 *   0.0.138 Robô do WhatsApp: manual da Gabrielly volta a citar crédito em até 12x com acréscimo (filtro aceita só essa frase); sem migração (manual v3.34).
 *   0.0.139 Agenda: serviço terceirizado mostra o nome do cliente no lugar de [TERCEIRIZADO] (o tipo fica na cor teal); sem migração (manual v3.35).
 *   0.0.140 Equipe: botão "Copiar ID" em cada integrante (para configurar integrações, ex.: WHATSAPP_USUARIO_ID); sem migração.
 *   0.0.141 Robô do WhatsApp: manual da Gabrielly v2 (exemplos de tom no prompt, projeto grande, proposta em até 12 horas úteis); uma mensagem por resposta, sem pedir bairro, sem citar nome da equipe, rascunho com nome/objetivo/ambiente/medida ou foto, filtro aceita medida "2,50 x 2,60"; sem migração (manual v3.36).
 *   0.0.142 Robô do WhatsApp: manual da Gabrielly v3 (conhecimento de produto, indicação pelo incômodo, objeções); filtro libera só o % da tela solar (1/3/5%) e do blackout (70/100%); motivo "pediu fotos da DHC"; sem migração (manual v3.37).
 *   0.0.143 Robô do WhatsApp: correção do filtro da tela solar (o % volta a passar quando a mensagem fala de tela solar e repete o número em outra frase; mensagem que fala de dinheiro não libera nenhum %); sem migração.
 *   0.0.144 Robô do WhatsApp: "fechado" sobre tecido não chama mais o Gabriel (precisa falar de negócio);
 *            cliente antigo cadastrado sem o 9 é reconhecido quando o WhatsApp manda com o 9 (não duplica);
 *            painel/persiana até 6 m de largura deixa de ser medida estranha; painel mostra o motivo da
 *            chamada (lista, conversa e log); botões flutuantes (catálogo, chat, site) somem na tela do
 *            Atendimento IA no celular; sem migração.
 *   0.0.145 Atendimento IA: botão "Resetar conversa (teste)" na conversa, só no modo Teste (apaga as mensagens da
 *            conversa para recomeçar o teste do robô; o log e o gasto ficam); sem migração.
 *   0.0.146 Resetar conversa (teste) completo: além das mensagens, apaga a ficha coletada, motivo de chamada, contagem de
 *            medida estranha, vínculo com o cliente e o rascunho do robô (e o cliente, se o próprio robô o cadastrou e
 *            nada mais depende dele); o robô recomeça como com cliente novo. Só modo Teste; sem migração.
 *   0.0.147 Robô do WhatsApp (manual v4): limite de chamadas por conversa sobe para 120/hora e 400/dia (e o Resetar zera o
 *            contador, mantendo o gasto); rascunho grava sempre, inclusive para cliente antigo de outro vendedor, sem duplicar;
 *            mensagens e fechamento curtos; sem prazo em horas (retorna o quanto antes); foto só do que importa para cortina e
 *            persiana; largura acima de 6 m só pede confirmação e o atendimento segue (nunca chama o Gabriel por largura; altura impossível segue chamando). Demais regras do manual iguais; sem migração.
 *   0.0.148 Robô do WhatsApp (manual v5): tamanho e organização das mensagens. Limite de caracteres por tipo (saudação 200, coleta 280,
 *            foto 300, explicação 380, fechamento 300, aviso 140; teto 400), uma só reescrita curta quando passa do limite (validada
 *            e pelas mesmas travas; se falhar vale a original), no máximo dois blocos, e linha "Tamanho da mensagem" no Log do painel. Sem migração.
 *   0.0.149 Botões e animações (só visual): botão Instagram ao lado do Site (mesmo tamanho; endereço do cadastro da empresa); botão do chat
 *            do mesmo tamanho do catálogo; toque padrão em todos os botões; menus, gavetas, janelas e avisos deslizam na entrada e na saída. Sem migração.
 *   0.0.150 Modo Auditoria e senha provisória removidos por completo (cartão, Equipe, faixa dos modelos, rotas, colunas; migração 0095). Modelos seguem só do administrador. Manual v3.41.
 *   0.0.151 Atendimento IA: o robô do WhatsApp manda o site como portfólio (cartão com foto e botão, uma página por modelo). Abas Links do site e Relatório de links (só Presidente), estados Desligado/Teste/Ativo, conferência diária, cliente real nunca recebe rascunho; API da Gabrielly (links-site). Migração 0096. Manual v3.42.
 *   0.0.153 Tela inicial mais limpa: saem do Início a Agenda de hoje, os Orçamentos quentes e o Financeiro (limite do MEI, meta, vence hoje, vencido); seguem completos nos menus próprios. Pedidos para acompanhar fica. Manual v3.44.
 *   0.0.154 Robô do WhatsApp, "vou pensar": validade da proposta só com proposta enviada (sem proposta o sistema tira a frase), "vou pensar" sempre pelo site (Instagram, sem repetir a página). Manual do robô v7. Sem migração. Manual v3.45.
 *   0.0.155 Instagram nos links do robô: ativa só com o endereço do perfil conferido (sem prévia obrigatória, botão Conferir endereço); sem prévia da Meta, o cartão usa a foto do Site ou a logo da empresa; em conversa de teste a foto vem do Site de teste, nunca do oficial. Nunca link pelado. Sem migração. Manual v3.46.
 *   0.0.156 Modelos do robô (fase 1 do orçamento automático pelo WhatsApp): código, limites de venda e (na cortina) folga sobre o vão nos modelos
 *            prontos de cortina/persiana; API da Gabrielly completa (GET/PATCH /api/v1/modelos-robo), tela "Modelos do robô" do Presidente liga/desliga
 *            a chave liberado_robo (só com o modelo completo). Persiana "motorizável" deixa manual/motorizado como escolha do item. Regra de medida nova
 *            (sistema todo): persiana fora do vão +20 cm largura/altura (Caixa Box +12/+18), dentro do vão -1/-1 cm, área faturável a 2 casas; cortina
 *            continua só com a medida do cliente, sem folga. Migração 0097. Manual v3.47.
 *   0.0.157 Robô monta o orçamento e envia o PDF sozinho (fase 1 do orçamento automático pelo WhatsApp, PR B — só no número de teste): a partir de um
 *            modelo liberado, inclui o item (motor calcula, robô nunca escreve preço/medida), confere dados, margem (precisa estar VERDE) e documento,
 *            congela a versão (congelarParaRobo, sem a permissão orcamentos.enviar) e manda o PDF pela Meta (enviarDocumento). Idempotente por
 *            orçamento+versão (wa_propostas_robo), nunca envia sem id da Meta, retentativa crescente (1/5/15/60 min) em falha, reprova/retém e avisa o
 *            Gabriel quando algo não fecha. Controle "Proposta automática" em Controles do Atendimento IA. Migração 0098. Manual v3.48.
 *   0.0.158 Robô decide sozinho mandar a proposta (fase 1 do orçamento automático pelo WhatsApp, PR C — só no número de teste): ferramentas
 *            incluir_item_orcamento (inclui/troca um item por ambiente, a partir de um código da tabela de modelos liberados, cacheada à parte
 *            do manual), confirmar_e_enviar_proposta (só existe depois de pelo menos um item incluído; quem decide enviar de verdade continua
 *            sendo o código, pelas 3 conferências) e consultar_proposta_enviada (nunca traz preço nem total). Aba "Propostas do robô" no
 *            Atendimento IA e mesma lista pela API da Gabrielly (GET /api/v1/propostas-robo), com resumo diário. Sem migração. Manual do robô v8.
 *   0.0.159 Tela "Modelos do robô" (Catálogo, só quem pode editar o catálogo): a rota já existia desde a 0.0.156 mas não tinha tela. Lista os
 *            modelos prontos (cortina e persiana), código do robô, limites e folga editáveis ali mesmo, e a chave de ligar o robô para aquele
 *            modelo (só liga com o modelo completo). Sem migração, sem mudar o manual do robô.
 *   0.0.160 Ícones nos cards dos modelos prontos de cortina (Wave, Prega macho, Franzido) e persiana (rolô, romana, horizontal, vertical, celular,
 *            painel, double vision) no lugar do texto grande, e na lista "Modelo pronto" do orçamento. Persiana mostra só título, nome e etiquetas.
 *            Só visual, sem migração. Manual complemento v3.51.
 *   0.0.161 Menu mais claro (só navegação): Cadastro separado em subtítulos (Pessoas e empresas, Produtos e serviços, Modelos e regras), "Novo produto
 *            ou serviço" num item só, Fornecedores sem repetir em Compras, Modelos do robô e Regras de instalação no menu, Administração em
 *            Equipe e segurança / Empresa / Integrações; Catálogo com um menu "Modelos e regras" no lugar de 6 botões. Sem migração, sem regra nova.
 *   0.0.162 Foto do produto no Catálogo: uma foto por produto (JPG reduzido no navegador, guardada no banco, isolada por empresa), adicionada no
 *            cadastro do produto (só quem edita o catálogo), miniatura na lista e foto na ficha da Busca rápida. Migração 0099.
 *   0.0.163 "Incluir item" do orçamento em menos passos (só tela, o cálculo e as regras não mudam): cortina e persiana passam de 5 para 3 passos
 *            (1 Medidas e modelo, 2 Tecido e trilho / Persiana e cor, 3 Conferir) e o serviço fica em 1 passo só (ambiente e serviços juntos,
 *            sem Avançar). A persiana mostra "Persiana e comando" antes de "Cor e peças". Manual v3.54.
 *   0.0.164 Botões organizados (só layout): Agenda, Serviços terceirizados, Financeiro e Equipe mostram a ação principal e põem as secundárias no
 *            botão "Mais"; no celular o fim das telas ganha folga para os botões flutuantes (Site, Instagram, Catálogo, Chat) não taparem o conteúdo. Manual v3.55.
 *   0.0.165 Subtítulos do menu lateral (Orçar, Pessoas e empresas etc.) em negrito e cor mais escura, para ler melhor. Só visual.
 *   0.0.167 Mapas (Mapa do dia da Agenda, rota e pino do cliente): Ctrl + roda do mouse dá zoom + ou - no mapa (e não na página); sem Ctrl a página rola normalmente. Manual v3.57.
 *   0.0.168 Atalhos de teclado configuráveis (Alt + letra abre as telas; Ctrl + S salva); o Presidente troca as teclas em Ajuda > Atalhos de teclado,
 *            valem para a empresa toda. Migração 0100 (coluna nova em lojas). Manual v3.58.
 *   0.0.169 Velocidade (sem mudar nenhuma regra): menos chamadas repetidas ao abrir cada tela, lista de clientes e de orçamentos sem baixar a cópia offline a cada visita (vale por 5 a 10 min), avisos em segundo plano pausam com a aba escondida e a cópia offline de orçamentos é montada em paralelo.
 *   0.0.171 Modelos prontos de cortina e persiana em lista (opção A do Gabriel): desenho realista do produto, título padrão curto em cor neutra,
 *            linha cinza com o título de identificação e etiquetas só de Forro/Motor; vale no Catálogo e na escolha do modelo no item do orçamento.
 *            Só visual, sem migração. Manual v3.60.
 *   0.0.172 Do orçamento ao pedido com menos cliques (só caminho, sem regra nova nem migração): ao aprovar, o painel já vem preenchido e dá para
 *            registrar o sinal e liberar as compras na mesma ação; no pedido, "Marcar todas como enviadas" e "Chegou tudo"; a lista de pedidos
 *            mostra o próximo passo (e resolve enviar/receber ali); agendar a instalação já vem com instalador e data sugeridos. Manual v3.60 (seção 9.49, que o manual chama de 0.0.170).
 *   0.0.173 Visual novo "Obsidiana" (base, menu e Início): cores neutras de alto contraste, fontes Inter e Sora, cantos maiores, fundo com brilho suave da cor da empresa,
 *            botões com profundidade, menu lateral flutuante em que cada item acende com fade ao passar o mouse, barra inferior flutuante no celular e Início com
 *            "Para fazer agora" (lista única com o botão que resolve). O balão flutuante do chat saiu da tela (o chat segue no menu, com o número de não lidas); ficam Catálogo, Site e Instagram. Só visual. Menu com os itens e ícones à mostra, busca única no topo (cliente, orçamento, pedido) e fundo contínuo.
 *   0.0.174 Visual Obsidiana em Orçamento e Pedido (só aparência): cabeçalho com código grande, itens em cartões com ícone, Total em destaque, linha do tempo das etapas do pedido. Nenhuma regra, cálculo ou ação mudou.
 *   0.0.175 Visual Obsidiana na Agenda (Dia, Semana, Mês, detalhe, mapa e logística: blocos tingidos pela cor do tipo, cabeçalho grande, hoje com a cor da empresa) e no Financeiro (números grandes no Resumo, cartões e listas). Só visual; nada de regra, valor ou dado mudou.
 *   0.0.176 Visual "Obsidiana" nas demais telas (login, clientes, catálogo e modelos, fornecedores, compras, estoque, instalações, pós-venda, terceirizados, notas fiscais,
 *            chat, social mídia, equipe, empresas, configurações, atalhos, WhatsApp e ajuda): botões, campos, selos de estado, interruptores e cabeçalhos no padrão
 *            do guia B, cores de estado (ok, aviso, erro, info) por variável do tema em claro e escuro. Só visual: nenhuma regra, cálculo ou dado muda.
 *   0.0.177 Correção de tela (vistoria geral): no passo a passo do Novo item, a mensagem de erro (ex.: "Informe o ambiente") espremia os cartões numa coluna estreita. Só visual.
 *   0.0.178 Vistoria (só tela): os botões flutuantes (Catálogo, Site e Instagram) continuam suspensos, mas ficam quase transparentes e deixam o toque passar quando estão em cima de outro botão ou link (celular e tela curta);
 *            a Agenda do Atendente não pede mais instalações que ele não pode ver (sem erro 403 silencioso). Zoom do mapa com Ctrl + roda conferido.
 *   0.0.179 Correção visual: ícones de situação (caixa do pedido, avião, relógio, selo) e o foguinho não aparecem mais pela metade na lista de orçamentos (ids de degradê repetidos entre os desenhos)
 *   0.0.180 Novo cargo "Presencial" (vendedor da visita na casa do cliente, no tablet; migração 0101, só aditiva): vê todos os clientes, monta o orçamento, mostra o PDF e fecha a venda na hora;
 *            vê só os orçamentos e pedidos dele e só acompanha a instalação. Sem custo, margem, saldo, sinal, forma de pagamento, fornecedores, Financeiro, chat, Social, Equipe e token de API.
 *            Desconto à vista até 7% (PIX 5% + até 2%), acima só com a senha do Presidente. Dados do tablet da conta Presencial ficam em espaço próprio (uma conta não lê o que a outra deixou). Manual v3.64.
 *   0.0.181 Cargo Presencial: o espaço próprio do tablet vale já na primeira tela depois de entrar ou sair (antes havia uma pequena janela de tempo); texto do manual corrigido (v3.65). Só tela e manual.
 *   0.0.182 Usar o sistema sem internet: o aparelho se prepara sozinho com internet (clientes, orçamentos, catálogo, agenda, dados e logo da empresa, telas e fontes); o botão Ver PDF (neste aparelho) monta o PDF provisório (layout padrão, sem link de pagamento) sem rede; o botão Sair não apaga mais as cópias do aparelho. Só tela e manual (v3.66).
 *   0.0.183 Consultar pedidos e a ficha do cliente sem internet (só leitura): cópia dos pedidos e do histórico de compras no aparelho; aprovar a venda segue só com internet. Sem migração. Manual v3.67 (seção 9.57).
 *   0.0.184 Abrir o app sem internet: a tela inicial (endereço de abertura do app) passa a ficar guardada no aparelho, e a tela "Sem conexão" ganha botões para as telas salvas. Sem migração.
 */
export const VERSAO_SISTEMA = '0.0.184';
