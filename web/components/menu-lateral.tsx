'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  BellRing, Blinds, BookOpen, Boxes, Briefcase, Banknote, Bot, Building2, CalendarDays, CalendarRange, ChartColumn, ChevronDown, ChevronRight, ClipboardList,
  DatabaseBackup, FilePlus2, FileText, Handshake, Headset, House, Images, KeyRound, Keyboard, LayoutList, MessagesSquare, Menu, Package, PackagePlus, Percent,
  Printer, Receipt, ScrollText, Search, Send, Settings2, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Target, Truck, Heart, Users, UserPlus, Upload, Wallet, Wrench,
  Zap, CircleHelp, Plus, X, type LucideIcon,
} from 'lucide-react';
import { MarcaEmpresa } from '@/components/marca-empresa';
import type { EmpresaAtual } from '@/lib/sessao-tipos';
import type { CategoriaMenu, IconeMenu } from '@/lib/menu-categorias';
import { api } from '@/lib/cliente';
import { useNaoLidasChat } from '@/lib/chat-aviso';
import { cn } from '@/lib/utils';
import { VERSAO_SISTEMA } from '@/lib/versao';

const ICONES: Record<IconeMenu, LucideIcon> = {
  inicio: House, vendas: Briefcase, cadastro: Plus, agenda: CalendarDays, compras: ShoppingCart,
  financeiro: Wallet, chat: MessagesSquare, social: Heart, admin: Settings2, ajuda: CircleHelp,
};

/** Ícone de cada item do menu (pela categoria e título); só visual. Sem entrada = ícone da categoria. */
const ICONES_ITEM: Record<string, LucideIcon> = {
  'Novo orçamento': FilePlus2, 'Orçamentos': FileText, 'Mensagens rápidas': Zap, 'Pedidos': Package,
  'Clientes': Users, 'Novo cliente': UserPlus, 'Fornecedores': Truck, 'Catálogo': BookOpen, 'Novo produto ou serviço': PackagePlus,
  'Importar preços': Upload, 'Categorias e markup': Percent, 'Modelos de cortina': Blinds, 'Modelos de persiana': LayoutList,
  'Modelos do robô': Bot, 'Regras de instalação': Wrench,
  'Agenda': CalendarDays, 'Pós-venda': Headset,
  'Compras e produção': ClipboardList, 'Estoque de insumos': Boxes,
  'Financeiro': Banknote, 'Notas fiscais': Receipt, 'Serviços terceirizados': Handshake, 'Relatórios': ChartColumn,
  'Calendário de postagens': CalendarRange, 'Banco de conteúdo': Images, 'Pacotes para publicar': Send, 'Campanhas e metas': Target,
  'Equipe': ShieldCheck, 'Logs e auditoria': ScrollText, 'Backups': DatabaseBackup, 'Empresas': Building2, 'Configurar PDF': Printer,
  'Atendimento IA (WhatsApp)': Smartphone, 'Token da API': KeyRound,
  'Manual do sistema (PDF)': BookOpen, 'Atalhos de teclado': Keyboard, 'Atualizações do sistema (complemento)': Sparkles,
};

/** Categorias abertas por padrão no computador (as mais usadas); as demais abrem com um clique. */
const ABERTAS_NO_PC = ['vendas', 'agenda', 'compras', 'financeiro'];

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Qual item do menu corresponde à tela atual. Considera o caminho E a pesquisa (?novo=1, ?c=novo):
 * o item mais específico vence (caminho mais longo, depois mais parâmetros batendo). Em empate
 * (ex.: Novo produto/Novo serviço, ou o mesmo destino em duas categorias) vale o último clicado, senão o primeiro.
 * Devolve a chave "categoria|título" (título vazio = categoria com link direto).
 */
function itemAtual(categorias: CategoriaMenu[], pathname: string, sp: URLSearchParams, clicado: string | null): string | null {
  let melhor = -1; let chaves: string[] = [];
  const avaliar = (chave: string, href: string) => {
    const [alvo, qs] = href.split('?');
    const casa = alvo === '/' ? pathname === '/' : pathname === alvo || pathname.startsWith(alvo + '/');
    if (!casa) return;
    const params = qs ? [...new URLSearchParams(qs).entries()] : [];
    if (!params.every(([k, v]) => sp.get(k) === v)) return;
    const pontos = alvo.length * 10 + params.length;
    if (pontos > melhor) { melhor = pontos; chaves = [chave]; } else if (pontos === melhor) chaves.push(chave);
  };
  for (const c of categorias) {
    if (c.href && !c.itens.length) avaliar(`${c.id}|`, c.href);
    for (const i of c.itens) avaliar(`${c.id}|${i.titulo}`, i.href);
  }
  return clicado && chaves.includes(clicado) ? clicado : chaves[0] ?? null;
}

type Props = { categorias: CategoriaMenu[]; empresa: EmpresaAtual; nome: string; rotuloPerfil: string; acessoTotal: boolean };

/**
 * Menu lateral esquerdo (PC) com categorias que abrem submenu. No celular vira gaveta
 * (botão Menu da barra inferior ou do topo) e a barra inferior dá acesso rápido.
 */
export function MenuLateral({ categorias, empresa, nome, rotuloPerfil, acessoTotal }: Props) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const [clicado, setClicado] = useState<string | null>(null);
  const [gaveta, setGaveta] = useState(false);
  const [busca, setBusca] = useState('');
  const naoLidasChat = useNaoLidasChat();
  const chaveAtual = useMemo(() => itemAtual(categorias, pathname, sp, clicado), [categorias, pathname, sp, clicado]);
  const categoriaAtual = chaveAtual ? chaveAtual.split('|')[0] : null;
  const chaveQuery = sp.toString();
  const [abertas, setAbertas] = useState<string[]>(categoriaAtual ? [categoriaAtual] : []);

  // Ao navegar: fecha a gaveta e abre a categoria da tela atual.
  useEffect(() => {
    setGaveta(false);
    if (categoriaAtual) setAbertas((a) => (a.includes(categoriaAtual) ? a : [...a, categoriaAtual]));
  }, [pathname, chaveQuery, categoriaAtual]);
  // No computador (lg+) as categorias mais usadas já abrem com os itens visíveis; no celular a gaveta segue enxuta.
  useEffect(() => {
    if (window.matchMedia('(min-width: 1024px)').matches) setAbertas((a) => [...new Set([...a, ...ABERTAS_NO_PC])]);
  }, []);
  useEffect(() => {
    document.body.style.overflow = gaveta ? 'hidden' : '';
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setGaveta(false); };
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  }, [gaveta]);

  // Alerta de contas a pagar (vencendo em até 2 dias + vencidas): ícone com contador no menu Financeiro, sem abrir a tela.
  const temFinanceiro = categorias.some((c) => c.id === 'financeiro');
  const [alertas, setAlertas] = useState({ total: 0, vencidas: 0 });
  useEffect(() => {
    if (!temFinanceiro) return;
    let vivo = true;
    const ler = () => api<{ total: number; vencidas: number }>('/api/financeiro/alertas/contagem').then((r) => { if (vivo) setAlertas(r); }).catch(() => {});
    void ler();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void ler(); }, 60_000);
    const aoVoltar = () => { if (document.visibilityState === 'visible') void ler(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', aoVoltar); };
  }, [temFinanceiro, pathname]);

  const termo = semAcento(busca.trim());
  const filtradas = termo
    ? categorias.flatMap((c) => {
        const itens = c.itens.filter((i) => semAcento(i.titulo).includes(termo));
        if (c.href && !c.itens.length) return semAcento(c.titulo).includes(termo) ? [c] : [];
        return itens.length ? [{ ...c, itens }] : [];
      })
    : categorias;

  function alternar(id: string) { setAbertas((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id])); }

  const linha = 'nav-item flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-sm font-medium text-foreground/85 outline-none focus-visible:ring-2 focus-visible:ring-ring';

  const conteudo = (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center gap-2 px-1">
        <Link href="/" aria-label={`${empresa.nome}, início`} className="flex h-10 min-w-0 flex-1 items-center overflow-hidden"><MarcaEmpresa empresa={empresa} /></Link>
        <button type="button" onClick={() => setGaveta(false)} aria-label="Fechar menu" className="flex size-10 items-center justify-center rounded-full hover:bg-muted lg:hidden">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar no menu…" aria-label="Buscar no menu"
          className="h-10 w-full rounded-xl border border-transparent bg-muted pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        />
      </div>
      <nav className="-mx-1 flex-1 space-y-0.5 overflow-y-auto px-1" aria-label="Menu principal">
        {filtradas.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">Nada encontrado.</p>}
        {filtradas.map((c) => {
          const Icone = ICONES[c.icone];
          if (c.href && !c.itens.length) {
            const on = chaveAtual === `${c.id}|`;
            return (
              <Link key={c.id} href={c.href} onClick={() => setClicado(`${c.id}|`)} aria-current={on ? 'page' : undefined} data-ativo={on} className={cn(linha, on && 'font-semibold')}>
                <span className="nav-ico"><Icone className="size-[18px]" aria-hidden /></span>
                <span className="flex-1">{c.titulo}</span>
                {c.id === 'chat' && naoLidasChat > 0 && (
                  <span aria-label={`${naoLidasChat} mensagens não lidas`} className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-bold text-[#fff] dark:text-[#2a0a07]">{naoLidasChat > 99 ? '99+' : naoLidasChat}</span>
                )}
              </Link>
            );
          }
          const aberta = !!termo || abertas.includes(c.id);
          const daCategoria = c.id === categoriaAtual;
          return (
            <div key={c.id} className="pt-1.5">
              <button type="button" onClick={() => alternar(c.id)} aria-expanded={aberta} data-ativo={daCategoria}
                className="group flex min-h-8 w-full items-center gap-2 rounded-lg px-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-foreground/60 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                <span className={cn('flex-1 text-left', daCategoria && 'text-foreground')}>{c.titulo}</span>
                {c.id === 'financeiro' && alertas.total > 0 && (
                  <span title={`${alertas.total} conta(s) a pagar vencendo em até 2 dias ou vencida(s)`} aria-label={`${alertas.total} contas a pagar vencendo ou vencidas`}
                    className={cn('flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full px-1.5 text-[11px] font-bold text-white', alertas.vencidas > 0 ? 'bg-red-600' : 'bg-amber-500')}>
                    <BellRing className="size-3" aria-hidden />{alertas.total}
                  </span>
                )}
                {aberta ? <ChevronDown className="size-3.5 opacity-60" aria-hidden /> : <ChevronRight className="size-3.5 opacity-60" aria-hidden />}
              </button>
              {aberta && (
                <ul className="mt-0.5 space-y-0.5">
                  {c.itens.map((i) => {
                    const on = chaveAtual === `${c.id}|${i.titulo}`;
                    const IconeItem = ICONES_ITEM[i.titulo] ?? Icone;
                    const conteudoItem = (
                      <>
                        <span className="nav-ico nav-ico-sm"><IconeItem className="size-4" aria-hidden /></span>
                        <span className="flex-1 truncate">{i.titulo}</span>
                      </>
                    );
                    const classe = cn('nav-item flex min-h-9 w-full items-center gap-2.5 rounded-xl px-2 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'font-semibold text-foreground' : 'text-foreground/80');
                    return (
                      <li key={i.titulo}>
                        {i.grupo && !termo && (
                          <p className="px-2 pb-0.5 pt-2 text-[11px] font-semibold text-muted-foreground">{i.grupo}</p>
                        )}
                        {i.novaAba ? (
                          <a href={i.href} target="_blank" rel="noopener noreferrer" className={classe}>{conteudoItem}</a>
                        ) : (
                          <Link href={i.href} onClick={() => setClicado(`${c.id}|${i.titulo}`)} aria-current={on ? 'page' : undefined} data-ativo={on} className={classe}>{conteudoItem}</Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>
      <div className="border-t px-2 pb-[env(safe-area-inset-bottom)] pt-3 text-[11px] text-muted-foreground">
        <p className="truncate font-medium text-foreground/80">{nome}</p>
        <p>{rotuloPerfil}{acessoTotal ? ' · Acesso total' : ''}</p>
        <p className="mt-0.5 opacity-70">Ver. {VERSAO_SISTEMA}</p>
      </div>
    </div>
  );

  const rapidos = ['inicio', 'vendas', 'cadastro', 'chat'].map((id) => categorias.find((c) => c.id === id)).filter(Boolean) as CategoriaMenu[];

  return (
    <>
      {/* PC: fixo à esquerda */}
      <aside className="fixed inset-y-4 left-4 z-30 hidden w-64 overflow-hidden rounded-3xl border bg-card shadow-marca print:hidden lg:block">{conteudo}</aside>

      {/* Celular: gaveta */}
      {gaveta && (
        <div className="fixed inset-0 z-[55] lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button data-sl="fundo" type="button" aria-label="Fechar menu" className="absolute inset-0 bg-black/50" onClick={() => setGaveta(false)} />
          <div data-sl="esq" className="absolute inset-y-0 left-0 w-[85%] max-w-80 rounded-r-3xl bg-card pt-[env(safe-area-inset-top)] shadow-2xl">{conteudo}</div>
        </div>
      )}

      {/* Celular: barra inferior */}
      <nav aria-label="Atalhos" className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 flex h-[4.25rem] items-center justify-around rounded-3xl border bg-card px-1 shadow-marca print:hidden lg:hidden">
        {rapidos.map((c) => {
          const Icone = ICONES[c.icone];
          const on = c.id === categoriaAtual;
          const destino = c.href ?? c.itens[0]?.href ?? '/';
          return (
            <Link key={c.id} href={destino} aria-current={on ? 'page' : undefined}
              data-ativo={on} className={cn('nav-item nav-aba relative flex h-[3.5rem] min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
              <Icone className={cn('size-[22px]', on && 'text-[var(--marca-1)]')} aria-hidden /> {c.titulo}
              {c.id === 'chat' && naoLidasChat > 0 && <span className="absolute right-2.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-[#fff] dark:text-[#2a0a07]">{naoLidasChat > 99 ? '99+' : naoLidasChat}</span>}
            </Link>
          );
        })}
        <button type="button" onClick={() => setGaveta(true)} aria-label="Abrir o menu completo"
          className="nav-item nav-aba flex h-[3.5rem] min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Menu className="size-[22px]" aria-hidden /> Menu
        </button>
      </nav>
    </>
  );
}
