'use client';
import * as React from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Uma ação do menu "Mais": ou abre um link (`href`) ou executa `onClick`. */
export type ItemMais = { rotulo: React.ReactNode; onClick?: () => void; href?: string; perigo?: boolean; ativo?: boolean; ocultar?: boolean };

/**
 * Botão "Mais" para as ações SECUNDÁRIAS de uma tela (Ver. 0.0.164): a ação principal fica sempre à vista e o resto
 * fica atrás deste menu, para o topo não encher de botões. Só layout: cada item chama a mesma ação de antes.
 * Fecha ao escolher, ao tocar fora e com Esc. Alvos de toque de 40 px.
 */
export function MenuMais({ itens, rotulo = 'Mais', tamanho = 'default', className, ativo }: { itens: ItemMais[]; rotulo?: React.ReactNode; tamanho?: 'default' | 'sm'; className?: string; ativo?: boolean }) {
  const [aberto, setAberto] = React.useState(false);
  const raiz = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!aberto) return;
    const fora = (e: Event) => { if (!raiz.current?.contains(e.target as Node)) setAberto(false); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('pointerdown', fora); document.removeEventListener('keydown', tecla); };
  }, [aberto]);
  const visiveis = itens.filter((i) => !i.ocultar);
  if (visiveis.length === 0) return null;
  const itemCls = (i: ItemMais) => cn('flex min-h-10 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', i.perigo && 'text-destructive', i.ativo && 'font-semibold');
  return (
    <div ref={raiz} className={cn('relative inline-block', className)}>
      <button type="button" aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}
        className={cn('inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border bg-card text-sm font-semibold shadow-sm transition-all hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          tamanho === 'sm' ? 'h-8 px-3 max-sm:h-10' : 'h-10 px-4', ativo && 'border-primary bg-primary text-primary-foreground hover:bg-primary/90')}>
        {rotulo}<ChevronDown className="size-4" aria-hidden />
      </button>
      {aberto && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 min-w-52 max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-1 text-card-foreground shadow-xl">
          {visiveis.map((i, n) => i.href ? (
            <Link key={n} role="menuitem" href={i.href} className={itemCls(i)} onClick={() => setAberto(false)}>{i.rotulo}</Link>
          ) : (
            <button key={n} type="button" role="menuitem" className={itemCls(i)} onClick={() => { setAberto(false); i.onClick?.(); }}>{i.rotulo}</button>
          ))}
        </div>
      )}
    </div>
  );
}
