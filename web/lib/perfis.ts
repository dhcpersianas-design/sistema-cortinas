/** Perfis de acesso (iguais aos da API). VENDEDOR aparece como "Vendas". */
export type Perfil = 'ADMIN' | 'GERENTE' | 'VENDEDOR' | 'FINANCEIRO' | 'AUXILIAR' | 'AGENDA';

export const NOMES_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (Presidente)', GERENTE: 'Gerente Geral', VENDEDOR: 'Vendas',
  FINANCEIRO: 'Financeiro', AUXILIAR: 'Auxiliar Administrativo', AGENDA: 'Responsável pela Agenda',
};

export const DESCRICAO_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Acesso total.',
  GERENTE: 'Gerente Geral: você visualiza todas as áreas, mas não altera nada.',
  VENDEDOR: 'Vendas: orçamentos, clientes, mensagens rápidas e as suas vendas (agenda, pedidos, instalações).',
  FINANCEIRO: 'Financeiro: contas a receber e a pagar, relatórios e DRE.',
  AUXILIAR: 'Auxiliar Administrativo: clientes, orçamentos (só rascunho), pedidos e agenda.',
  AGENDA: 'Responsável pela Agenda: visitas, instalações, clientes e pedidos.',
};
