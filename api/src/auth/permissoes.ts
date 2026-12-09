import type { Perfil } from '../db/schema.js';

/**
 * Permissões do sistema. Perfis (decisão do Gabriel, 08/12/2026), um por pessoa:
 *  - ADMIN (Presidente): acesso total.
 *  - GERENTE (Gerente Geral): só leitura em todas as áreas; qualquer gravação é recusada em auth/plugin.ts.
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
  'orcamentos.proprios', 'orcamentos.todos', 'orcamentos.enviar',
  'medicoes.proprias', 'medicoes.todas',
  'pedidos.proprios', 'pedidos.todos', 'pedidos.cancelar',
  'calculo.usar',
  'catalogo.ver', 'catalogo.editar', 'catalogo.excluir', 'precos.editar',
  'custos.ver',
  'margem.liberar_vermelho',
  'fornecedores.ver', 'fornecedores.editar',
  'compras.gerenciar', 'producao.gerenciar', 'instalacao.gerenciar',
  'financeiro.gerenciar', 'relatorios.ver',
  'usuarios.gerenciar', 'parametros.editar', 'backups.gerenciar',
  'logs.ver', 'logs.exportar',
  'chat.usar',
  'social.ver', 'social.editar', 'social.publicar',
] as const;
export type Permissao = (typeof PERMISSOES)[number];

export const PERFIS = ['ADMIN', 'GERENTE', 'VENDEDOR', 'FINANCEIRO', 'AUXILIAR', 'AGENDA', 'SOCIAL'] as const;

export const NOMES_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (Presidente)', GERENTE: 'Gerente Geral', VENDEDOR: 'Vendas',
  FINANCEIRO: 'Financeiro', AUXILIAR: 'Auxiliar Administrativo', AGENDA: 'Responsável pela Agenda', SOCIAL: 'Social Mídia',
};

const POR_PERFIL: Record<Exclude<Perfil, 'ADMIN'>, readonly Permissao[]> = {
  VENDEDOR: [
    'chat.usar', 'clientes.ver', 'clientes.editar', 'orcamentos.proprios', 'orcamentos.enviar', 'medicoes.proprias', 'pedidos.proprios',
    'calculo.usar', 'catalogo.ver',
  ],
  GERENTE: [
    'chat.usar', 'clientes.ver', 'clientes.todos', 'orcamentos.proprios', 'orcamentos.todos', 'medicoes.proprias', 'medicoes.todas',
    'pedidos.proprios', 'pedidos.todos', 'calculo.usar', 'catalogo.ver', 'catalogo.editar', 'fornecedores.ver',
    'compras.gerenciar', 'producao.gerenciar', 'instalacao.gerenciar', 'financeiro.gerenciar', 'relatorios.ver',
    'logs.ver', 'social.ver', 'custos.ver',
  ],
  FINANCEIRO: [
    'chat.usar', 'financeiro.gerenciar', 'relatorios.ver', 'pedidos.proprios', 'pedidos.todos', 'fornecedores.ver',
  ],
  AUXILIAR: [
    'chat.usar', 'clientes.ver', 'clientes.editar', 'clientes.todos', 'orcamentos.proprios', 'orcamentos.todos',
    'pedidos.proprios', 'pedidos.todos', 'medicoes.proprias', 'medicoes.todas', 'calculo.usar', 'catalogo.ver',
  ],
  AGENDA: [
    'chat.usar', 'medicoes.proprias', 'medicoes.todas', 'clientes.ver', 'clientes.todos', 'pedidos.proprios', 'pedidos.todos',
    'orcamentos.todos', 'instalacao.gerenciar',
  ],
  SOCIAL: ['chat.usar', 'social.ver', 'social.editar'],
};

export interface SujeitoPermissao {
  perfil: Perfil;
  podeVerCustos: boolean | null;
}

export function permissoesDe(u: SujeitoPermissao): Set<Permissao> {
  if (u.perfil === 'ADMIN') return new Set(PERMISSOES);
  const p = new Set<Permissao>(POR_PERFIL[u.perfil]);
  if (u.perfil === 'VENDEDOR' && u.podeVerCustos) p.add('custos.ver');
  return p;
}

export function pode(u: SujeitoPermissao, permissao: Permissao): boolean {
  return permissoesDe(u).has(permissao);
}
