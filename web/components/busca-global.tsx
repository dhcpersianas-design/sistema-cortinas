'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileText, Package, Search, UserRound, X } from 'lucide-react';
import { api } from '@/lib/cliente';
import { cn } from '@/lib/utils';

type Resultado = { chave: string; grupo: 'Clientes' | 'Orçamentos' | 'Pedidos'; titulo: string; sub: string; href: string };
type Pode = { clientes: boolean; orcamentos: boolean; pedidos: boolean };

const reais = (n: number | string | null | undefined) => Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ICONE = { Clientes: UserRound, 'Orçamentos': FileText, Pedidos: Package } as const;

/**
 * Busca única do topo: cliente, orçamento e pedido. Usa só as listas que já existem (cada rota já filtra por empresa
 * e pelo cargo da conta); cada grupo só é consultado se a conta tem a permissão. No celular vira um ícone que abre o campo.
 */
export function BuscaGlobal({ pode }: { pode: Pode }) {
  const router = useRouter();
  const [aberta, setAberta] = useState(false); // campo visível no celular
  const [q, setQ] = useState('');
  const [lista, setLista] = useState<Resultado[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [foco, setFoco] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const raiz = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const termo = q.trim();

  useEffect(() => {
    if (termo.length < 2) { setLista([]); setCarregando(false); return; }
    let vivo = true;
    setCarregando(true);
    const t = setTimeout(async () => {
      const qs = encodeURIComponent(termo);
      const [c, o, p] = await Promise.all([
        pode.clientes ? api<{ clientes: { id: string; nomeCompleto: string; telefoneFormatado?: string | null; bairro?: string | null; cidade?: string | null }[] }>(`/api/clientes?q=${qs}&limite=5`).catch(() => null) : null,
        pode.orcamentos ? api<{ orcamentos: { id: string; codigo: string; clienteNome: string; total: number | string }[] }>(`/api/orcamentos?q=${qs}&situacao=TODOS&limite=5`).catch(() => null) : null,
        pode.pedidos ? api<{ pedidos: { id: string; numero: string; clienteNome: string; titulo?: string | null }[] }>(`/api/pedidos?q=${qs}&limite=5`).catch(() => null) : null,
      ]);
      if (!vivo) return;
      const r: Resultado[] = [
        ...(c?.clientes ?? []).map((x) => ({ chave: `c${x.id}`, grupo: 'Clientes' as const, titulo: x.nomeCompleto, sub: [x.telefoneFormatado, x.bairro ?? x.cidade].filter(Boolean).join(' · '), href: `/clientes?c=${x.id}` })),
        ...(o?.orcamentos ?? []).map((x) => ({ chave: `o${x.id}`, grupo: 'Orçamentos' as const, titulo: `${x.codigo} · ${x.clienteNome}`, sub: reais(x.total), href: `/orcamentos?o=${x.id}` })),
        ...(p?.pedidos ?? []).map((x) => ({ chave: `p${x.id}`, grupo: 'Pedidos' as const, titulo: `${x.numero} · ${x.clienteNome}`, sub: x.titulo ?? '', href: `/pedidos?p=${x.id}` })),
      ];
      setLista(r); setAtivo(0); setCarregando(false);
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [termo, pode.clientes, pode.orcamentos, pode.pedidos]);

  useEffect(() => {
    const fora = (e: PointerEvent) => { if (!raiz.current?.contains(e.target as Node)) { setFoco(false); setAberta(false); } };
    document.addEventListener('pointerdown', fora);
    return () => document.removeEventListener('pointerdown', fora);
  }, []);
  useEffect(() => { if (aberta) campo.current?.focus(); }, [aberta]);

  function ir(r: Resultado) {
    setFoco(false); setAberta(false); setQ(''); setLista([]);
    router.push(r.href);
  }
  function teclas(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { setFoco(false); setAberta(false); campo.current?.blur(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAtivo((a) => Math.min(a + 1, lista.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && lista[ativo]) { e.preventDefault(); ir(lista[ativo]!); }
  }

  if (!pode.clientes && !pode.orcamentos && !pode.pedidos) return null;
  const mostrar = foco && termo.length >= 2;
  const grupos = (['Clientes', 'Orçamentos', 'Pedidos'] as const).filter((g) => lista.some((r) => r.grupo === g));

  return (
    <div ref={raiz} className="contents">
      {/* Celular: ícone que abre o campo numa linha própria abaixo da barra */}
      <button type="button" onClick={() => { setAberta((a) => !a); setFoco(true); }} aria-label="Buscar cliente, orçamento ou pedido" aria-expanded={aberta}
        className="pointer-events-auto inline-flex size-10 shrink-0 items-center justify-center rounded-full border bg-card shadow-sm transition-colors hover:bg-muted sm:hidden">
        <Search className="size-5" aria-hidden />
      </button>
      <div className={cn('pointer-events-auto', aberta ? 'absolute inset-x-2 top-full z-40 -mt-1 block sm:static sm:mt-0' : 'hidden sm:block', 'sm:relative sm:w-64 sm:flex-none lg:w-[22rem]')}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input ref={campo} type="search" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFoco(true)} onKeyDown={teclas}
            placeholder="Buscar cliente, orçamento, pedido…" aria-label="Buscar cliente, orçamento ou pedido" autoComplete="off" role="combobox" aria-expanded={mostrar} aria-controls="busca-global-lista"
            className="h-10 w-full rounded-full border bg-card pl-10 pr-9 text-sm shadow-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 max-sm:shadow-marca [&::-webkit-search-cancel-button]:appearance-none" />
          {q && (
            <button type="button" onClick={() => { setQ(''); campo.current?.focus(); }} aria-label="Limpar busca" className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
        {mostrar && (
          <div id="busca-global-lista" role="listbox" className="absolute right-0 top-full z-40 mt-2 max-h-[70vh] w-full overflow-y-auto rounded-2xl border bg-card p-1.5 shadow-marca sm:w-[26rem]">
            {carregando && lista.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Buscando…</p>}
            {!carregando && lista.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Nada encontrado para “{termo}”.</p>}
            {grupos.map((g) => {
              const Icone = ICONE[g];
              return (
                <div key={g}>
                  <p className="px-3 pb-1 pt-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-foreground/60">{g}</p>
                  {lista.map((r, i) => r.grupo !== g ? null : (
                    <button key={r.chave} type="button" role="option" aria-selected={i === ativo} onMouseEnter={() => setAtivo(i)} onClick={() => ir(r)}
                      className={cn('flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left outline-none', i === ativo && 'bg-[color-mix(in_srgb,var(--marca-1)_12%,var(--card))]')}>
                      <span className="grid size-8 flex-none place-items-center rounded-lg bg-muted text-muted-foreground"><Icone className="size-4" aria-hidden /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{r.titulo}</span>
                        {r.sub && <span className="block truncate text-xs text-muted-foreground">{r.sub}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
