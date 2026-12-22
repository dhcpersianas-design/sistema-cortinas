/**
 * Quais ações entram no log de auditoria (Gabriel, 09/12/2026). A gravação é automática, no servidor:
 * toda requisição que muda dados e termina com sucesso (2xx) e está nesta lista vira um registro.
 * Chave = "MÉTODO /rota/com/:parametros" (igual ao cadastro da rota na API).
 */
import { CANAIS } from '../chat/canais.js';

export type TipoAuditoria =
  | 'ACESSO' | 'CLIENTE' | 'ORCAMENTO' | 'PROPOSTA' | 'LIBERACAO' | 'PEDIDO' | 'AGENDA'
  | 'PRECO' | 'CATALOGO' | 'FINANCEIRO' | 'EQUIPE' | 'EMPRESA' | 'CHAT' | 'SOCIAL' | 'SISTEMA';

export const NOMES_TIPO: Record<TipoAuditoria, string> = {
  ACESSO: 'Acesso (login e senha)', CLIENTE: 'Clientes', ORCAMENTO: 'Orçamentos', PROPOSTA: 'Envio de proposta',
  LIBERACAO: 'Liberação de margem/desconto', PEDIDO: 'Pedidos', AGENDA: 'Agenda (medição e instalação)',
  PRECO: 'Preços', CATALOGO: 'Catálogo e fornecedores', FINANCEIRO: 'Financeiro', EQUIPE: 'Equipe e perfis',
  EMPRESA: 'Empresas e PDF', CHAT: 'Chat interno (sem o conteúdo)', SOCIAL: 'Social Mídia', SISTEMA: 'Sistema',
};

export type TipoAlvo = 'orcamento' | 'pedido' | 'cliente' | 'produto' | 'usuario' | 'medicao';

export interface Regra {
  tipo: TipoAuditoria;
  acao: string | ((corpo: Record<string, unknown>) => { tipo?: TipoAuditoria; acao: string });
  alvo?: TipoAlvo;
  /** Campos do corpo que podem ir para o log (nunca senha, token nem dado de cartão). */
  corpo?: readonly string[];
  /** API v1: grava o estado ANTES e DEPOIS do registro (lido do banco) em vez de só o corpo enviado. */
  snapshot?: TipoSnapshot;
}

export type TipoSnapshot = 'servico' | 'reuniao' | 'medicao' | 'orcamento' | 'cliente' | 'postagem' | 'pedido' | 'modelo';

const PRECO_PRODUTO = ['precoVendaUnitario', 'custoUnitario', 'motivo', 'disponibilidade'] as const;

const STATUS_NOME: Record<string, string> = {
  AGUARDANDO_MEDICAO: 'Aguardando medição', EM_NEGOCIACAO: 'Em negociação', PERDIDO: 'Perdido',
};

const STATUS_SOCIAL: Record<string, string> = {
  IDEIA: 'Ideia', EM_PRODUCAO: 'Em produção', APROVADO: 'Aprovado', ENVIADO: 'Enviado ao Presidente', PUBLICADO: 'Publicado',
};

export const REGRAS: Record<string, Regra> = {
  // Nota fiscal importada (XML): o conteúdo do XML nunca vai para o log, só o que foi feito.
  'POST /api/notas-fiscais': { tipo: 'FINANCEIRO', acao: 'Nota fiscal importada (XML)' },
  'POST /api/notas-fiscais/:id/vinculo': { tipo: 'FINANCEIRO', acao: 'Nota fiscal importada vinculada a pedido/cliente' },
  'POST /api/notas-fiscais/:id/excluir': { tipo: 'FINANCEIRO', acao: 'Nota fiscal importada excluída' },
  // Vendedor do WhatsApp (12/12/2026): o detalhe de cada item fica na auditoria do orçamento.
  'POST /api/integracao/clientes': { tipo: 'CLIENTE', acao: 'Cliente cadastrado pelo atendimento do WhatsApp', alvo: 'cliente' },
  'POST /api/integracao/orcamentos': { tipo: 'ORCAMENTO', acao: 'Orçamento aberto pelo atendimento do WhatsApp' },
  'PATCH /api/integracao/orcamentos/:ref/condicoes': { tipo: 'LIBERACAO', acao: 'Condições alteradas pela Nota Privada (WhatsApp)', corpo: ['desconto_pix_pct', 'prazo_entrega_dias', 'validade', 'liberacao_administrador'] },
  'POST /api/integracao/orcamentos/:ref/enviar': { tipo: 'PROPOSTA', acao: 'Proposta aprovada na Nota Privada e enviada pelo WhatsApp' },
  // Social Mídia: nunca grava a legenda nem os arquivos, só o que foi feito.
  'POST /api/social/postagens': { tipo: 'SOCIAL', acao: 'Postagem criada', corpo: ['titulo', 'rede', 'dataPostagem'] },
  'PUT /api/social/postagens/:id': { tipo: 'SOCIAL', acao: 'Postagem editada', corpo: ['titulo', 'rede', 'dataPostagem'] },
  'POST /api/social/postagens/:id/status': { tipo: 'SOCIAL', acao: (c) => ({ acao: `Postagem marcada como "${STATUS_SOCIAL[String(c.status)] ?? String(c.status)}"` }), corpo: ['status'] },
  'DELETE /api/social/postagens/:id': { tipo: 'SOCIAL', acao: 'Postagem excluída' },
  'POST /api/social/arquivos': { tipo: 'SOCIAL', acao: 'Arquivo enviado ao banco de conteúdo' },
  'PATCH /api/social/arquivos/:id': { tipo: 'SOCIAL', acao: 'Produto/ambiente do arquivo alterado' },
  'DELETE /api/social/arquivos/:id': { tipo: 'SOCIAL', acao: 'Arquivo excluído do banco de conteúdo' },
  'POST /api/social/arquivos-antigos/apagar': { tipo: 'SOCIAL', acao: 'Arquivos de postagens antigas apagados (limpeza do Presidente)' },
  'POST /api/social/campanhas': { tipo: 'SOCIAL', acao: 'Campanha criada', corpo: ['nome'] },
  'PUT /api/social/campanhas/:id': { tipo: 'SOCIAL', acao: 'Campanha editada ou resultados anotados', corpo: ['nome'] },
  'DELETE /api/social/campanhas/:id': { tipo: 'SOCIAL', acao: 'Campanha excluída' },
  // Chat interno: só avisa que houve mensagem; o texto e as fotos nunca vão para o log.
  'POST /api/chat/mensagens': {
    tipo: 'CHAT',
    acao: (c) => ({ acao: typeof c.conversa === 'string' && c.conversa.startsWith('d:') ? 'Mensagem direta enviada no chat' : `Mensagem enviada no canal ${CANAIS.find((k) => k.id === c.conversa)?.nome ?? 'do chat'}` }),
  },
  'POST /api/chat/mensagens/:id/resolver': { tipo: 'CHAT', acao: (c) => ({ acao: c.resolvida === false ? 'Mensagem do chat reaberta' : 'Mensagem do chat marcada como resolvida' }) },
  'DELETE /api/chat/mensagens/:id': { tipo: 'CHAT', acao: 'Mensagem do chat apagada (sem o conteúdo)' },
  'PUT /api/chat/foto': { tipo: 'CHAT', acao: 'Foto de perfil do chat alterada' },
  // Clientes
  'POST /api/clientes': { tipo: 'CLIENTE', acao: 'Cliente criado', alvo: 'cliente' },
  'PATCH /api/clientes/:id': { tipo: 'CLIENTE', acao: 'Cliente editado', alvo: 'cliente' },
  // Orçamentos
  'PUT /api/orcamentos/:id': { tipo: 'ORCAMENTO', acao: 'Orçamento editado', alvo: 'orcamento' },
  'DELETE /api/orcamentos/:id': { tipo: 'ORCAMENTO', acao: 'Orçamento excluído', alvo: 'orcamento' },
  'POST /api/orcamentos/:id/nova-versao': { tipo: 'ORCAMENTO', acao: 'Nova versão do orçamento', alvo: 'orcamento' },
  'POST /api/orcamentos/:id/status': {
    tipo: 'PROPOSTA', alvo: 'orcamento', corpo: ['status'],
    acao: (c) => c.status === 'ENVIADO'
      ? { tipo: 'PROPOSTA', acao: 'Proposta enviada' }
      : { tipo: 'ORCAMENTO', acao: `Orçamento marcado como "${STATUS_NOME[String(c.status)] ?? String(c.status)}"` },
  },
  'POST /api/orcamentos/:id/quente': { tipo: 'ORCAMENTO', alvo: 'orcamento', corpo: ['quente'], acao: (c) => ({ acao: c.quente === false ? 'Orçamento: marca de quente removida' : 'Orçamento marcado como QUENTE (prestes a fechar)' }) },
  'POST /api/orcamentos/:id/link-publico': { tipo: 'PROPOSTA', acao: 'Link da proposta gerado', alvo: 'orcamento' },
  'POST /api/orcamentos/:id/mensagem-whatsapp': { tipo: 'PROPOSTA', acao: 'Mensagem de WhatsApp da proposta gerada', alvo: 'orcamento' },
  'POST /api/orcamentos/:id/liberar': { tipo: 'LIBERACAO', acao: 'Margem/desconto liberado pelo administrador', alvo: 'orcamento' },
  // Pedidos
  'POST /api/orcamentos/:id/aprovar': { tipo: 'PEDIDO', acao: 'Orçamento aprovado e virou pedido', alvo: 'orcamento' },
  'POST /api/pedidos/:id/conferir-medidas': { tipo: 'PEDIDO', acao: 'Medidas do pedido conferidas', alvo: 'pedido' },
  'POST /api/pedidos/:id/aditivo/confirmar': { tipo: 'PEDIDO', acao: 'Aditivo do pedido confirmado', alvo: 'pedido' },
  'POST /api/pedidos/:id/liberar-compras': { tipo: 'PEDIDO', acao: 'Compras do pedido liberadas', alvo: 'pedido' },
  'POST /api/pedidos/:id/aceite': { tipo: 'PEDIDO', acao: 'Aceite do cliente registrado', alvo: 'pedido' },
  'POST /api/pedidos/:id/cancelar': { tipo: 'PEDIDO', acao: 'Pedido cancelado', alvo: 'pedido' },
  'POST /api/pedidos/:id/nota-fiscal': { tipo: 'PEDIDO', acao: 'Nota fiscal registrada', alvo: 'pedido' },
  // Agenda
  'POST /api/medicoes': { tipo: 'AGENDA', acao: 'Medição agendada', alvo: 'medicao' },
  'POST /api/medicoes/:id/remarcar': { tipo: 'AGENDA', acao: 'Medição remarcada', alvo: 'medicao' },
  'POST /api/medicoes/:id/cancelar': { tipo: 'AGENDA', acao: 'Medição cancelada', alvo: 'medicao' },
  'POST /api/medicoes/:id/conferir': { tipo: 'AGENDA', acao: 'Medição conferida', alvo: 'medicao' },
  'POST /api/pedidos/:id/agendar': { tipo: 'AGENDA', acao: 'Instalação agendada', alvo: 'pedido' },
  'POST /api/pedidos/:id/desmarcar': { tipo: 'AGENDA', acao: 'Instalação desmarcada', alvo: 'pedido' },
  // Preços e catálogo
  'POST /api/catalogo/produtos': { tipo: 'PRECO', acao: 'Produto criado', alvo: 'produto', corpo: PRECO_PRODUTO },
  'PATCH /api/catalogo/produtos/:id': { tipo: 'PRECO', acao: 'Produto editado (preço)', alvo: 'produto', corpo: PRECO_PRODUTO },
  'DELETE /api/catalogo/produtos/:id': { tipo: 'CATALOGO', acao: 'Produto excluído', alvo: 'produto' },
  'PUT /api/catalogo/produtos/:id/foto': { tipo: 'CATALOGO', acao: 'Foto do produto alterada', alvo: 'produto' },
  'DELETE /api/catalogo/produtos/:id/foto': { tipo: 'CATALOGO', acao: 'Foto do produto removida', alvo: 'produto' },
  'PUT /api/catalogo/produtos/:id/barras': { tipo: 'PRECO', acao: 'Tabela de barras do trilho alterada', alvo: 'produto', corpo: ['barras'] },
  'PATCH /api/catalogo/categorias/:id': { tipo: 'PRECO', acao: 'Categoria/markup alterado', corpo: ['nome', 'markupPct', 'motivo'] },
  'PUT /api/catalogo/categorias/:id/instalacao': { tipo: 'PRECO', acao: 'Instalação da categoria alterada' },
  'POST /api/catalogo/categorias': { tipo: 'CATALOGO', acao: 'Categoria criada', corpo: ['nome'] },
  'POST /api/catalogo/importacao/aplicar': { tipo: 'PRECO', acao: 'Importação de preços aplicada' },
  'POST /api/catalogo/importacoes/:id/desfazer': { tipo: 'PRECO', acao: 'Importação de preços desfeita' },
  'POST /api/catalogo/modelos-cortina': { tipo: 'CATALOGO', acao: 'Modelo de cortina criado' },
  'PUT /api/catalogo/modelos-cortina/:id': { tipo: 'CATALOGO', acao: 'Modelo de cortina editado' },
  'DELETE /api/catalogo/modelos-cortina/:id': { tipo: 'CATALOGO', acao: 'Modelo de cortina excluído' },
  'POST /api/catalogo/modelos-cortina/:id/aprovar': { tipo: 'CATALOGO', acao: 'Modelo de cortina aprovado' },
  'POST /api/catalogo/modelos-persiana/:id/aprovar': { tipo: 'CATALOGO', acao: 'Modelo de persiana aprovado' },
  'POST /api/catalogo/modelos-persiana': { tipo: 'CATALOGO', acao: 'Modelo de persiana criado' },
  'PUT /api/catalogo/modelos-persiana/:id': { tipo: 'CATALOGO', acao: 'Modelo de persiana editado' },
  'DELETE /api/catalogo/modelos-persiana/:id': { tipo: 'CATALOGO', acao: 'Modelo de persiana excluído' },
  'POST /api/fornecedores': { tipo: 'CATALOGO', acao: 'Fornecedor criado' },
  'PATCH /api/fornecedores/:id': { tipo: 'CATALOGO', acao: 'Fornecedor editado' },
  // Financeiro
  'PUT /api/financeiro/parametros': { tipo: 'FINANCEIRO', acao: 'Parâmetros financeiros alterados (margem, PIX, parcelas)', corpo: ['valores'] },
  'PUT /api/financeiro/taxas': { tipo: 'FINANCEIRO', acao: 'Taxas do cartão alteradas' },
  'POST /api/financeiro/taxas': { tipo: 'FINANCEIRO', acao: 'Taxa do cartão criada' },
  'POST /api/financeiro/lancamentos': { tipo: 'FINANCEIRO', acao: 'Lançamento financeiro criado' },
  'PUT /api/financeiro/lancamentos/:id': { tipo: 'FINANCEIRO', acao: 'Lançamento financeiro editado' },
  'POST /api/financeiro/lancamentos/:id/liquidar': { tipo: 'FINANCEIRO', acao: 'Lançamento pago/recebido' },
  'POST /api/financeiro/lancamentos/:id/desfazer': { tipo: 'FINANCEIRO', acao: 'Pagamento/recebimento desfeito' },
  'POST /api/financeiro/lancamentos/:id/cancelar': { tipo: 'FINANCEIRO', acao: 'Lançamento cancelado' },
  'POST /api/pedidos/:id/receber': { tipo: 'FINANCEIRO', acao: 'Recebimento do pedido registrado', alvo: 'pedido' },
  'POST /api/financeiro/contas': { tipo: 'FINANCEIRO', acao: 'Conta criada' },
  'PUT /api/financeiro/contas/:id': { tipo: 'FINANCEIRO', acao: 'Conta editada' },
  'POST /api/financeiro/contas-fixas': { tipo: 'FINANCEIRO', acao: 'Conta fixa criada' },
  'PUT /api/financeiro/contas-fixas/:id': { tipo: 'FINANCEIRO', acao: 'Conta fixa editada/pausada' },
  'PUT /api/financeiro/contas-fixas/:id/mes/:mes': { tipo: 'FINANCEIRO', acao: 'Valor de um mês da conta fixa ajustado' },
  // Equipe (nunca grava senha)
  'POST /api/usuarios': { tipo: 'EQUIPE', acao: 'Usuário criado', alvo: 'usuario', corpo: ['nome', 'perfil', 'cargo'] },
  'PATCH /api/usuarios/:id': { tipo: 'EQUIPE', acao: 'Usuário editado (perfil/permissões)', alvo: 'usuario', corpo: ['perfil', 'podeVerCustos', 'descontoMaxPct', 'comissaoPadrao', 'ativo', 'nome', 'cargo'] },
  'POST /api/usuarios/:id/redefinir-senha': { tipo: 'EQUIPE', acao: 'Senha do usuário redefinida', alvo: 'usuario' },
  'DELETE /api/usuarios/:id': { tipo: 'EQUIPE', acao: 'Usuário excluído', alvo: 'usuario' },
  // Empresas e PDF
  'PUT /api/empresa': { tipo: 'EMPRESA', acao: 'Dados da empresa alterados' },
  'PUT /api/empresa/cor': { tipo: 'EMPRESA', acao: 'Cor da empresa alterada' },
  'PUT /api/empresa/pagamento': { tipo: 'EMPRESA', acao: 'Pagamento da empresa alterado (PIX/link)' },
  'PUT /api/empresa/obs-internas': { tipo: 'EMPRESA', acao: 'Observações internas da empresa alteradas' },
  'PUT /api/empresa/logo': { tipo: 'EMPRESA', acao: 'Logo da empresa alterado' },
  'DELETE /api/empresa/logo': { tipo: 'EMPRESA', acao: 'Logo da empresa removido' },
  'PUT /api/app-icone': { tipo: 'EMPRESA', acao: 'Ícone do app do celular alterado' },
  'DELETE /api/app-icone': { tipo: 'EMPRESA', acao: 'Ícone do app do celular restaurado ao padrão' },
  'PUT /api/empresa/muse': { tipo: 'EMPRESA', acao: 'Link da Muse alterado' },
  'PUT /api/empresa/muse-foto': { tipo: 'EMPRESA', acao: 'Foto do botão da Muse alterada' },
  'DELETE /api/empresa/muse-foto': { tipo: 'EMPRESA', acao: 'Foto do botão da Muse removida' },
  'POST /api/empresas': { tipo: 'EMPRESA', acao: 'Empresa criada' },
  // Atendimento WhatsApp com IA (0.0.136): controles do Presidente. O conteúdo das mensagens nunca vai ao log (igual ao chat); o histórico fica em wa_acoes_robo.
  'PUT /api/whatsapp/config': { tipo: 'SISTEMA', acao: 'WhatsApp IA: controles alterados', corpo: ['modo', 'horaInicio', 'horaFim', 'tetoMensalBrl', 'cambioUsdBrl', 'modeloIa', 'precoEntradaUsd', 'precoSaidaUsd', 'precoCacheUsd'] },
  'POST /api/whatsapp/pausar': { tipo: 'SISTEMA', acao: 'WhatsApp IA: pausa geral ligada' },
  'POST /api/whatsapp/retomar': { tipo: 'SISTEMA', acao: 'WhatsApp IA: pausa geral desligada' },
  'POST /api/whatsapp/conversas/:id/pausar': { tipo: 'SISTEMA', acao: 'WhatsApp IA: conversa pausada' },
  'POST /api/whatsapp/conversas/:id/retomar': { tipo: 'SISTEMA', acao: 'WhatsApp IA: conversa liberada para o robô' },
  'POST /api/whatsapp/conversas/:id/mensagens': { tipo: 'SISTEMA', acao: 'WhatsApp IA: mensagem enviada ao cliente' },
  // Estoque de insumos (0.0.135). O log permanente de cada movimento está em estoque_movimentos; aqui entra o registro geral.
  'PUT /api/estoque/itens/:produtoId': { tipo: 'CATALOGO', acao: 'Estoque: item configurado', corpo: ['embalagem', 'fatorEmbalagem', 'local', 'minimo', 'baixaEm', 'ativo'] },
  'POST /api/estoque/entradas': { tipo: 'FINANCEIRO', acao: 'Estoque: compra de pacote/rolo', corpo: ['produtoId', 'data', 'embalagens', 'quantidade', 'custoTotal', 'pago'] },
  'POST /api/estoque/ajustes': { tipo: 'CATALOGO', acao: 'Estoque: ajuste/inventário', corpo: ['produtoId', 'contagem', 'diferenca', 'motivo'] },
  'POST /api/estoque/movimentos/:id/estornar': { tipo: 'CATALOGO', acao: 'Estoque: movimento estornado', corpo: ['motivo'] },
  'PUT /api/config-pdf': { tipo: 'EMPRESA', acao: 'Layout do PDF alterado' },
  'POST /api/servicos-terceirizados': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado criado', corpo: ['dataServico', 'horaInicio', 'duracaoHoras', 'responsavelId', 'confirmarConflito'] },
  'PUT /api/servicos-terceirizados/:id': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado editado', corpo: ['dataServico', 'horaInicio', 'duracaoHoras', 'responsavelId', 'confirmarConflito'] },
  'DELETE /api/servicos-terceirizados/:id': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado excluído' },
  'POST /api/servicos-terceirizados/baixa': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado: baixa (recebido)', corpo: ['dataRecebimento'] },
  'POST /api/servicos-terceirizados/:id/estornar': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado: baixa estornada' },
  // API da Gabrielly (/api/v1, 0.0.124): toda escrita fica como "Nome (API)", com o estado antes/depois lido do banco.
  'POST /api/v1/terceirizados': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado criado (API)', snapshot: 'servico' },
  'PATCH /api/v1/terceirizados/:id': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado editado (API)', snapshot: 'servico' },
  'POST /api/v1/terceirizados/:id/cancelar': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado cancelado (API)', snapshot: 'servico' },
  'POST /api/v1/terceirizados/:id/concluir': { tipo: 'FINANCEIRO', acao: 'Serviço terceirizado concluído (API)', snapshot: 'servico' },
  'POST /api/v1/compromissos': { tipo: 'AGENDA', acao: (c) => ({ acao: `${c.tipo === 'LIGACAO' ? 'Ligação' : c.tipo === 'PESSOAL' ? 'Compromisso pessoal' : 'Reunião'} criado(a) (API)` }), snapshot: 'reuniao' },
  'PATCH /api/v1/compromissos/:id': { tipo: 'AGENDA', acao: 'Compromisso editado (API)', snapshot: 'reuniao' },
  'POST /api/v1/compromissos/:id/cancelar': { tipo: 'AGENDA', acao: 'Compromisso cancelado (API)', snapshot: 'reuniao' },
  'POST /api/v1/compromissos/:id/concluir': { tipo: 'AGENDA', acao: 'Compromisso concluído (API)', snapshot: 'reuniao' },
  // API da Gabrielly, Fase 2 (0.0.125): orçamento em rascunho (antes/depois com itens e totais) e resposta no chat (sem o conteúdo).
  'POST /api/v1/orcamentos': { tipo: 'ORCAMENTO', acao: 'Orçamento criado em rascunho (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:id/itens': { tipo: 'ORCAMENTO', acao: 'Item incluído no orçamento por modelo pronto (API)', snapshot: 'orcamento' },
  // Item 4 (0.0.132): orçamento inteiro em rascunho. O antes/depois traz itens (com ajustes de componente) e condições.
  'PATCH /api/v1/orcamentos/:id/itens/:itemId': { tipo: 'ORCAMENTO', acao: 'Item do orçamento editado (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:id/itens/:itemId/remover': { tipo: 'ORCAMENTO', acao: 'Item removido do rascunho (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:id/itens/servico': { tipo: 'ORCAMENTO', acao: 'Item de serviço incluído no orçamento (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:id/itens/:itemId/ajustes': { tipo: 'ORCAMENTO', acao: 'Componente do item ajustado (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:id/itens/:itemId/ajustes/desfazer': { tipo: 'ORCAMENTO', acao: 'Ajuste de componente desfeito (API)', snapshot: 'orcamento' },
  'PATCH /api/v1/orcamentos/:id/condicoes': { tipo: 'ORCAMENTO', acao: 'Condições da proposta alteradas (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:ref/duplicar': { tipo: 'ORCAMENTO', acao: 'Orçamento duplicado em novo rascunho (API)', snapshot: 'orcamento' },
  'POST /api/v1/orcamentos/:ref/nova-versao': { tipo: 'ORCAMENTO', acao: 'Nova versão do orçamento (API)', snapshot: 'orcamento' },
  // Item 2 (0.0.133): Social Mídia pela API, com antes/depois da postagem.
  'POST /api/v1/social/postagens': { tipo: 'SOCIAL', acao: 'Criativo de Social Mídia criado (API)', snapshot: 'postagem' },
  'PATCH /api/v1/social/postagens/:id': { tipo: 'SOCIAL', acao: 'Criativo de Social Mídia editado (API)', snapshot: 'postagem' },
  'POST /api/v1/social/postagens/:id/status': { tipo: 'SOCIAL', acao: (c) => ({ acao: `Status do criativo de Social Mídia alterado (API)${c.status ? `: ${String(c.status)}` : ''}` }), snapshot: 'postagem' },
  'POST /api/v1/social/postagens/:id/link': { tipo: 'SOCIAL', acao: 'Link do post publicado guardado (API)', snapshot: 'postagem' },
  // Item 7 (0.0.134): instalação do pedido pela API (antes/depois do pedido).
  'POST /api/v1/pedidos/:id/instalacao/agendar': { tipo: 'AGENDA', acao: 'Instalação agendada ou reagendada (API)', snapshot: 'pedido' },
  'POST /api/v1/pedidos/:id/instalacao/realizada': { tipo: 'AGENDA', acao: 'Instalação marcada como realizada, só a data (API)', snapshot: 'pedido' },
  'POST /api/v1/chat/mensagens': { tipo: 'CHAT', acao: 'Mensagem enviada no chat interno (API)' },
  'POST /api/v1/visitas': { tipo: 'AGENDA', acao: 'Visita (medição) agendada (API)', snapshot: 'medicao' },
  'PATCH /api/v1/visitas/:id': { tipo: 'AGENDA', acao: 'Visita (medição) remarcada (API)', snapshot: 'medicao' },
  'POST /api/v1/visitas/:id/cancelar': { tipo: 'AGENDA', acao: 'Visita (medição) cancelada (API)', snapshot: 'medicao' },
  'POST /api/v1/clientes': { tipo: 'CLIENTE', acao: 'Cliente criado (API)', snapshot: 'cliente' },
  'PATCH /api/v1/clientes/:id': { tipo: 'CLIENTE', acao: 'Cliente editado (API)', snapshot: 'cliente' },
  // Item (0.0.156): código, limites e folga do robô nos modelos prontos (nunca preço/produto). A tela
  // "Modelos do robô" liga/desliga liberado_robo (admin, sessão normal).
  'PATCH /api/v1/modelos-robo/:tipo/:id': { tipo: 'CATALOGO', acao: 'Dados do robô no modelo pronto editados (API)', snapshot: 'modelo' },
  'PATCH /api/modelos-robo/:tipo/:id/liberar': { tipo: 'CATALOGO', acao: (c) => ({ acao: `Modelo pronto ${c.liberar ? 'liberado para' : 'retirado do'} robô` }), snapshot: 'modelo' },
  // Tokens da API (só o Presidente): nunca grava o token.
  'POST /api/api-tokens': { tipo: 'EQUIPE', acao: 'Token da API gerado', corpo: ['usuarioId', 'nome'] },
  'POST /api/api-tokens/:id/revogar': { tipo: 'EQUIPE', acao: 'Token da API revogado' },
  'POST /api/auth/trocar-senha': { tipo: 'ACESSO', acao: 'Senha trocada pelo próprio usuário' },
  'POST /api/admin/backups': { tipo: 'SISTEMA', acao: 'Backup manual criado' },
};

/** Rotas cujo valor ANTES da mudança entra no log (preço e custo do produto). */
export const ANTES_PRODUTO = new Set(['PATCH /api/catalogo/produtos/:id']);
