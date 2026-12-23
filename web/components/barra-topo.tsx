'use client';
import { MULTIEMPRESA_ATIVA } from '@/lib/multiempresa';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, House, LogOut } from 'lucide-react';
import { limparAoSair } from '@/lib/empresa-offline';
import { avisarEscopoSW } from '@/components/escopo-offline';
import { MarcaEmpresa } from '@/components/marca-empresa';
import { SeletorEmpresa } from '@/components/seletor-empresa';
import type { EmpresaAtual, EmpresaResumo } from '@/lib/sessao-tipos';
import { BotaoTema, SeletorTema } from '@/components/tema';
import { BuscaGlobal } from '@/components/busca-global';
import { api } from '@/lib/cliente';
import { cn } from '@/lib/utils';
import { NOMES_PERFIL, type Perfil } from '@/lib/perfis';

type Props = { nome: string; perfil: Perfil };
type PropsTopo = Props & { empresa: EmpresaAtual; empresas: EmpresaResumo[]; busca: { clientes: boolean; orcamentos: boolean; pedidos: boolean } };

/**
 * Barra fixa no topo (Gabriel, 28/11/2026): sem menu de módulos (o acesso é pelos cards da tela inicial);
 * só Voltar, Início (sempre leva aos cards), a logo, o sol/lua do tema e o menu do usuário (tema e sair).
 */
export function BarraTopo({ nome, perfil, empresa, empresas, busca }: PropsTopo) {
  const router = useRouter();
  const naInicial = usePathname() === '/';
  // No topo da página a barra é transparente (o brilho do fundo passa direto); ao rolar ganha um véu que some para baixo.
  const [rolou, setRolou] = useState(false);
  useEffect(() => {
    const ler = () => setRolou(window.scrollY > 8);
    ler();
    window.addEventListener('scroll', ler, { passive: true });
    return () => window.removeEventListener('scroll', ler);
  }, []);
  // No celular o seletor já mostra o nome da empresa e ocupa o lugar da logo.
  const comSeletor = MULTIEMPRESA_ATIVA && (perfil === 'ADMIN' || perfil === 'GERENTE') && empresas.length > 1;

  function voltar() {
    // Sem página anterior nesta aba (link aberto direto): volta para o início.
    if (window.history.length > 1) router.back();
    else router.push('/');
  }

  const botao = 'pointer-events-auto inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border bg-card px-2.5 text-sm font-semibold shadow-sm transition-colors hover:bg-muted sm:px-3.5';
  return (
    // Sem fundo próprio: o brilho fixo do fundo passa por trás e não aparece emenda; só os botões (todos com fundo) pegam o toque.
    <header data-rolou={rolou} className="pointer-events-none sticky top-0 z-30 pt-[env(safe-area-inset-top)] before:pointer-events-none before:absolute before:inset-x-0 before:-bottom-5 before:top-0 before:-z-10 before:bg-[linear-gradient(to_bottom,var(--background)_62%,transparent)] before:opacity-0 before:transition-opacity before:duration-200 data-[rolou=true]:before:opacity-100">
      <div className="pointer-events-none relative mx-auto flex h-16 max-w-6xl items-center gap-1 px-2 sm:gap-2 sm:px-6">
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
        <Link href="/" aria-label={`${empresa.nome}, início`} className={cn('pointer-events-auto mx-auto flex h-10 min-w-0 shrink items-center overflow-hidden sm:h-10', comSeletor && 'max-sm:hidden', 'lg:hidden')}>
          <MarcaEmpresa empresa={empresa} />
        </Link>
        <span className="flex-1 max-lg:hidden" aria-hidden />
        {comSeletor && <span className="pointer-events-auto"><SeletorEmpresa atualId={empresa.id} empresas={empresas} /></span>}
        <BuscaGlobal pode={busca} />
        <span className="pointer-events-auto flex"><BotaoTema /></span>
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
    await avisarEscopoSW(null);
    router.replace('/login');
    router.refresh();
  }

  return (
    <div ref={ref} className="pointer-events-auto relative">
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
