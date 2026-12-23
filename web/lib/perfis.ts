/** Perfis de acesso (iguais aos da API). VENDEDOR aparece como "Vendas". */
export type Perfil = 'ADMIN' | 'GERENTE' | 'MASTER_VENDAS' | 'VENDEDOR' | 'FINANCEIRO' | 'AUXILIAR' | 'AGENDA' | 'SOCIAL' | 'ATENDENTE' | 'PRESENCIAL';

/** Contas em uso desde 09/12/2026: só Administrador (Presidente) e um Funcionário (interno MASTER_VENDAS). Gerente Geral aposentado. Os demais estão aposentados (só histórico). */
export const PERFIS_ATIVOS: Perfil[] = ['ADMIN', 'MASTER_VENDAS', 'ATENDENTE', 'PRESENCIAL'];
// 23/12/2026: cargo Presencial (vendedor que atende na casa do cliente, no tablet), conta exclusiva.
// 16/12/2026: cargo Atendente - Nível 1 (abaixo do Funcionário). Presidente > Funcionário > Atendente - Nível 1.

export const NOMES_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (Presidente)', GERENTE: 'Gerente Geral (aposentado)', MASTER_VENDAS: 'Funcionário', VENDEDOR: 'Vendas',
  FINANCEIRO: 'Financeiro', AUXILIAR: 'Auxiliar Administrativo', AGENDA: 'Responsável pela Agenda', SOCIAL: 'Social Mídia', ATENDENTE: 'Atendente - Nível 1', PRESENCIAL: 'Presencial',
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
  ATENDENTE: 'Atendente - Nível 1: atendimento básico. Vê a própria agenda, cadastra e consulta os próprios clientes, monta orçamento só em rascunho (um Funcionário ou o Presidente envia) e conversa direto no chat. Sem Financeiro, custos, cadastros, WhatsApp, conversas de setor e avisos do sistema.',
  PRESENCIAL: 'Presencial: vendedor da visita na casa do cliente, com o tablet. Vê todos os clientes, monta o orçamento, mostra o PDF e fecha a venda na hora (sem o sinal, que é do Financeiro). Vê só os orçamentos e pedidos dele, e só acompanha a instalação. Desconto à vista até 7% (PIX 5% + até 2%); acima, só com a senha do Presidente. Sem custos, margem, saldo, sinal, fornecedores, Financeiro, chat, Social, Equipe e Configurações.',
};
