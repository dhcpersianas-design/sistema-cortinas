import Link from 'next/link';
import { Plus } from 'lucide-react';
import { apiServidor, exigirUsuario } from '@/lib/sessao';
import { AvisoSemConexao } from './painel-cliente';
import { ParaFazerAgora, ResumoPendencias, type Acao } from './para-fazer';
import { MenuInicial, type ModuloMenu, type PreferenciasMenu } from './menu-inicial';

type Modulo = ModuloMenu & { permissao: string };

// Lista dos menus (usada pelos Favoritos do painel; o menu de navegação é o lateral, lib/menu-categorias.ts).
// Ordem padrão = ordem das fases da especificação; cada usuário pode favoritar e reorganizar (menu-inicial.tsx).
// O id não muda nunca: é ele que fica salvo nos favoritos de cada usuário.
const MODULOS: Modulo[] = [
  { id: 'orcamentos', titulo: 'Orçamentos', descricao: 'Configurador por ambiente, proposta em PDF e WhatsApp (funciona offline)', permissao: 'orcamentos.proprios', href: '/orcamentos', icone: 'orcamentos' },
  { id: 'chat', titulo: 'Chat interno', descricao: 'Conversa da equipe por canais e mensagens diretas, com fotos de medição e instalação (precisa de internet)', permissao: 'chat.usar', href: '/chat', icone: 'chat' },
  { id: 'social-calendario', titulo: 'Calendário de postagens', descricao: 'Postagens do Instagram, Facebook e status do WhatsApp: data, horário, legenda e status (precisa de internet)', permissao: 'social.ver', href: '/social', icone: 'social-calendario' },
  { id: 'social-pacotes', titulo: 'Pacotes para publicar', descricao: 'Postagens prontas: arquivos para baixar, legenda para copiar, data e horário de postar', permissao: 'social.ver', href: '/social/pacotes', icone: 'social-pacotes' },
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
const hojeISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date());

function saudacao() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: FUSO }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

type Medicao = { id: string; dataAgendada: string; clienteNome: string; endereco: string | null; status?: string };
type Instalacao = { id: string; numero: string; data: string; clienteNome: string; endereco: string | null; status: string };
type Reuniao = { id: string; dataInicio: string; titulo: string; local: string | null; status: string };
type Agenda = { medicoes: Medicao[]; instalacoes: Instalacao[]; reunioes?: Reuniao[]; pendencias: { atrasadas: Medicao[]; aConferir: Medicao[] } };
type OrcLinha = { id: string; codigo: string; clienteNome: string; total: string | number; enviadoEm: string | null; atualizadoEm: string; quente: boolean };
type PedidoLinha = { id: string; numero: string; clienteNome: string; status: string; atrasado: boolean; previsaoEntrega: string | null; instalacaoAgendada: string | null };

const STATUS_PEDIDO: Record<string, string> = {
  CONFERENCIA_MEDIDAS: 'Conferência de medidas', AGUARDANDO_SINAL: 'Aguardando sinal', EM_COMPRA: 'Em compra', EM_PRODUCAO: 'Em produção',
  PRONTO_ESTOQUE: 'Pronto para instalar', INSTALACAO_AGENDADA: 'Instalação agendada',
};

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
  const tem = (p: string) => u.permissoes.includes(p);
  const meus: ModuloMenu[] = MODULOS.filter((m) => tem(m.permissao)).map(({ permissao: _p, ...m }) => m);
  const hoje = hojeISO();
  // Cada bloco só é pedido (e só aparece) se a conta tem a permissão; o servidor confere de novo em cada rota.
  const [prefsR, agendaR, pedR, orcR, contasR] = await Promise.all([
    apiServidor<{ preferencias: PreferenciasMenu | null }>('/api/preferencias/menu'),
    tem('medicoes.proprias') ? apiServidor<Agenda>(`/api/agenda?de=${hoje}&ate=${hoje}`) : null,
    tem('pedidos.proprios') ? apiServidor<{ pedidos: PedidoLinha[] }>('/api/pedidos?status=ABERTOS&limite=100') : null,
    tem('orcamentos.proprios') ? apiServidor<{ orcamentos: OrcLinha[] }>('/api/orcamentos?situacao=AGUARDANDO_RETORNO&limite=100') : null,
    tem('financeiro.gerenciar') ? apiServidor<{ vencidas: number; vencendo: number }>('/api/financeiro/alertas/contagem') : null,
  ]);
  const prefs = prefsR.dados?.preferencias ?? null;
  const agenda = agendaR?.dados ?? null;
  const pedidos = pedR?.dados?.pedidos ?? null;

  const atrasadas = agenda?.pendencias.atrasadas ?? [];
  const aConferir = agenda?.pendencias.aConferir ?? [];
  const listaPed = [...(pedidos ?? [])].sort((a, b) => Number(b.atrasado) - Number(a.atrasado)).slice(0, 4);
  const hojeTxt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: FUSO }).format(new Date());

  const atalhos: { t: string; href: string; ok: boolean; principal?: boolean }[] = [
    { t: 'Novo orçamento', href: '/orcamentos?novo=1', ok: tem('orcamentos.proprios'), principal: true },
    { t: 'Novo cliente', href: '/clientes?c=novo', ok: tem('clientes.ver') },
    { t: 'Agenda', href: '/agenda', ok: tem('medicoes.proprias') },
  ];

  // ---- "Para fazer agora": só dados que já existem, cada bloco só com a permissão da conta (o servidor confere de novo).
  const hora = (iso: string) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO }).format(new Date(iso));
  const plural = (n: number, um: string, varios: string) => (n === 1 ? `1 ${um}` : `${n} ${varios}`);
  const nomes = (l: { clienteNome: string }[]) => `${l.slice(0, 2).map((x) => x.clienteNome).join(' e ')}${l.length > 2 ? ' e outros' : ''}`;
  const reais = (v: string | number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v));
  const acoes: Acao[] = [];
  if (atrasadas.length) acoes.push({ id: 'med-atrasadas', grupo: 'agora', icone: 'medicao', titulo: `${plural(atrasadas.length, 'medição atrasada', 'medições atrasadas')}`, sub: nomes(atrasadas), rotulo: 'Abrir agenda', href: '/agenda' });
  const pedAtrasados = (pedidos ?? []).filter((p) => p.atrasado);
  if (pedAtrasados.length === 1) acoes.push({ id: 'ped-atrasado', grupo: 'agora', icone: 'pedido', titulo: `Pedido ${pedAtrasados[0]!.numero} atrasado`, sub: pedAtrasados[0]!.clienteNome, rotulo: 'Ver pedido', href: `/pedidos?p=${pedAtrasados[0]!.id}` });
  else if (pedAtrasados.length > 1) acoes.push({ id: 'ped-atrasado', grupo: 'agora', icone: 'pedido', titulo: `${pedAtrasados.length} pedidos atrasados`, sub: nomes(pedAtrasados), rotulo: 'Ver pedidos', href: '/pedidos' });
  const contas = contasR?.dados ?? null;
  if (contas && contas.vencidas > 0) acoes.push({ id: 'contas-vencidas', grupo: 'agora', icone: 'conta', titulo: plural(contas.vencidas, 'conta vencida', 'contas vencidas'), sub: 'A pagar', rotulo: 'Ver contas', href: '/financeiro' });
  const doDia: { hora: string; a: Acao }[] = [
    ...(agenda?.instalacoes ?? []).filter((i) => !/CONCLU|CANCEL/.test(i.status)).map((i) => ({ hora: i.data, a: { id: `ins-${i.id}`, grupo: 'hoje' as const, icone: 'instalacao' as const, titulo: `Instalação · ${hora(i.data)} · ${i.clienteNome}`, sub: i.endereco ?? `Pedido ${i.numero}`, rotulo: 'Abrir', href: '/agenda' } })),
    ...(agenda?.medicoes ?? []).filter((m) => !m.status || m.status === 'AGENDADA').map((m) => ({ hora: m.dataAgendada, a: { id: `med-${m.id}`, grupo: 'hoje' as const, icone: 'medicao' as const, titulo: `Medição · ${hora(m.dataAgendada)} · ${m.clienteNome}`, sub: m.endereco ?? 'Sem endereço', rotulo: 'Abrir', href: '/agenda' } })),
    ...(agenda?.reunioes ?? []).filter((r) => !/CANCEL|CONCLU|REALIZ/.test(r.status)).map((r) => ({ hora: r.dataInicio, a: { id: `reu-${r.id}`, grupo: 'hoje' as const, icone: 'reuniao' as const, titulo: `Reunião · ${hora(r.dataInicio)} · ${r.titulo}`, sub: r.local ?? 'Sem local', rotulo: 'Abrir', href: '/agenda' } })),
  ].sort((x, y) => x.hora.localeCompare(y.hora));
  acoes.push(...doDia.map((d) => d.a));
  if (aConferir.length) acoes.push({ id: 'med-conferir', grupo: 'acompanhar', icone: 'conferir', titulo: plural(aConferir.length, 'medição feita espera conferência', 'medições feitas esperam conferência'), sub: nomes(aConferir), rotulo: 'Conferir', href: '/agenda' });
  const dias = (o: OrcLinha) => Math.floor((Date.now() - new Date(o.enviadoEm ?? o.atualizadoEm).getTime()) / 86_400_000);
  const parados = (orcR?.dados?.orcamentos ?? []).filter((o) => dias(o) >= 3).sort((x, y) => Number(y.quente) - Number(x.quente) || dias(y) - dias(x)).slice(0, 3);
  for (const o of parados) acoes.push({ id: `orc-${o.id}`, grupo: 'acompanhar', icone: 'orcamento', titulo: `${o.clienteNome} sem resposta há ${dias(o)} dias`, sub: `${o.codigo} · ${reais(o.total)}`, rotulo: 'Abrir e cobrar', href: `/orcamentos?o=${o.id}` });
  if (contas && contas.vencendo > 0) acoes.push({ id: 'contas-vencendo', grupo: 'acompanhar', icone: 'conta', titulo: plural(contas.vencendo, 'conta vence', 'contas vencem') + ' em até 2 dias', sub: 'A pagar', rotulo: 'Ver contas', href: '/financeiro' });

  return (
    <div className="entrar">
      <AvisoSemConexao />
      <div className="mb-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)] lg:items-start">
        <section className="relative overflow-hidden rounded-3xl border p-6 shadow-[var(--sombra)] sm:p-7"
          style={{ backgroundImage: 'linear-gradient(135deg, color-mix(in srgb, var(--marca-1) 20%, transparent), color-mix(in srgb, var(--marca-2) 6%, transparent) 55%, transparent), linear-gradient(var(--card), var(--card))' }}>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{hojeTxt}</p>
          <h1 className="mt-2 text-3xl font-semibold leading-[1.05] sm:text-4xl">
            {saudacao()},<br /><span className="texto-marca">{u.nome.split(' ')[0]}</span>
          </h1>
          <p className="mt-3 max-w-sm text-sm text-foreground/80"><ResumoPendencias acoes={acoes} /></p>
          <div className="mt-6 flex flex-wrap gap-2">
            {atalhos.filter((a) => a.ok).map((a) => (
              <Link key={a.href} href={a.href} className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-4 text-sm font-semibold shadow-sm transition-colors ${a.principal ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border bg-card hover:bg-muted'}`}>
                {a.principal && <Plus className="size-4" aria-hidden />}{a.t}
              </Link>
            ))}
          </div>
        </section>
        <ParaFazerAgora acoes={acoes} />
      </div>

      <div className="grid gap-3">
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
