import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { apiServidor, empresaAtual, exigirUsuario } from '@/lib/sessao';
import { DESCRICAO_PERFIL } from '@/lib/perfis';
import { VERSAO_SISTEMA } from '@/lib/versao';
import { MenuInicial, type ModuloMenu, type PreferenciasMenu } from './menu-inicial';

type Modulo = ModuloMenu & { permissao: string };

// Os cards são o menu do sistema (a barra do topo só tem Voltar e Início).
// Ordem padrão = ordem das fases da especificação; cada usuário pode favoritar e reorganizar (menu-inicial.tsx).
// O id não muda nunca: é ele que fica salvo nos favoritos de cada usuário.
const MODULOS: Modulo[] = [
  { id: 'orcamentos', titulo: 'Orçamentos', descricao: 'Configurador por ambiente, proposta em PDF e WhatsApp (funciona offline)', permissao: 'orcamentos.proprios', href: '/orcamentos', icone: 'orcamentos' },
  { id: 'chat', titulo: 'Chat interno', descricao: 'Conversa da equipe por canais e mensagens diretas, com fotos de medição e instalação (precisa de internet)', permissao: 'chat.usar', href: '/chat', icone: 'chat' },
  { id: 'social-calendario', titulo: 'Calendário de postagens', descricao: 'Postagens do Instagram, Facebook e status do WhatsApp: data, horário, legenda e status (precisa de internet)', permissao: 'social.ver', href: '/social', icone: 'social-calendario' },
  { id: 'social-pacotes', titulo: 'Pacotes para o Presidente', descricao: 'Postagens prontas: arquivos para baixar, legenda para copiar, data e horário de postar', permissao: 'social.ver', href: '/social/pacotes', icone: 'social-pacotes' },
  { id: 'social-conteudo', titulo: 'Banco de conteúdo', descricao: 'Fotos, vídeos e carrosséis (.zip) por produto e ambiente', permissao: 'social.ver', href: '/social/conteudo', icone: 'social-conteudo' },
  { id: 'social-campanhas', titulo: 'Campanhas e metas', descricao: 'Metas das campanhas e resultados anotados à mão', permissao: 'social.ver', href: '/social/campanhas', icone: 'social-campanhas' },
  { id: 'mensagens-rapidas', titulo: 'Mensagens rápidas', descricao: 'Mensagens prontas e numeradas para o cliente do WhatsApp: copiar ou enviar com 1 toque (funciona offline)', permissao: 'orcamentos.proprios', href: '/mensagens-rapidas', icone: 'mensagens-rapidas' },
  { id: 'agenda', titulo: 'Agenda e medição', descricao: 'Visitas de medição e instalações da semana; medir na obra com fotos do vão (funciona offline)', permissao: 'medicoes.proprias', href: '/agenda', icone: 'agenda' },
  { id: 'clientes', titulo: 'Clientes', descricao: 'Cadastro, histórico e pesquisa por nome, telefone ou produto (funciona offline)', permissao: 'clientes.ver', href: '/clientes', icone: 'clientes' },
  { id: 'pedidos', titulo: 'Pedidos', descricao: 'Orçamento aprovado vira pedido: medição, aditivo, sinal e andamento', permissao: 'pedidos.proprios', href: '/pedidos', icone: 'pedidos' },
  { id: 'compras', titulo: 'Compras e produção', descricao: 'Ordens por fornecedor, ficha de corte e pedido de fábrica', permissao: 'compras.gerenciar', href: '/compras', icone: 'compras' },
  { id: 'instalacoes', titulo: 'Instalações', descricao: 'Agenda, OS e aceite do cliente na obra (funciona offline)', permissao: 'pedidos.proprios', href: '/instalacoes', icone: 'instalacoes' },
  { id: 'pos-venda', titulo: 'Pós-venda', descricao: 'Ligar para o cliente depois da instalação e anotar a avaliação', permissao: 'pedidos.proprios', href: '/pos-venda', icone: 'pos-venda' },
  { id: 'catalogo', titulo: 'Catálogo', descricao: 'Produtos, preços e tabela de barras do trilho', permissao: 'catalogo.editar', href: '/catalogo', icone: 'catalogo' },
  { id: 'modelos', titulo: 'Modelos de cortina', descricao: 'Cortinas prontas: tecidos, trilho, acessórios e mão de obra para puxar no orçamento', permissao: 'catalogo.editar', href: '/catalogo/modelos', icone: 'modelos' },
  { id: 'modelos-persiana', titulo: 'Modelos de persiana', descricao: 'Persianas prontas: produto, comando, cores, bandô e itens obrigatórios para puxar no orçamento', permissao: 'catalogo.editar', href: '/catalogo/modelos-persiana', icone: 'modelosPersiana' },
  { id: 'fornecedores', titulo: 'Fornecedores', descricao: 'Fábricas, ateliês e instaladores terceirizados', permissao: 'fornecedores.ver', href: '/fornecedores', icone: 'fornecedores' },
  { id: 'financeiro', titulo: 'Financeiro', descricao: 'Contas a receber e a pagar, taxas do cartão, DAS e limite do MEI', permissao: 'financeiro.gerenciar', href: '/financeiro', icone: 'financeiro' },
  { id: 'servicos-terceirizados', titulo: 'Serviços terceirizados', descricao: 'Instalações feitas para outra empresa: cadastro e relatório do que tem a receber por período', permissao: 'terceirizados.gerenciar', href: '/servicos-terceirizados', icone: 'servicos-terceirizados' },
  { id: 'relatorios', titulo: 'Relatórios', descricao: 'DRE, faturamento, lucro por pedido, fluxo de caixa e mais (PDF e Excel)', permissao: 'relatorios.ver', href: '/relatorios', icone: 'relatorios' },
  { id: 'equipe', titulo: 'Equipe', descricao: 'Usuários, perfis e acesso a custos', permissao: 'usuarios.gerenciar', href: '/equipe', icone: 'equipe' },
  { id: 'permissoes-gerente', titulo: 'Permissões do Gerente Geral', descricao: 'Ligue e desligue o que o Gerente Geral pode fazer (só o Administrador)', permissao: 'gerente.permissoes', href: '/equipe/permissoes', icone: 'equipe' },
  { id: 'empresas', titulo: 'Empresas', descricao: 'Dados, logo e site de cada empresa; criar uma empresa nova copiando o cadastro da atual', permissao: 'usuarios.gerenciar', href: '/empresas', icone: 'empresas' },
  { id: 'configurar-pdf', titulo: 'Configurar PDF', descricao: 'Layout, cores (degradê ou lisa) e empresa do PDF da proposta, com prévia', permissao: 'parametros.editar', href: '/configurar-pdf', icone: 'configurar-pdf' },
  { id: 'logs', titulo: 'Logs e auditoria', descricao: 'Quem fez o quê e quando: logins, orçamentos, preços, agenda e liberações (guardado 30 dias)', permissao: 'logs.ver', href: '/logs', icone: 'logs' },
  { id: 'backups', titulo: 'Backups', descricao: 'Cópias de segurança do banco: baixar e conferir a cópia diária', permissao: 'backups.gerenciar', href: '/backups', icone: 'backups' },
];

function saudacao() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

export default async function Painel() {
  const u = await exigirUsuario();
  const { empresa } = await empresaAtual();
  const meus: ModuloMenu[] = MODULOS.filter((m) => u.permissoes.includes(m.permissao)).map(({ permissao: _p, ...m }) => m);
  const prefs = (await apiServidor<{ preferencias: PreferenciasMenu | null }>('/api/preferencias/menu')).dados?.preferencias ?? null;
  // Alerta do limite do MEI (só para o administrador).
  const mei = u.permissoes.includes('financeiro.gerenciar')
    ? (await apiServidor<{ mei: { mensagem: string | null; nivel: string } }>('/api/financeiro/mei')).dados?.mei ?? null
    : null;
  const hoje = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date());
  return (
    <div className="entrar">
      <section className="mb-8">
        <p className="mb-1 text-sm font-medium text-muted-foreground first-letter:uppercase">{hoje}</p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {saudacao()}, <span className="texto-marca">{empresa?.nome ?? u.nome.split(' ')[0]}</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {u.perfil === 'VENDEDOR' && u.podeVerCustos ? 'Vendas com acesso a custos.' : DESCRICAO_PERFIL[u.perfil]}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground/70">Ver. {VERSAO_SISTEMA}</p>
      </section>

      {mei?.mensagem && (
        <Link
          href="/financeiro"
          className={`mb-6 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${mei.nivel === 'ESTOUROU' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-amber-500/40 bg-amber-500/10'}`}
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{mei.mensagem}</span>
        </Link>
      )}

      <MenuInicial modulos={meus} usuarioId={u.id} inicial={prefs} />
    </div>
  );
}
