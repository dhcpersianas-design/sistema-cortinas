'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Briefcase, CalendarDays, ChevronDown, ChevronRight, House, MessagesSquare, Menu, Search, Settings2, ShoppingCart, Heart, Wallet, CircleHelp, Plus, X, type LucideIcon,
} from 'lucide-react';
import { MarcaEmpresa } from '@/components/marca-empresa';
import type { EmpresaAtual } from '@/lib/sessao-tipos';
import type { CategoriaMenu, IconeMenu } from '@/lib/menu-categorias';
import { cn } from '@/lib/utils';
import { VERSAO_SISTEMA } from '@/lib/versao';

const ICONES: Record<IconeMenu, LucideIcon> = {
  inicio: House, vendas: Briefcase, cadastro: Plus, agenda: CalendarDays, compras: ShoppingCart,
  financeiro: Wallet, chat: MessagesSquare, social: Heart, admin: Settings2, ajuda: CircleHelp,
};

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** O item é o "atual" quando o endereço (sem a pesquisa) bate; o mais específico vence. */
function ativo(pathname: string, href: string, todos: string[]) {
  const alvo = href.split('?')[0];
  if (alvo === '/') return pathname === '/';
  if (pathname !== alvo && !pathname.startsWith(alvo + '/')) return false;
  return !todos.some((o) => o !== alvo && o.length > alvo.length && (pathname === o || pathname.startsWith(o + '/')));
}

type Props = { categorias: CategoriaMenu[]; empresa: EmpresaAtual; nome: string; rotuloPerfil: string; acessoTotal: boolean };

/**
 * Menu lateral esquerdo (PC) com categorias que abrem submenu. No celular vira gaveta
 * (botão Menu da barra inferior ou do topo) e a barra inferior dá acesso rápido.
 */
export function MenuLateral({ categorias, empresa, nome, rotuloPerfil, acessoTotal }: Props) {
  const pathname = usePathname();
  const [gaveta, setGaveta] = useState(false);
  const [busca, setBusca] = useState('');
  const todosHrefs = useMemo(() => categorias.flatMap((c) => [c.href, ...c.itens.map((i) => i.href)]).filter(Boolean).map((h) => h!.split('?')[0]), [categorias]);
  const categoriaAtual = categorias.find((c) => c.itens.some((i) => ativo(pathname, i.href, todosHrefs)))?.id ?? null;
  const [abertas, setAbertas] = useState<string[]>(categoriaAtual ? [categoriaAtual] : []);

  // Ao navegar: fecha a gaveta e abre a categoria da tela atual.
  useEffect(() => {
    setGaveta(false);
    if (categoriaAtual) setAbertas((a) => (a.includes(categoriaAtual) ? a : [...a, categoriaAtual]));
  }, [pathname, categoriaAtual]);
  useEffect(() => {
    document.body.style.overflow = gaveta ? 'hidden' : '';
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setGaveta(false); };
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  }, [gaveta]);

  const termo = semAcento(busca.trim());
  const filtradas = termo
    ? categorias.flatMap((c) => {
        const itens = c.itens.filter((i) => semAcento(i.titulo).includes(termo));
        if (c.href && !c.itens.length) return semAcento(c.titulo).includes(termo) ? [c] : [];
        return itens.length ? [{ ...c, itens }] : [];
      })
    : categorias;

  function alternar(id: string) { setAbertas((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id])); }

  const linha = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors hover:bg-muted active:scale-[0.99]';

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
          className="h-10 w-full rounded-xl border-0 bg-muted pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <nav className="-mx-1 flex-1 space-y-0.5 overflow-y-auto px-1" aria-label="Menu principal">
        {filtradas.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">Nada encontrado.</p>}
        {filtradas.map((c) => {
          const Icone = ICONES[c.icone];
          if (c.href && !c.itens.length) {
            const on = ativo(pathname, c.href, todosHrefs);
            return (
              <Link key={c.id} href={c.href} aria-current={on ? 'page' : undefined} className={cn(linha, on && 'bg-accent text-accent-foreground')}>
                <Icone className={cn('size-5 shrink-0', on && 'text-[var(--marca-1)]')} aria-hidden /> {c.titulo}
              </Link>
            );
          }
          const aberta = !!termo || abertas.includes(c.id);
          const daCategoria = c.id === categoriaAtual;
          return (
            <div key={c.id}>
              <button type="button" onClick={() => alternar(c.id)} aria-expanded={aberta} className={cn(linha, daCategoria && 'bg-accent text-accent-foreground')}>
                <Icone className={cn('size-5 shrink-0', daCategoria && 'text-[var(--marca-1)]')} aria-hidden />
                <span className="flex-1 text-left">{c.titulo}</span>
                {aberta ? <ChevronDown className="size-4 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
              </button>
              {aberta && (
                <ul className="ml-[1.65rem] mt-0.5 space-y-0.5 border-l-2 border-border pl-2.5">
                  {c.itens.map((i) => {
                    // Itens que apontam para a mesma tela (ex.: Novo serviço/Novo produto): só um fica marcado.
                    const base = (h: string) => h.split('?')[0];
                    const mesma = c.itens.filter((o) => base(o.href) === base(i.href));
                    const marcado = mesma.find((o) => !o.href.includes('?')) ?? mesma[0];
                    const on = marcado === i && ativo(pathname, i.href, todosHrefs);
                    return (
                      <li key={i.titulo}>
                        {i.novaAba ? (
                          <a href={i.href} target="_blank" rel="noopener noreferrer"
                            className="flex min-h-10 items-center rounded-lg px-3 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                            {i.titulo}
                          </a>
                        ) : (
                        <Link href={i.href} aria-current={on ? 'page' : undefined}
                          className={cn('flex min-h-10 items-center rounded-lg px-3 text-[13px] transition-colors', on ? 'faixa-marca font-semibold text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                          {i.titulo}
                        </Link>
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
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r bg-card print:hidden lg:block">{conteudo}</aside>

      {/* Celular: gaveta */}
      {gaveta && (
        <div className="fixed inset-0 z-[55] lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Fechar menu" className="absolute inset-0 bg-black/50" onClick={() => setGaveta(false)} />
          <div className="entrar absolute inset-y-0 left-0 w-[85%] max-w-80 bg-card pt-[env(safe-area-inset-top)] shadow-2xl">{conteudo}</div>
        </div>
      )}

      {/* Celular: barra inferior */}
      <nav aria-label="Atalhos" className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(4.5rem+env(safe-area-inset-bottom))] items-start justify-around border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl print:hidden lg:hidden">
        {rapidos.map((c) => {
          const Icone = ICONES[c.icone];
          const on = c.id === 'inicio' ? pathname === '/' : c.id === categoriaAtual || (c.href ? ativo(pathname, c.href, todosHrefs) : false);
          const destino = c.href ?? c.itens[0]?.href ?? '/';
          return (
            <Link key={c.id} href={destino} aria-current={on ? 'page' : undefined}
              className={cn('flex h-[4.5rem] min-w-16 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium', on ? 'text-[var(--marca-1)]' : 'text-muted-foreground')}>
              <Icone className="size-6" aria-hidden /> {c.titulo}
            </Link>
          );
        })}
        <button type="button" onClick={() => setGaveta(true)} aria-label="Abrir o menu completo"
          className="flex h-[4.5rem] min-w-16 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground">
          <Menu className="size-6" aria-hidden /> Menu
        </button>
      </nav>
    </>
  );
}
