/**
 * Menu lateral por categorias (Ver. 0.0.67, Gabriel 10/12/2026).
 * Cada item aponta para uma tela que já existe; a permissão é a MESMA do card antigo da tela inicial
 * (app/(app)/page.tsx), então o menu mostra só o que a conta pode ver. Categoria sem item permitido some.
 * Só navegação: não muda regra de negócio nem a API.
 */
export type IconeMenu =
  | 'inicio' | 'vendas' | 'cadastro' | 'agenda' | 'compras' | 'financeiro' | 'chat' | 'social' | 'admin' | 'ajuda';

/** `grupo` (0.0.160): subtítulo que separa os itens da categoria; aparece quando muda de um item para o próximo. */
export type ItemCategoria = { titulo: string; href: string; permissao: string; sempre?: boolean; novaAba?: boolean; grupo?: string };
export type CategoriaMenu = { id: string; titulo: string; icone: IconeMenu; href?: string; permissao?: string; itens: ItemCategoria[] };

export const CATEGORIAS: CategoriaMenu[] = [
  { id: 'inicio', titulo: 'Início', icone: 'inicio', href: '/', itens: [] },
  {
    id: 'vendas', titulo: 'Vendas', icone: 'vendas', itens: [
      { titulo: 'Novo orçamento', href: '/orcamentos?novo=1', permissao: 'orcamentos.proprios', grupo: 'Orçar' },
      { titulo: 'Orçamentos', href: '/orcamentos', permissao: 'orcamentos.proprios' },
      { titulo: 'Mensagens rápidas', href: '/mensagens-rapidas', permissao: 'orcamentos.proprios' },
      { titulo: 'Pedidos', href: '/pedidos', permissao: 'pedidos.proprios', grupo: 'Depois do fechamento' },
    ],
  },
  {
    id: 'cadastro', titulo: 'Cadastro', icone: 'cadastro', itens: [
      { titulo: 'Clientes', href: '/clientes', permissao: 'clientes.ver', grupo: 'Pessoas e empresas' },
      { titulo: 'Novo cliente', href: '/clientes?c=novo', permissao: 'clientes.ver' },
      { titulo: 'Fornecedores', href: '/fornecedores', permissao: 'fornecedores.ver' },
      { titulo: 'Catálogo', href: '/catalogo', permissao: 'catalogo.ver', grupo: 'Produtos e serviços' },
      // Serviço é um produto da categoria "Serviços": mesmo cadastro (escolha a categoria Serviços).
      { titulo: 'Novo produto ou serviço', href: '/catalogo/novo', permissao: 'catalogo.editar' },
      { titulo: 'Importar preços', href: '/catalogo/importar', permissao: 'catalogo.editar' },
      { titulo: 'Categorias e markup', href: '/catalogo/categorias', permissao: 'catalogo.editar' },
      { titulo: 'Modelos de cortina', href: '/catalogo/modelos', permissao: 'modelos.criar', grupo: 'Modelos e regras' },
      { titulo: 'Modelos de persiana', href: '/catalogo/modelos-persiana', permissao: 'modelos.criar' },
      { titulo: 'Modelos do robô', href: '/catalogo/modelos-robo', permissao: 'catalogo.editar' },
      { titulo: 'Regras de instalação', href: '/catalogo/instalacao', permissao: 'precos.editar' },
    ],
  },
  {
    id: 'agenda', titulo: 'Agenda e obra', icone: 'agenda', itens: [
      { titulo: 'Agenda', href: '/agenda', permissao: 'medicoes.proprias' },
      // DESATIVADO (0.0.79): Instalações agora fazem parte da Agenda única.
      // { titulo: 'Instalações', href: '/instalacoes', permissao: 'pedidos.proprios' },
      { titulo: 'Pós-venda', href: '/pos-venda', permissao: 'pedidos.proprios' },
    ],
  },
  {
    id: 'compras', titulo: 'Compras', icone: 'compras', itens: [
      { titulo: 'Compras e produção', href: '/compras', permissao: 'compras.gerenciar' },
      { titulo: 'Estoque de insumos', href: '/estoque', permissao: 'compras.gerenciar' },
    ],
  },
  {
    id: 'financeiro', titulo: 'Financeiro', icone: 'financeiro', itens: [
      { titulo: 'Financeiro', href: '/financeiro', permissao: 'financeiro.gerenciar' },
      { titulo: 'Notas fiscais', href: '/financeiro/notas-fiscais', permissao: 'financeiro.gerenciar' },
      { titulo: 'Serviços terceirizados', href: '/servicos-terceirizados', permissao: 'terceirizados.gerenciar' },
      { titulo: 'Relatórios', href: '/relatorios', permissao: 'relatorios.ver' },
    ],
  },
  { id: 'chat', titulo: 'Chat', icone: 'chat', href: '/chat', permissao: 'chat.usar', itens: [] },
  {
    id: 'social', titulo: 'Social mídia', icone: 'social', itens: [
      { titulo: 'Calendário de postagens', href: '/social', permissao: 'social.ver' },
      { titulo: 'Banco de conteúdo', href: '/social/conteudo', permissao: 'social.ver' },
      { titulo: 'Pacotes para publicar', href: '/social/pacotes', permissao: 'social.ver' },
      { titulo: 'Campanhas e metas', href: '/social/campanhas', permissao: 'social.ver' },
    ],
  },
  {
    id: 'admin', titulo: 'Administração', icone: 'admin', itens: [
      { titulo: 'Equipe', href: '/equipe', permissao: 'usuarios.gerenciar', grupo: 'Equipe e segurança' },
      { titulo: 'Logs e auditoria', href: '/logs', permissao: 'logs.ver' },
      { titulo: 'Backups', href: '/backups', permissao: 'backups.gerenciar' },
      { titulo: 'Empresas', href: '/empresas', permissao: 'usuarios.gerenciar', grupo: 'Empresa' },
      { titulo: 'Configurar PDF', href: '/configurar-pdf', permissao: 'parametros.editar' },
      { titulo: 'Atendimento IA (WhatsApp)', href: '/whatsapp', permissao: 'gerente.permissoes', grupo: 'Integrações' },
      { titulo: 'Token da API', href: '/equipe/api', permissao: 'gerente.permissoes' },
    ],
  },
  {
    // Ajuda (0.0.85+): visível a qualquer conta logada. O PDF vem da API autenticada e abre em nova aba.
    id: 'ajuda', titulo: 'Ajuda', icone: 'ajuda', itens: [
      { titulo: 'Manual do sistema (PDF)', href: '/api/manual-sistema', permissao: '', sempre: true, novaAba: true },
      { titulo: 'Atalhos de teclado', href: '/atalhos', permissao: '', sempre: true },
      { titulo: 'Atualizações do sistema (complemento)', href: '/api/manual-sistema/complemento', permissao: '', sempre: true, novaAba: true },
    ],
  },
];

/** Só o que a conta pode ver; categoria sem item permitido some. */
export function categoriasDaConta(permissoes: string[]): CategoriaMenu[] {
  const tem = (p: string) => permissoes.includes(p);
  return CATEGORIAS.flatMap((c) => {
    if (c.href && !c.itens.length) return !c.permissao || tem(c.permissao) ? [c] : [];
    const itens = c.itens.filter((i) => i.sempre || tem(i.permissao));
    return itens.length ? [{ ...c, itens }] : [];
  });
}
