/** Perfis de acesso (iguais aos da API). VENDEDOR aparece como "Vendas". */
export type Perfil = 'ADMIN' | 'GERENTE' | 'VENDEDOR' | 'FINANCEIRO' | 'AUXILIAR' | 'AGENDA' | 'SOCIAL';

/** Cargos em uso desde 09/12/2026: só Administrador (Presidente) e Gerente Geral. Os demais estão aposentados (só histórico). */
export const PERFIS_ATIVOS: Perfil[] = ['ADMIN', 'GERENTE'];

export const NOMES_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (Presidente)', GERENTE: 'Gerente Geral', VENDEDOR: 'Vendas',
  FINANCEIRO: 'Financeiro', AUXILIAR: 'Auxiliar Administrativo', AGENDA: 'Responsável pela Agenda', SOCIAL: 'Social Mídia',
};

export const DESCRICAO_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Acesso total.',
  GERENTE: 'Gerente Geral: orçamentos, pedidos, clientes, agenda, financeiro, Social Mídia e chat. Só consulta preços e não envia a proposta ao cliente.',
  VENDEDOR: 'Vendas: orçamentos, clientes, mensagens rápidas e as suas vendas (agenda, pedidos, instalações).',
  FINANCEIRO: 'Financeiro: contas a receber e a pagar, relatórios e DRE.',
  AUXILIAR: 'Auxiliar Administrativo: clientes, orçamentos (só rascunho), pedidos e agenda.',
  AGENDA: 'Responsável pela Agenda: visitas, instalações, clientes e pedidos.',
  SOCIAL: 'Social Mídia: postagens, arquivos, legendas, calendário e campanhas das redes sociais.',
};
