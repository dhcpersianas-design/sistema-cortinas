import Link from 'next/link';
import { CalendarDays, ClipboardList, Flame, MessagesSquare, TriangleAlert, Wallet, Plus, type LucideIcon } from 'lucide-react';
import { apiServidor, empresaAtual, exigirUsuario } from '@/lib/sessao';
import { DESCRICAO_PERFIL } from '@/lib/perfis';
import { VERSAO_SISTEMA } from '@/lib/versao';
import { CodigoProvisorio } from '@/components/codigo-provisorio';
import { AlertaChat, AvisoSemConexao, NaoLidasChat } from './painel-cliente';
import { BarraMeta } from './financeiro/barra-meta';
import { MenuInicial, type ModuloMenu, type PreferenciasMenu } from './menu-inicial';

type Modulo = ModuloMenu & { permissao: string };

// Lista dos menus (usada pelos Favoritos do painel; o menu de navegação é o lateral, lib/menu-categorias.ts).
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
  { id: 'agenda', titulo: 'Agenda', descricao: 'Medições, instalações e reuniões numa agenda só (dia, semana e mês); medir e colher aceite na obra funciona offline', permissao: 'medicoes.proprias', href: '/agenda', icone: 'agenda' },
  { id: 'clientes', titulo: 'Clientes', descricao: 'Cadastro, histórico e pesquisa por nome, telefone ou produto (funciona offline)', permissao: 'clientes.ver', href: '/clientes', icone: 'clientes' },
  { id: 'pedidos', titulo: 'Pedidos', descricao: 'Orçamento aprovado vira pedido: medição, aditivo, sinal e andamento', permissao: 'pedidos.proprios', href: '/pedidos', icone: 'pedidos' },
  { id: 'compras', titulo: 'Compras e produção', descricao: 'Ordens por fornecedor, ficha de corte e pedido de fábrica', permissao: 'compras.gerenciar', href: '/compras', icone: 'compras' },
  // DESATIVADO (0.0.79): Instalações agora fazem parte da Agenda única.
  // { id: 'instalacoes', titulo: 'Instalações', descricao: 'Agenda, OS e aceite do cliente na obra (funciona offline)', permissao: 'pedidos.proprios', href: '/instalacoes', icone: 'instalacoes' },
  { id: 'pos-venda', titulo: 'Pós-venda', descricao: 'Ligar para o cliente depois da instalação e anotar a avaliação', permissao: 'pedidos.proprios', href: '/pos-venda', icone: 'pos-venda' },
  { id: 'catalogo', titulo: 'Catálogo', descricao: 'Produtos, preços e tabela de barras do trilho', permissao: 'catalogo.ver', href: '/catalogo', icone: 'catalogo' },
  { id: 'modelos', titulo: 'Modelos de cortina', descricao: 'Cortinas prontas: tecidos, trilho, acessórios e mão de obra para puxar no orçamento', permissao: 'modelos.criar', href: '/catalogo/modelos', icone: 'modelos' },
  { id: 'modelos-persiana', titulo: 'Modelos de persiana', descricao: 'Persianas prontas: produto, comando, cores, bandô e itens obrigatórios para puxar no orçamento', permissao: 'modelos.criar', href: '/catalogo/modelos-persiana', icone: 'modelosPersiana' },
  { id: 'fornecedores', titulo: 'Fornecedores', descricao: 'Fábricas, ateliês e instaladores terceirizados', permissao: 'fornecedores.ver', href: '/fornecedores', icone: 'fornecedores' },
  { id: 'financeiro', titulo: 'Financeiro', descricao: 'Contas a receber e a pagar, taxas do cartão, DAS e limite do MEI', permissao: 'financeiro.gerenciar', href: '/financeiro', icone: 'financeiro' },
  { id: 'servicos-terceirizados', titulo: 'Serviços terceirizados', descricao: 'Instalações feitas para outra empresa: cadastro e relatório do que tem a receber por período', permissao: 'terceirizados.gerenciar', href: '/servicos-terceirizados', icone: 'servicos-terceirizados' },
  { id: 'relatorios', titulo: 'Relatórios', descricao: 'DRE, faturamento, lucro por pedido, fluxo de caixa e mais (PDF e Excel)', permissao: 'relatorios.ver', href: '/relatorios', icone: 'relatorios' },
  { id: 'equipe', titulo: 'Equipe', descricao: 'Usuários, perfis e acesso a custos', permissao: 'usuarios.gerenciar', href: '/equipe', icone: 'equipe' },
  // Card 'Permissões do Gerente Geral' desativado (Gabriel, 09/12/2026: Gerente Geral aposentado).
  { id: 'empresas', titulo: 'Empresas', descricao: 'Dados, logo e site de cada empresa; criar uma empresa nova copiando o cadastro da atual', permissao: 'usuarios.gerenciar', href: '/empresas', icone: 'empresas' },
  { id: 'configurar-pdf', titulo: 'Configurar PDF', descricao: 'Layout, cores (degradê ou lisa) e empresa do PDF da proposta, com prévia', permissao: 'parametros.editar', href: '/configurar-pdf', icone: 'configurar-pdf' },
  { id: 'logs', titulo: 'Logs e auditoria', descricao: 'Quem fez o quê e quando: logins, orçamentos, preços, agenda e liberações (guardado 30 dias)', permissao: 'logs.ver', href: '/logs', icone: 'logs' },
  { id: 'backups', titulo: 'Backups', descricao: 'Cópias de segurança do banco: baixar e conferir a cópia diária', permissao: 'backups.gerenciar', href: '/backups', icone: 'backups' },
];

const FUSO = 'America/Sao_Paulo';
const dinheiro = (v: string | number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const hhmm = (iso: string) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO }).format(new Date(iso));
const qtd = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const hojeISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date());
const dia = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date(iso));

function saudacao() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: FUSO }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

type OrcLinha = { id: string; codigo: string; versao: number; clienteNome: string; total: string; situacao: string; quente?: boolean; status: string; validadeAte: string | null };
type Medicao = { id: string; dataAgendada: string; clienteNome: string; endereco: string | null };
type Instalacao = { id: string; numero: string; data: string; clienteNome: string; endereco: string | null; status: string };
type Reuniao = { id: string; dataInicio: string; titulo: string; local: string | null; status: string };
type Agenda = { medicoes: Medicao[]; instalacoes: Instalacao[]; reunioes?: Reuniao[]; pendencias: { atrasadas: Medicao[]; aConferir: Medicao[] } };
type PedidoLinha = { id: string; numero: string; clienteNome: string; status: string; atrasado: boolean; previsaoEntrega: string | null; instalacaoAgendada: string | null };
type Resumo = { faixas: Record<string, string>; mei: { mensagem: string | null; nivel: string; usadoPct: string; vendido: string; recebido: string; limite: string; ano: string } };

const STATUS_PEDIDO: Record<string, string> = {
  CONFERENCIA_MEDIDAS: 'Conferência de medidas', AGUARDANDO_SINAL: 'Aguardando sinal', EM_COMPRA: 'Em compra', EM_PRODUCAO: 'Em produção',
  PRONTO_ESTOQUE: 'Pronto para instalar', INSTALACAO_AGENDADA: 'Instalação agendada',
};

function Kpi({ icone: Icone, titulo, valor, detalhe, href, perigo }: { icone: LucideIcon; titulo: string; valor: React.ReactNode; detalhe: string; href: string; perigo?: boolean }) {
  return (
    <Link href={href} className="block rounded-2xl border bg-card p-4 shadow-[var(--sombra)] transition-transform active:scale-[0.98] sm:p-5">
      <span className="float-right flex size-8 items-center justify-center rounded-[10px] bg-[var(--icone-favorito)] text-[color:var(--marca-1)] dark:text-[color:var(--marca-2)]">
        <Icone className="size-4" aria-hidden />
      </span>
      <p className="text-xs font-semibold text-muted-foreground">{titulo}</p>
      <p className={`my-1.5 text-2xl font-bold tracking-tight sm:text-3xl ${perigo ? 'text-destructive' : ''}`}>{valor}</p>
      <p className="text-xs text-muted-foreground">{detalhe}</p>
    </Link>
  );
}

function Bloco({ titulo, href, rotuloLink, children }: { titulo: string; href: string; rotuloLink: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 shadow-[var(--sombra)] sm:p-5">
      <h2 className="mb-2 flex items-center justify-between gap-3 text-sm font-semibold">
        {titulo}
        <Link href={href} className="inline-flex min-h-10 items-center text-xs font-semibold text-[color:var(--marca-1)]">{rotuloLink}</Link>
      </h2>
      <div className="divide-y">{children}</div>
    </section>
  );
}

function Linha({ esquerda, titulo, sub, direita, href }: { esquerda?: React.ReactNode; titulo: string; sub?: string; direita?: React.ReactNode; href: string }) {
  return (
    <Link href={href} className="flex min-h-12 items-center gap-3 py-2.5">
      {esquerda}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{titulo}</span>
        {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
      </span>
      {direita}
    </Link>
  );
}

const Vazio = ({ texto }: { texto: string }) => <p className="py-4 text-sm text-muted-foreground">{texto}</p>;
const Tag = ({ children, cor }: { children: React.ReactNode; cor?: 'marca' | 'perigo' }) => (
  <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cor === 'marca' ? 'bg-[var(--favorito)] text-[color:var(--marca-1)]' : cor === 'perigo' ? 'bg-destructive/10 text-destructive' : 'bg-muted'}`}>{children}</span>
);

export default async function Painel() {
  const u = await exigirUsuario();
  const { empresa } = await empresaAtual();
  const tem = (p: string) => u.permissoes.includes(p);
  const meus: ModuloMenu[] = MODULOS.filter((m) => tem(m.permissao)).map(({ permissao: _p, ...m }) => m);
  const hoje = hojeISO();
  // Cada bloco só é pedido (e só aparece) se a conta tem a permissão; o servidor confere de novo em cada rota.
  const [prefsR, orcR, agendaR, pedR, finR] = await Promise.all([
    apiServidor<{ preferencias: PreferenciasMenu | null }>('/api/preferencias/menu'),
    tem('orcamentos.proprios') ? apiServidor<{ orcamentos: OrcLinha[] }>('/api/orcamentos?limite=300') : null,
    tem('medicoes.proprias') ? apiServidor<Agenda>(`/api/agenda?de=${hoje}&ate=${hoje}`) : null,
    tem('pedidos.proprios') ? apiServidor<{ pedidos: PedidoLinha[] }>('/api/pedidos?status=ABERTOS&limite=100') : null,
    tem('financeiro.gerenciar') ? apiServidor<Resumo>('/api/financeiro/resumo') : null,
  ]);
  const prefs = prefsR.dados?.preferencias ?? null;
  const orcs = orcR?.dados?.orcamentos ?? null;
  const agenda = agendaR?.dados ?? null;
  const pedidos = pedR?.dados?.pedidos ?? null;
  const fin = finR?.dados ?? null;
  const mei = fin?.mei ?? null;

  const aguardando = (orcs ?? []).filter((o) => o.situacao === 'AGUARDANDO_RETORNO');
  const quentes = aguardando.filter((o) => o.quente);
  const listaOrc = [...quentes, ...aguardando.filter((o) => !o.quente)].slice(0, 4);
  const itensHoje = [
    ...(agenda?.medicoes ?? []).filter((m) => dia(m.dataAgendada) === hoje).map((m) => ({ id: `m${m.id}`, hora: hhmm(m.dataAgendada), t: m.clienteNome, s: `${m.endereco ?? 'Sem endereço'} · Medição`, tipo: 'Medição', ordem: m.dataAgendada })),
    ...(agenda?.instalacoes ?? []).filter((i) => dia(i.data) === hoje).map((i) => ({ id: `i${i.id}`, hora: hhmm(i.data), t: i.clienteNome, s: `${i.endereco ?? 'Sem endereço'} · Instalação ${i.numero}`, tipo: 'Instalação', ordem: i.data })),
    ...(agenda?.reunioes ?? []).filter((r) => r.status !== 'CANCELADA' && dia(r.dataInicio) === hoje).map((r) => ({ id: `r${r.id}`, hora: hhmm(r.dataInicio), t: r.titulo, s: `${r.local ?? 'Reunião'} · Reunião`, tipo: 'Reunião', ordem: r.dataInicio })),
  ].sort((a, b) => a.ordem.localeCompare(b.ordem));
  const atrasadas = agenda?.pendencias.atrasadas ?? [];
  const aConferir = agenda?.pendencias.aConferir ?? [];
  const atrasados = (pedidos ?? []).filter((p) => p.atrasado).length;
  const listaPed = [...(pedidos ?? [])].sort((a, b) => Number(b.atrasado) - Number(a.atrasado)).slice(0, 4);
  const hojeTxt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: FUSO }).format(new Date());
  const receberHoje = fin ? Number(fin.faixas.receberHoje ?? 0) : 0;
  const receberVencido = fin ? Number(fin.faixas.receberVencido ?? 0) : 0;
  const pctMei = mei ? Math.min(100, Math.max(0, Number(mei.usadoPct))) : 0;
  const baseMei = mei ? Math.max(Number(mei.vendido), Number(mei.recebido)) : 0;

  const atalhos: { t: string; href: string; ok: boolean; principal?: boolean }[] = [
    { t: 'Novo orçamento', href: '/orcamentos?novo=1', ok: tem('orcamentos.proprios'), principal: true },
    { t: 'Novo cliente', href: '/clientes?c=novo', ok: tem('clientes.ver') },
    { t: 'Agenda', href: '/agenda', ok: tem('medicoes.proprias') },
  ];

  return (
    <div className="entrar">
      <AvisoSemConexao />
      <section className="mb-5">
        <p className="mb-1 text-sm font-medium text-muted-foreground first-letter:uppercase">{hojeTxt}</p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {saudacao()}, <span className="texto-marca">{empresa?.nome ?? u.nome.split(' ')[0]}</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{DESCRICAO_PERFIL[u.perfil]}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground/70">Ver. {VERSAO_SISTEMA}</p>
        {u.perfil === 'ADMIN' && <CodigoProvisorio />}
      </section>

      <div className="mb-5 flex flex-wrap gap-2">
        {atalhos.filter((a) => a.ok).map((a) => (
          <Link key={a.href} href={a.href} className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold ${a.principal ? 'bg-primary text-primary-foreground' : 'border bg-card'}`}>
            {a.principal && <Plus className="size-4" aria-hidden />}{a.t}
          </Link>
        ))}
        {tem('chat.usar') && (
          <Link href="/chat" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border bg-card px-4 text-sm font-semibold">
            Chat<span className="empty:hidden rounded-full bg-red-600 px-1.5 text-xs font-bold text-white"><NaoLidasChat /></span>
          </Link>
        )}
      </div>

      <div className="mb-5 flex flex-col gap-2">
        {tem('chat.usar') && <AlertaChat />}
        {atrasadas.length > 0 && (
          <Link href="/agenda" className="flex min-h-11 items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{atrasadas.length === 1 ? '1 medição atrasada' : `${atrasadas.length} medições atrasadas`}: {atrasadas.slice(0, 2).map((m) => m.clienteNome).join(' e ')}{atrasadas.length > 2 ? ' e outras' : ''}</span>
          </Link>
        )}
        {aConferir.length > 0 && (
          <Link href="/agenda" className="flex min-h-11 items-start gap-3 rounded-xl border bg-card px-4 py-2.5 text-sm">
            <ClipboardList className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{aConferir.length === 1 ? '1 medição feita espera conferência' : `${aConferir.length} medições feitas esperam conferência`}</span>
          </Link>
        )}
        {mei?.mensagem && (
          <Link href="/financeiro" className={`flex min-h-11 items-start gap-3 rounded-xl border px-4 py-2.5 text-sm ${mei.nivel === 'ESTOUROU' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-amber-500/40 bg-amber-500/10'}`}>
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{mei.mensagem}</span>
          </Link>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {orcs && <Kpi icone={Flame} titulo="Orçamentos quentes" valor={quentes.length} detalhe={`${aguardando.length} aguardando retorno`} href="/orcamentos" />}
        {agenda && <Kpi icone={CalendarDays} titulo="Agenda de hoje" valor={itensHoje.length}
          detalhe={`${qtd(itensHoje.filter((i) => i.tipo === 'Medição').length, 'medição', 'medições')} · ${qtd(itensHoje.filter((i) => i.tipo === 'Instalação').length, 'instalação', 'instalações')}`} href="/agenda" />}
        {pedidos && <Kpi icone={ClipboardList} titulo="Pedidos em andamento" valor={pedidos.length}
          detalhe={atrasados ? `${atrasados} com entrega atrasada` : 'nenhum atrasado'} href="/pedidos" perigo={false} />}
        {fin
          ? <Kpi icone={Wallet} titulo="A receber hoje" valor={dinheiro(receberHoje)} detalhe={receberVencido > 0 ? `${dinheiro(receberVencido)} vencido` : 'nada vencido'} href="/financeiro" />
          : tem('chat.usar') && <Kpi icone={MessagesSquare} titulo="Chat" valor={<NaoLidasChat vazio="0" />} detalhe="mensagens não lidas" href="/chat" />}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {agenda && (
          <Bloco titulo="Agenda de hoje" href="/agenda" rotuloLink="Ver agenda">
            {itensHoje.length ? itensHoje.map((i) => (
              <Linha key={i.id} href="/agenda" esquerda={<span className="w-12 shrink-0 text-sm font-bold">{i.hora}</span>} titulo={i.t} sub={i.s}
                direita={<Tag cor={i.tipo === 'Instalação' ? 'marca' : undefined}>{i.tipo}</Tag>} />
            )) : <Vazio texto="Nada marcado para hoje." />}
          </Bloco>
        )}
        {orcs && (
          <Bloco titulo="Orçamentos quentes" href="/orcamentos" rotuloLink="Ver todos">
            {listaOrc.length ? listaOrc.map((o) => (
              <Linha key={o.id} href={`/orcamentos?o=${o.id}`}
                esquerda={<Flame className={`size-5 shrink-0 ${o.quente ? 'text-[color:var(--marca-1)]' : 'text-muted-foreground/40'}`} aria-hidden />}
                titulo={`${o.codigo} · ${o.clienteNome}`} sub={o.quente ? 'Quente' : 'Aguardando retorno'}
                direita={<span className="whitespace-nowrap text-sm font-bold">{dinheiro(o.total)}</span>} />
            )) : <Vazio texto="Nenhum orçamento aguardando retorno." />}
          </Bloco>
        )}
        {fin && mei && (
          <section className="rounded-2xl border bg-card p-4 shadow-[var(--sombra)] sm:p-5">
            <h2 className="mb-2 flex items-center justify-between gap-3 text-sm font-semibold">
              Financeiro
              <Link href="/financeiro" className="inline-flex min-h-10 items-center text-xs font-semibold text-[color:var(--marca-1)]">Abrir</Link>
            </h2>
            <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
              <span>Limite do MEI em {mei.ano}</span><span className="font-bold">{Math.round(Number(mei.usadoPct))}%</span>
            </div>
            <div className="my-1.5 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(pctMei)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-gradient-to-r from-[var(--marca-1)] to-[var(--marca-2)]" style={{ width: `${pctMei}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{dinheiro(baseMei)} de {dinheiro(mei.limite)}</p>
            <div className="mt-3 border-t pt-3"><BarraMeta compacta podeConfigurar={u.perfil === 'ADMIN'} /></div>
            <div className="mt-3 divide-y border-t">
              <div className="flex min-h-12 items-center justify-between gap-3 py-2.5 text-sm"><span>Vence hoje</span><span className="font-bold">{dinheiro(receberHoje)}</span></div>
              <div className="flex min-h-12 items-center justify-between gap-3 py-2.5 text-sm"><span>Vencido</span><span className={`font-bold ${receberVencido > 0 ? 'text-destructive' : ''}`}>{dinheiro(receberVencido)}</span></div>
            </div>
          </section>
        )}
        {pedidos && (
          <Bloco titulo="Pedidos para acompanhar" href="/pedidos" rotuloLink="Ver pedidos">
            {listaPed.length ? listaPed.map((p) => (
              <Linha key={p.id} href={`/pedidos?p=${p.id}`} titulo={`${p.numero} · ${p.clienteNome}`}
                sub={`${STATUS_PEDIDO[p.status] ?? p.status}${p.previsaoEntrega ? ` · entrega ${p.previsaoEntrega.split('-').reverse().slice(0, 2).join('/')}` : ''}`}
                direita={p.atrasado ? <Tag cor="perigo">Atrasado</Tag> : undefined} />
            )) : <Vazio texto="Nenhum pedido em andamento." />}
          </Bloco>
        )}
      </div>

      <div className="mt-6">
        <MenuInicial modulos={meus} usuarioId={u.id} inicial={prefs} modo="painel" />
      </div>
    </div>
  );
}
