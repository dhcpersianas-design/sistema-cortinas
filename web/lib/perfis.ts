/** Perfis de acesso (iguais aos da API). VENDEDOR aparece como "Vendas". */
export type Perfil = 'ADMIN' | 'GERENTE' | 'MASTER_VENDAS' | 'VENDEDOR' | 'FINANCEIRO' | 'AUXILIAR' | 'AGENDA' | 'SOCIAL';

/** Contas em uso desde 09/12/2026: só Administrador (Presidente) e um Funcionário (interno MASTER_VENDAS). Gerente Geral aposentado. Os demais estão aposentados (só histórico). */
export const PERFIS_ATIVOS: Perfil[] = ['ADMIN', 'MASTER_VENDAS'];

export const NOMES_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (Presidente)', GERENTE: 'Gerente Geral (aposentado)', MASTER_VENDAS: 'Funcionário', VENDEDOR: 'Vendas',
  FINANCEIRO: 'Financeiro', AUXILIAR: 'Auxiliar Administrativo', AGENDA: 'Responsável pela Agenda', SOCIAL: 'Social Mídia',
};

export const DESCRICAO_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Acesso total.',
  GERENTE: 'Gerente Geral: acesso a tudo no sistema. A única restrição é não enviar nada pelo WhatsApp.',
  MASTER_VENDAS: 'Funcionário: faz todo o dia a dia de vendas (clientes, orçamentos, pedidos, agenda, instalação, pós-venda, chat), mas não altera cadastros (produtos, preços, regras), não envia pelo WhatsApp e seus modelos novos só valem depois da aprovação do administrador.',
  VENDEDOR: 'Vendas: orçamentos, clientes, mensagens rápidas e as suas vendas (agenda, pedidos, instalações).',
  FINANCEIRO: 'Financeiro: contas a receber e a pagar, relatórios e DRE.',
  AUXILIAR: 'Auxiliar Administrativo: clientes, orçamentos (só rascunho), pedidos e agenda.',
  AGENDA: 'Responsável pela Agenda: visitas, instalações, clientes e pedidos.',
  SOCIAL: 'Social Mídia: postagens, arquivos, legendas, calendário e campanhas das redes sociais.',
};
