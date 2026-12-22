'use client';
import { MULTIEMPRESA_ATIVA } from '@/lib/multiempresa';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, House, LogOut } from 'lucide-react';
import { limparAoSair } from '@/lib/empresa-offline';
import { MarcaEmpresa } from '@/components/marca-empresa';
import { SeletorEmpresa } from '@/components/seletor-empresa';
import type { EmpresaAtual, EmpresaResumo } from '@/lib/sessao-tipos';
import { BotaoTema, SeletorTema } from '@/components/tema';
import { api } from '@/lib/cliente';
import { cn } from '@/lib/utils';
import { NOMES_PERFIL, type Perfil } from '@/lib/perfis';

type Props = { nome: string; perfil: Perfil };
type PropsTopo = Props & { empresa: EmpresaAtual; empresas: EmpresaResumo[] };

/**
 * Barra fixa no topo (Gabriel, 28/11/2026): sem menu de módulos (o acesso é pelos cards da tela inicial);
 * só Voltar, Início (sempre leva aos cards), a logo, o sol/lua do tema e o menu do usuário (tema e sair).
 */
export function BarraTopo({ nome, perfil, empresa, empresas }: PropsTopo) {
  const router = useRouter();
  const naInicial = usePathname() === '/';
  // No celular o seletor já mostra o nome da empresa e ocupa o lugar da logo.
  const comSeletor = MULTIEMPRESA_ATIVA && (perfil === 'ADMIN' || perfil === 'GERENTE') && empresas.length > 1;

  function voltar() {
    // Sem página anterior nesta aba (link aberto direto): volta para o início.
    if (window.history.length > 1) router.back();
    else router.push('/');
  }

  const botao = 'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border bg-card px-2.5 text-sm font-semibold shadow-sm transition-colors hover:bg-muted sm:px-3.5';
  return (
    <header className="sticky top-0 z-30 bg-background/90 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-1 px-2 sm:gap-2 sm:px-6">
        <button type="button" onClick={voltar} className={botao} aria-label="Voltar para a tela anterior">
          <ArrowLeft className="size-5" aria-hidden />
          <span className="hidden min-[440px]:inline">Voltar</span>
        </button>
        <Link
          href="/"
          className={cn(botao, naInicial && 'border-[color:var(--marca-1)]/45 bg-[color-mix(in_srgb,var(--marca-1)_12%,var(--card))] hover:bg-[color-mix(in_srgb,var(--marca-1)_16%,var(--card))]')}
          aria-current={naInicial ? 'page' : undefined}
        >
          <House className="size-5" aria-hidden />
          <span className="hidden min-[440px]:inline">Início</span>
        </Link>
        <Link href="/" aria-label={`${empresa.nome}, início`} className={cn('mx-auto flex h-10 min-w-0 shrink items-center overflow-hidden sm:h-10', comSeletor && 'max-sm:hidden', 'lg:hidden')}>
          <MarcaEmpresa empresa={empresa} />
        </Link>
        {comSeletor && <SeletorEmpresa atualId={empresa.id} empresas={empresas} />}
        <BotaoTema />
        <MenuUsuario nome={nome} perfil={perfil} />
      </div>
    </header>
  );
}

function iniciais(nome: string) {
  const p = nome.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

function MenuUsuario({ nome, perfil }: Props) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', fora); document.removeEventListener('keydown', esc); };
  }, [aberto]);

  async function sair() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await limparAoSair().catch(() => {});
    router.replace('/login');
    router.refresh();
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        aria-haspopup="menu"
        aria-label="Menu do usuário: tema e sair"
        className="flex shrink-0 items-center gap-2 rounded-full border bg-card p-0.5 shadow-sm transition-colors hover:bg-muted sm:pr-3"
      >
        <span className="faixa-marca flex size-9 items-center justify-center rounded-full text-sm font-bold shadow-marca">
          {iniciais(nome)}
        </span>
        <span className="hidden max-w-32 truncate text-sm font-medium lg:inline">{nome.split(' ')[0]}</span>
      </button>
      {aberto && (
        <div data-sl="menu" role="menu" className="absolute right-0 top-full z-40 mt-2 w-72 rounded-xl border bg-card p-3 text-card-foreground shadow-marca">
          <div className="mb-3 px-1">
            <p className="truncate font-semibold">{nome}</p>
            <p className="text-xs text-muted-foreground">{NOMES_PERFIL[perfil]}</p>
          </div>
          <p className="mb-1.5 px-1 text-xs font-medium text-muted-foreground">Tema</p>
          <SeletorTema />
          <button
            type="button"
            role="menuitem"
            onClick={sair}
            className="mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
          >
            <LogOut className="size-4" aria-hidden /> Sair
          </button>
        </div>
      )}
    </div>
  );
}
