'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Maximize2, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NOMES_PERFIL } from '@/lib/perfis';
import { IconeConversa, legendaPessoa, ListaConversas, Painel, type Conversas, type EventoChat, type Item } from '@/app/(app)/chat/pecas';

/**
 * Janelinha do balão do chat (Gabriel, 09/12/2026). No computador fica no canto inferior direito; no celular sobe de baixo como
 * uma folha que não cobre a tela toda. Mostra a lista (com fixadas) ou a conversa aberta, ao vivo, sem sair da tela atual.
 */
export function JanelaBalao({ dados, conversa, ouvintes, onConversa, onFechar, onLida, onMudou }: {
  dados: Conversas; conversa: string | null; ouvintes: Set<(e: EventoChat) => void>;
  onConversa: (id: string | null) => void; onFechar: () => void; onLida: (conversa: string) => Promise<void>; onMudou: () => void;
}) {
  const [busca, setBusca] = useState('');
  const [aba, setAba] = useState<'todas' | 'naoLidas'>('todas');
  const itens: Item[] = useMemo(() => [...dados.canais, ...dados.pessoas], [dados]);
  const item = conversa ? itens.find((i) => i.id === conversa) ?? null : null;
  const termo = busca.trim().toLowerCase();
  const visiveis = itens.filter((i) => (!termo || i.nome.toLowerCase().includes(termo)) && (aba === 'todas' || i.naoLidas > 0));

  // No iPhone o teclado esconde o fim da folha: acompanha a área realmente visível.
  const [vis, setVis] = useState<{ abaixo: number; altura: number } | null>(null);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const medir = () => setVis({ abaixo: Math.max(0, window.innerHeight - v.height - v.offsetTop), altura: v.height });
    medir();
    v.addEventListener('resize', medir); v.addEventListener('scroll', medir);
    return () => { v.removeEventListener('resize', medir); v.removeEventListener('scroll', medir); };
  }, []);
  const tecladoAberto = !!vis && vis.abaixo > 80;

  return (
    <section
      data-sl="folha" role="dialog" aria-label="Chat interno"
      style={vis && tecladoAberto ? { bottom: vis.abaixo, height: Math.min(vis.altura - 8, 560) } : undefined}
      className={cn(
        'fixed z-50 flex flex-col overflow-hidden border bg-card text-card-foreground shadow-2xl',
        'inset-x-0 bottom-0 h-[68dvh] rounded-t-2xl pb-[env(safe-area-inset-bottom)]',
        'md:inset-x-auto md:bottom-20 md:right-4 md:h-[min(34rem,calc(100dvh-6.5rem))] md:w-[24rem] md:rounded-2xl md:pb-0',
      )}
    >
      <div className="mx-auto mt-1.5 h-1 w-10 shrink-0 rounded-full bg-border md:hidden" aria-hidden />
      {item ? (
        <Painel key={item.id} item={item} dados={dados} ouvintes={ouvintes} onLida={onLida} onEnviada={onMudou}
          onVerRespostas={() => { /* a conversa em fio abre no chat completo */ }}
          cabecalho={
            <header className="flex items-center gap-2 border-b bg-primary/10 px-2 py-2">
              <button type="button" onClick={() => { onConversa(null); onMudou(); }} className="inline-flex size-9 items-center justify-center rounded-full hover:bg-muted" aria-label="Voltar para a lista"><ArrowLeft className="size-5" aria-hidden /></button>
              <IconeConversa item={item} tamanho={32} />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold leading-tight">{item.nome}</h2>
                <p className="truncate text-[11px] text-muted-foreground">{item.tipo === 'pessoa' ? `${legendaPessoa(item)} · ${item.online ? 'online' : 'offline'}` : item.descricao}</p>
              </div>
              <Link href={`/chat?abrir=${encodeURIComponent(item.id)}`} onClick={onFechar} className="inline-flex size-9 items-center justify-center rounded-full hover:bg-muted" aria-label="Abrir no chat completo" title="Abrir no chat completo"><Maximize2 className="size-4" aria-hidden /></Link>
              <button type="button" onClick={onFechar} className="inline-flex size-9 items-center justify-center rounded-full hover:bg-muted" aria-label="Fechar chat"><X className="size-5" aria-hidden /></button>
            </header>
          } />
      ) : (
        <>
          <header className="flex items-center gap-2 border-b bg-primary/10 px-3 py-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold leading-tight">Chat interno</h2>
              <p className="truncate text-[11px] text-muted-foreground">{dados.eu.nome} · {NOMES_PERFIL[dados.eu.perfil]}</p>
            </div>
            <Link href="/chat" onClick={onFechar} className="inline-flex size-9 items-center justify-center rounded-full hover:bg-muted" aria-label="Abrir no chat completo" title="Abrir no chat completo"><Maximize2 className="size-4" aria-hidden /></Link>
            <button type="button" onClick={onFechar} className="inline-flex size-9 items-center justify-center rounded-full hover:bg-muted" aria-label="Fechar chat"><X className="size-5" aria-hidden /></button>
          </header>
          <div className="space-y-2 border-b p-2.5">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar conversa" aria-label="Buscar conversa" className="h-10 w-full rounded-full border border-input bg-background pl-8 pr-3 text-sm" />
            </div>
            <div className="flex gap-1.5 text-xs">
              {([['todas', 'Todas'], ['naoLidas', 'Não lidas']] as const).map(([k, nome]) => (
                <button key={k} type="button" aria-pressed={aba === k} onClick={() => setAba(k)}
                  className={cn('rounded-full border px-3 py-1.5 font-medium', aba === k ? 'border-primary bg-primary/10' : 'text-muted-foreground hover:bg-muted')}>{nome}</button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ListaConversas itens={visiveis} marcada={() => false} compacta onAbrir={(id) => onConversa(id)} onMudou={onMudou} />
          </div>
        </>
      )}
    </section>
  );
}
