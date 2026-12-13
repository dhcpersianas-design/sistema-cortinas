import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { Permissao } from './permissoes.js';

/**
 * Interruptores do Gerente Geral (Gabriel, 09/12/2026): o Administrador decide, numa tela, o que o Gerente Geral pode fazer,
 * sem mudar o código. Cada interruptor liga um grupo de permissões. Valem para TODAS as empresas (é o cargo do sistema).
 * Padrão = última decisão do Gabriel: o Gerente faz QUALQUER coisa; só NÃO envia nada pelo WhatsApp.
 * Só ficam gravadas no banco as escolhas diferentes do padrão (permissoes_gerente); "Restaurar padrão" apaga tudo.
 * O servidor confere a permissão em cada rota (exigir) — esconder botão na tela é só complemento.
 */
export interface Interruptor {
  chave: string;
  grupo: string;
  nome: string;
  ajuda: string;
  perms: readonly Permissao[];
  padrao: boolean;
}

export const GRUPOS_INTERRUPTORES: { id: string; nome: string }[] = [
  { id: 'orcamentos', nome: 'Orçamentos' }, { id: 'pedidos', nome: 'Pedidos' }, { id: 'clientes', nome: 'Clientes' },
  { id: 'operacao', nome: 'Agenda, compras, produção e instalação' }, { id: 'financeiro', nome: 'Financeiro e serviços terceirizados' },
  { id: 'precos', nome: 'Preços, custos e margem' }, { id: 'social', nome: 'Social Mídia' }, { id: 'chat', nome: 'Chat' },
  { id: 'logs', nome: 'Logs' }, { id: 'sistema', nome: 'Configurações do sistema' },
];

export const INTERRUPTORES: readonly Interruptor[] = [
  { chave: 'orc_editar', grupo: 'orcamentos', nome: 'Criar e editar orçamentos', padrao: true,
    ajuda: 'Montar orçamento, trocar componentes sem senha, mudar situação (aguardando medição, negociação, perdido) e aprovar.',
    perms: ['orcamentos.proprios', 'orcamentos.todos', 'orcamentos.enviar', 'calculo.usar', 'catalogo.ver'] },
  { chave: 'orc_pdf', grupo: 'orcamentos', nome: 'Gerar e ver o PDF da proposta', padrao: true,
    ajuda: 'Abrir o PDF do orçamento na tela (sem mandar ao cliente).', perms: ['proposta.pdf'] },
  { chave: 'orc_whatsapp', grupo: 'orcamentos', nome: 'Enviar por WhatsApp e link ao cliente', padrao: false,
    ajuda: 'Mensagem, PDF e link da proposta pelo WhatsApp (orçamento, fornecedor e instalador). Desligado: o Gerente não manda nada pelo WhatsApp.', perms: ['whatsapp.enviar'] },
  { chave: 'orc_excluir', grupo: 'orcamentos', nome: 'Excluir orçamento', padrao: true,
    ajuda: 'Excluir orçamento perdido e (com a senha de exclusão) orçamento que virou pedido.', perms: ['orcamentos.excluir'] },
  { chave: 'ped_editar', grupo: 'pedidos', nome: 'Ver e editar pedidos', padrao: true,
    ajuda: 'Pedidos de todos: sinal, aditivo, andamento, pós-venda.', perms: ['pedidos.proprios', 'pedidos.todos'] },
  { chave: 'ped_cancelar', grupo: 'pedidos', nome: 'Cancelar pedido', padrao: true, ajuda: 'Cancelar um pedido.', perms: ['pedidos.cancelar'] },
  { chave: 'cli_editar', grupo: 'clientes', nome: 'Ver e editar clientes de todos', padrao: true,
    ajuda: 'Cadastro e histórico de todos os clientes.', perms: ['clientes.ver', 'clientes.editar', 'clientes.todos'] },
  { chave: 'cli_transferir', grupo: 'clientes', nome: 'Transferir cliente entre vendedores', padrao: true,
    ajuda: 'Passar um cliente de um vendedor para outro.', perms: ['clientes.transferir'] },
  { chave: 'agenda', grupo: 'operacao', nome: 'Agenda e medição', padrao: true,
    ajuda: 'Marcar, mover e concluir visitas de medição e instalações.', perms: ['medicoes.proprias', 'medicoes.todas'] },
  { chave: 'operacao', grupo: 'operacao', nome: 'Compras, produção, instalação e fornecedores', padrao: true,
    ajuda: 'Ordens de compra, ficha de corte, OS de instalação e cadastro de fornecedores.',
    perms: ['compras.gerenciar', 'producao.gerenciar', 'instalacao.gerenciar', 'fornecedores.ver', 'fornecedores.editar'] },
  { chave: 'financeiro', grupo: 'financeiro', nome: 'Financeiro e relatórios', padrao: true,
    ajuda: 'Contas a pagar e a receber, DRE e relatórios.', perms: ['financeiro.gerenciar', 'relatorios.ver', 'financeiro.configurar'] },
  { chave: 'terceirizados', grupo: 'financeiro', nome: 'Serviços terceirizados', padrao: true,
    ajuda: 'Instalações feitas para outra empresa e a tabela de valores.', perms: ['terceirizados.gerenciar'] },
  { chave: 'cat_consultar', grupo: 'precos', nome: 'Consultar catálogo e tabelas de preço', padrao: true,
    ajuda: 'Abrir catálogo, modelos e tabelas só para olhar (não altera nada).', perms: ['catalogo.editar', 'modelos.criar'] },
  { chave: 'precos_alterar', grupo: 'precos', nome: 'Alterar produtos, preços, markup e taxas', padrao: true,
    ajuda: 'Editar catálogo, importar tabela, mudar preço/markup, taxas do cartão e tabela de instalação.',
    perms: ['precos.editar', 'catalogo.excluir'] },
  { chave: 'custos_ver', grupo: 'precos', nome: 'Ver custos e margem', padrao: true, ajuda: 'Custo de fábrica e margem de lucro.', perms: ['custos.ver'] },
  { chave: 'margem_liberar', grupo: 'precos', nome: 'Liberar margem vermelha e PIX acima de 7%', padrao: true,
    ajuda: 'Liberar desconto/margem fora do padrão sem pedir a senha do Presidente.', perms: ['margem.liberar_vermelho'] },
  { chave: 'social_editar', grupo: 'social', nome: 'Social Mídia: criar e organizar', padrao: true,
    ajuda: 'Calendário, banco de arquivos, pacotes e campanhas.', perms: ['social.ver', 'social.editar'] },
  { chave: 'social_publicar', grupo: 'social', nome: 'Social Mídia: marcar como Publicado', padrao: true, ajuda: 'Dar a postagem como publicada.', perms: ['social.publicar'] },
  { chave: 'chat_usar', grupo: 'chat', nome: 'Usar o chat interno', padrao: true, ajuda: 'Conversar nos canais e mensagens diretas.', perms: ['chat.usar'] },
  { chave: 'chat_avisos', grupo: 'chat', nome: 'Postar no canal Avisos da Administração', padrao: true, ajuda: 'Escrever no canal de avisos.', perms: ['chat.avisos'] },
  { chave: 'logs_ver', grupo: 'logs', nome: 'Ver logs e auditoria', padrao: true, ajuda: 'Consultar quem fez o quê.', perms: ['logs.ver'] },
  { chave: 'logs_exportar', grupo: 'logs', nome: 'Exportar logs (CSV)', padrao: true, ajuda: 'Baixar o log em planilha.', perms: ['logs.exportar'] },
  { chave: 'equipe', grupo: 'sistema', nome: 'Equipe/usuários e Empresas', padrao: true,
    ajuda: 'Criar, editar e excluir usuários (nunca o Administrador) e cadastrar empresas.', perms: ['usuarios.gerenciar'] },
  { chave: 'backups', grupo: 'sistema', nome: 'Backups', padrao: true, ajuda: 'Baixar e conferir as cópias de segurança.', perms: ['backups.gerenciar'] },
  { chave: 'config_pdf', grupo: 'sistema', nome: 'Configurar PDF e parâmetros', padrao: true,
    ajuda: 'Layout e cores do PDF e parâmetros do sistema.', perms: ['parametros.editar'] },
];

const POR_CHAVE = new Map(INTERRUPTORES.map((i) => [i.chave, i]));
export const chaveValida = (c: string) => POR_CHAVE.has(c);
export const padraoDe = (c: string) => POR_CHAVE.get(c)?.padrao ?? false;

/** Estado atual (chave → ligado), em memória. Recarregado do banco a cada poucos segundos e logo após salvar. */
let estado = new Map<string, boolean>(INTERRUPTORES.map((i) => [i.chave, i.padrao]));
let carregadoEm = 0;
const VALIDADE_MS = 2000;

export function estadoAtual(): Map<string, boolean> { return new Map(estado); }

export function permissoesDoGerente(): Set<Permissao> {
  const p = new Set<Permissao>();
  for (const i of INTERRUPTORES) if (estado.get(i.chave)) for (const x of i.perms) p.add(x);
  return p;
}

/** Lê do banco (só as escolhas diferentes do padrão). Falha de leitura mantém o estado anterior. */
export async function carregarInterruptores(db: Banco): Promise<void> {
  const { rows } = await db.execute<{ chave: string; ligado: boolean }>(sql`SELECT chave, ligado FROM permissoes_gerente`);
  const novo = new Map<string, boolean>(INTERRUPTORES.map((i) => [i.chave, i.padrao]));
  for (const r of rows) if (POR_CHAVE.has(r.chave)) novo.set(r.chave, r.ligado);
  estado = novo;
  carregadoEm = Date.now();
}

/** Chamado a cada requisição: recarrega se o estado está velho (muda na próxima ação de quem está logado). */
export async function atualizarSeVelho(db: Banco): Promise<void> {
  if (Date.now() - carregadoEm < VALIDADE_MS) return;
  carregadoEm = Date.now(); // evita várias leituras ao mesmo tempo
  try { await carregarInterruptores(db); } catch { carregadoEm = 0; }
}
