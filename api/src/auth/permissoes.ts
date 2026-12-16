import type { Perfil } from '../db/schema.js';
import { permissoesDoGerente } from './interruptores.js';
import { permissoesDoCargo } from './permissoes-cargo.js';

/**
 * Permissões do sistema. Perfis (decisão do Gabriel, 08/12/2026), um por pessoa:
 *  - ADMIN (Presidente): acesso total.
 *  - GERENTE (Gerente Geral): pode tudo, menos enviar pelo WhatsApp (permissão 'whatsapp.enviar'). Salvaguarda: conta do Presidente intocável por ele.
 *  Cargos aposentados em 09/12/2026 (ver PERFIS_ATIVOS): só ADMIN e GERENTE existem; o texto dos demais é histórico.
 *  - VENDEDOR (mostrado como "Vendas"): orçamentos, clientes, mensagens rápidas e o acompanhamento das próprias vendas
 *    (agenda/medição, pedidos, instalações, pós-venda: só os dele). Sem Catálogo no menu (o orçamento escolhe produtos normalmente).
 *  - FINANCEIRO: contas a pagar/receber, relatórios e DRE; sem produtos, preços ou usuários.
 *  - AUXILIAR: clientes, orçamentos (só rascunho, sem enviar), pedidos e agenda; sem financeiro.
 *  - AGENDA: agenda, clientes e pedidos; cria, move e conclui visitas/instalações; sem financeiro nem valores de orçamento.
 *  - SOCIAL (Social Mídia): responsável pela página (Instagram/Facebook/status do WhatsApp). Cria e organiza postagens, arquivos,
 *    legendas, datas e campanhas e envia o pacote pronto ao Presidente; só o Administrador marca "Publicado". Sem clientes,
 *    orçamentos, preços, custos nem financeiro.
 * Custo de fábrica só com a flag `pode_ver_custos` (Vendas). Matriz em docs/decisoes.md.
 */
export const PERMISSOES = [
  'clientes.ver', 'clientes.editar', 'clientes.todos', 'clientes.transferir',
  'orcamentos.proprios', 'orcamentos.todos', 'orcamentos.enviar', 'whatsapp.enviar',
  'medicoes.proprias', 'medicoes.todas',
  'pedidos.proprios', 'pedidos.todos', 'pedidos.cancelar',
  'calculo.usar',
  'catalogo.ver', 'catalogo.editar', 'catalogo.excluir', 'precos.editar',
  'custos.ver',
  'margem.liberar_vermelho',
  'fornecedores.ver', 'fornecedores.editar',
  'compras.gerenciar', 'producao.gerenciar', 'instalacao.gerenciar',
  'financeiro.gerenciar', 'relatorios.ver',
  /** 0.0.95: aba Configurar do Financeiro (taxas, contas/saldos, despesas fixas, parâmetros). Só o Presidente. */
  'financeiro.configurar',
  'usuarios.gerenciar', 'parametros.editar', 'backups.gerenciar',
  'logs.ver', 'logs.exportar',
  'chat.usar', 'chat.avisos',
  'proposta.pdf', 'orcamentos.excluir', 'terceirizados.gerenciar',
  /** Só o Administrador: abrir a tela "Permissões do Gerente Geral". Nenhum interruptor concede esta. */
  'gerente.permissoes',
  'social.ver', 'social.editar', 'social.publicar',
  /** Criar modelo pronto de cortina/persiana. Sem `catalogo.editar` (Funcionário), o modelo nasce PENDENTE até o administrador aprovar. */
  'modelos.criar',
] as const;
export type Permissao = (typeof PERMISSOES)[number];

export const PERFIS = ['ADMIN', 'GERENTE', 'MASTER_VENDAS', 'VENDEDOR', 'FINANCEIRO', 'AUXILIAR', 'AGENDA', 'SOCIAL', 'ATENDENTE'] as const;
/**
 * Cargos em uso (Gabriel, 09/12/2026): "não teremos mais outros cargos". Só Administrador (Presidente) e Gerente Geral.
 * DECISÃO FINAL (Gabriel, 09/12/2026): só DOIS tipos de conta: Presidente (ADMIN, acesso total) e UM funcionário (MASTER_VENDAS, mostrado como
 * "Funcionário"). O Gerente Geral foi APOSENTADO (código mantido, não escolhível; migração 0064 passou quem era Gerente para Funcionário).
 * Os demais (VENDEDOR, FINANCEIRO, AUXILIAR, AGENDA, SOCIAL) ficam APOSENTADOS: continuam no banco e abaixo (para o histórico
 * e para não apagar nada), mas não podem ser escolhidos na Equipe e os usuários que tinham esses cargos foram inativados (migração 0060).
 */
export const PERFIS_ATIVOS = ['ADMIN', 'MASTER_VENDAS', 'ATENDENTE'] as const;
// 16/12/2026 (Gabriel): novo cargo "Atendente - Nível 1", ABAIXO do Funcionário (Presidente > Funcionário > Atendente - Nível 1).
// As permissões dele vêm de auth/permissoes-cargo.ts (base fixa + interruptores que o Presidente liga por empresa).

export const NOMES_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (Presidente)', GERENTE: 'Gerente Geral (aposentado)', MASTER_VENDAS: 'Funcionário', VENDEDOR: 'Vendas',
  FINANCEIRO: 'Financeiro', AUXILIAR: 'Auxiliar Administrativo', AGENDA: 'Responsável pela Agenda', SOCIAL: 'Social Mídia', ATENDENTE: 'Atendente - Nível 1',
};

const POR_PERFIL: Record<Exclude<Perfil, 'ADMIN'>, readonly Permissao[]> = {
  /** Atendente - Nível 1: permissões calculadas por empresa em permissoes-cargo.ts (aqui só o padrão sem empresa). */
  ATENDENTE: [],
  // Master Vendas (Gabriel, 09/12/2026): faz TUDO que um funcionário de vendas precisa, mas NÃO altera nenhum cadastro (nome, preço, regra,
  // custo, markup de produto, serviço, fornecedor, empresa, equipe, parâmetros) e NÃO envia nada pelo WhatsApp (sem 'whatsapp.enviar').
  // Cria modelo de cortina/persiana, que só vale depois da aprovação do administrador ('modelos.criar' sem 'catalogo.editar').
  // Salva/baixa o PDF ('proposta.pdf') para o administrador entregar. Sem custo/margem, sem liberar margem vermelha, sem financeiro/logs.
  MASTER_VENDAS: [
    'chat.usar', 'clientes.ver', 'clientes.editar', 'clientes.todos', 'orcamentos.proprios', 'orcamentos.todos', 'orcamentos.enviar',
    'medicoes.proprias', 'medicoes.todas', 'pedidos.proprios', 'pedidos.todos', 'pedidos.cancelar', 'calculo.usar', 'catalogo.ver',
    'fornecedores.ver', 'compras.gerenciar', 'producao.gerenciar', 'instalacao.gerenciar', 'proposta.pdf', 'orcamentos.excluir', 'modelos.criar',
    // 0.0.90 (Gabriel, 13/12/2026): acesso TOTAL ao menu Social Mídia (inclui marcar Publicado e limpar antigos).
    'social.ver', 'social.editar', 'social.publicar',
    // 0.0.95 (Gabriel, 13/12/2026): a Funcionária é assessora do Presidente: Financeiro, Serviços terceirizados e Relatórios com acesso total,
    // MENOS a aba Configurar (`financeiro.configurar`, só ADMIN). Catálogo só leitura (catalogo.ver) com consulta no log.
    'financeiro.gerenciar', 'relatorios.ver', 'terceirizados.gerenciar',
  ],
  VENDEDOR: [
    'chat.usar', 'clientes.ver', 'clientes.editar', 'orcamentos.proprios', 'orcamentos.enviar', 'whatsapp.enviar', 'medicoes.proprias', 'pedidos.proprios',
    'calculo.usar', 'catalogo.ver', 'proposta.pdf', 'orcamentos.excluir',
  ],
  // Gerente Geral: NÃO é fixo. As permissões vêm dos interruptores da tela "Permissões do Gerente Geral" (auth/interruptores.ts),
  // que o Administrador liga e desliga. Padrão (decisão do Gabriel, 09/12/2026): tudo ligado, menos enviar pelo WhatsApp.
  // Salvaguarda fixa: a conta do Presidente (ADMIN) só o próprio Presidente altera/exclui/desativa (rotas/usuarios.ts).
  GERENTE: [],
  FINANCEIRO: [
    'chat.usar', 'financeiro.gerenciar', 'relatorios.ver', 'pedidos.proprios', 'pedidos.todos', 'fornecedores.ver', 'terceirizados.gerenciar',
  ],
  AUXILIAR: [
    'chat.usar', 'clientes.ver', 'clientes.editar', 'clientes.todos', 'orcamentos.proprios', 'orcamentos.todos', 'whatsapp.enviar',
    'pedidos.proprios', 'pedidos.todos', 'medicoes.proprias', 'medicoes.todas', 'calculo.usar', 'catalogo.ver',
    'proposta.pdf', 'orcamentos.excluir',
  ],
  AGENDA: [
    'chat.usar', 'medicoes.proprias', 'medicoes.todas', 'clientes.ver', 'clientes.todos', 'pedidos.proprios', 'pedidos.todos',
    'orcamentos.todos', 'instalacao.gerenciar',
  ],
  SOCIAL: ['chat.usar', 'social.ver', 'social.editar'],
};

export interface SujeitoPermissao {
  perfil: Perfil;
  /** Empresa em uso: o Atendente tem permissões ajustáveis por empresa. */
  lojaId?: string;
  podeVerCustos: boolean | null;
  /** 0.0.98: Modo Auditoria ativo (só vale para o Funcionário, 5 min depois de digitar o código do Presidente). */
  modoAuditoria?: boolean;
}

/**
 * Modo Auditoria (Gabriel, 13/12/2026): o Funcionário fica com as permissões do Presidente, MENOS estas (decisão do Gabriel + plano):
 *  - catalogo.excluir (excluir produto/serviço) e precos.editar (preço de venda/custo/markup); o nome do produto é travado na rota do catálogo;
 *  - Configurar, Equipe/usuários, Empresas (ehAdminOuGerente), Backups, WhatsApp, permissões e exportar logs ficam bloqueados.
 */
export const BLOQUEADAS_NA_AUDITORIA: readonly Permissao[] = [
  // 0.0.118 (Gabriel, 16/12/2026): em auditoria o Funcionário NÃO tem restrições, exceto excluir produtos e cadastros
  // (as exclusões de cadastro são barradas em auditoria/plugin.ts). Antes eram bloqueados preço, Equipe, Configurar, Backups, WhatsApp etc.
  'catalogo.excluir',
];

export function permissoesDe(u: SujeitoPermissao): Set<Permissao> {
  if (u.perfil === 'ADMIN') return new Set(PERMISSOES);
  if (u.perfil === 'GERENTE') return permissoesDoGerente();
  if (u.perfil === 'ATENDENTE') return permissoesDoCargo(u.lojaId, 'ATENDENTE');
  if (u.perfil === 'MASTER_VENDAS' && u.modoAuditoria) return new Set(PERMISSOES.filter((p) => !BLOQUEADAS_NA_AUDITORIA.includes(p)));
  const p = new Set<Permissao>(POR_PERFIL[u.perfil]);
  // 0.0.92 (Gabriel, 13/12/2026): a chave "Pode ver custos de fábrica" (somente leitura) vale também para o Funcionário.
  if ((u.perfil === 'VENDEDOR' || u.perfil === 'MASTER_VENDAS') && u.podeVerCustos) p.add('custos.ver');
  return p;
}

/** Administrador ou Gerente Geral: as regras que eram "só ADMIN" valem para os dois (09/12/2026). */
export const ehAdminOuGerente = (u: { perfil: Perfil }) => u.perfil === 'ADMIN' || u.perfil === 'GERENTE';

export function pode(u: SujeitoPermissao, permissao: Permissao): boolean {
  return permissoesDe(u).has(permissao);
}
