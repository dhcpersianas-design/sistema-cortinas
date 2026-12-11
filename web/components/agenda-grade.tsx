'use client';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * Grades da agenda única (Dia/Semana em horários e Mês). Só desenho: a tela da agenda monta os eventos,
 * calcula os alertas e decide o que acontece no clique.
 * Cores de identificação: Medição = rosa, Instalação = laranja, Reunião = roxo; concluído = verde, cancelado = cinza riscado.
 * Alertas: borda vermelha (atrasado/conflito), borda amarela (a conferir/aviso).
 */

export type TipoEvento = 'MEDICAO' | 'INSTALACAO' | 'REUNIAO';
export type Alerta = { nivel: 'perigo' | 'aviso'; texto: string };
export type EventoAgenda = {
  chave: string; tipo: TipoEvento; id: string; inicio: string; duracaoH: number; titulo: string; subtitulo: string;
  situacao: 'ABERTO' | 'CONCLUIDO' | 'CANCELADO'; situacaoNome: string; responsavel: string | null; alertas: Alerta[];
  /** Dados para a janela de detalhes (telefone, endereço, número, etc.). */
  extra: Record<string, string | null>;
};

export const NOME_TIPO: Record<TipoEvento, string> = { MEDICAO: 'Medição', INSTALACAO: 'Instalação', REUNIAO: 'Reunião' };
export const COR_TIPO: Record<TipoEvento, { bloco: string; ponto: string; pilula: string }> = {
  MEDICAO: { bloco: 'border-l-rose-500 bg-rose-500/15 text-rose-950 dark:text-rose-100', ponto: 'bg-rose-500', pilula: 'border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300' },
  INSTALACAO: { bloco: 'border-l-orange-500 bg-orange-500/15 text-orange-950 dark:text-orange-100', ponto: 'bg-orange-500', pilula: 'border-orange-500/60 bg-orange-500/10 text-orange-700 dark:text-orange-300' },
  REUNIAO: { bloco: 'border-l-violet-500 bg-violet-500/15 text-violet-950 dark:text-violet-100', ponto: 'bg-violet-500', pilula: 'border-violet-500/60 bg-violet-500/10 text-violet-700 dark:text-violet-300' },
};

export function classeBloco(e: EventoAgenda) {
  if (e.situacao === 'CANCELADO') return 'border-l-muted-foreground bg-muted text-muted-foreground line-through opacity-70';
  if (e.situacao === 'CONCLUIDO') return `${COR_TIPO[e.tipo].bloco} !border-l-emerald-500 opacity-80`;
  return COR_TIPO[e.tipo].bloco;
}
export function classeAlerta(e: EventoAgenda) {
  if (e.situacao !== 'ABERTO' || e.alertas.length === 0) return '';
  return e.alertas.some((a) => a.nivel === 'perigo') ? 'ring-2 ring-red-500' : 'ring-2 ring-amber-500';
}
const simbolo = (e: EventoAgenda) => (e.situacao === 'CONCLUIDO' ? '✓ ' : e.situacao === 'ABERTO' && e.alertas.length ? '⚠ ' : '');

const p2 = (n: number) => String(n).padStart(2, '0');
export const isoDia = (dt: Date) => `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
export const horaTxt = (v: string) => new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const horaDecimal = (v: string) => { const d = new Date(v); return d.getHours() + d.getMinutes() / 60; };
const nomeDia = (iso: string, fmt: 'curto' | 'longo') => {
  const d = new Date(`${iso}T12:00:00`);
  return fmt === 'curto'
    ? d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')
    : d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
};

const ALTURA_HORA = 48;

/** Distribui eventos que se sobrepõem lado a lado. */
function colunas(lista: EventoAgenda[]) {
  const ord = [...lista].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const resultado = new Map<string, { col: number; total: number }>();
  let grupo: { e: EventoAgenda; col: number }[] = [];
  let fimGrupo = -1;
  const fechar = () => { const total = Math.max(1, ...grupo.map((g) => g.col + 1)); grupo.forEach((g) => resultado.set(g.e.chave, { col: g.col, total })); grupo = []; };
  const fim = (e: EventoAgenda) => horaDecimal(e.inicio) + Math.max(e.duracaoH, 0.75);
  for (const e of ord) {
    const ini = horaDecimal(e.inicio);
    if (grupo.length && ini >= fimGrupo) { fechar(); fimGrupo = -1; }
    const ocupadas = new Set(grupo.filter((g) => fim(g.e) > ini).map((g) => g.col));
    let col = 0;
    while (ocupadas.has(col)) col++;
    grupo.push({ e, col });
    fimGrupo = Math.max(fimGrupo, fim(e));
  }
  if (grupo.length) fechar();
  return resultado;
}

export function GradeTempo({ dias, eventos, hoje, onAbrir, onDia }: {
  dias: string[]; eventos: EventoAgenda[]; hoje: string; onAbrir: (e: EventoAgenda) => void; onDia?: (iso: string) => void;
}) {
  const porDia = new Map<string, EventoAgenda[]>(dias.map((d) => [d, []]));
  for (const e of eventos) porDia.get(isoDia(new Date(e.inicio)))?.push(e);
  const todos = [...porDia.values()].flat();
  const ini = Math.min(7, ...todos.map((e) => Math.floor(horaDecimal(e.inicio))));
  const fim = Math.min(24, Math.max(19, ...todos.map((e) => Math.ceil(horaDecimal(e.inicio) + Math.max(e.duracaoH, 0.75)))));
  const horas = Array.from({ length: fim - ini }, (_, i) => ini + i);
  const unico = dias.length === 1;
  const agora = new Date();
  const posAgora = (agora.getHours() + agora.getMinutes() / 60 - ini) * ALTURA_HORA;
  const rolagem = useRef<HTMLDivElement>(null);
  // Semana no celular rola para o lado: deixa o dia de hoje visível.
  useEffect(() => {
    const el = rolagem.current;
    const i = dias.indexOf(hoje);
    if (el && i > 0 && el.scrollWidth > el.clientWidth) el.scrollLeft = Math.max(0, (i / dias.length) * el.scrollWidth - 60);
  }, [dias, hoje]);

  return (
    <div ref={rolagem} className="overflow-x-auto rounded-2xl border bg-card">
      <div style={{ minWidth: unico ? undefined : 760 }}>
        <div className="grid border-b" style={{ gridTemplateColumns: `3rem repeat(${dias.length}, minmax(0, 1fr))` }}>
          <div />
          {dias.map((d) => (
            <button key={d} type="button" onClick={() => onDia?.(d)} disabled={!onDia} className={cn('border-l px-1 py-2 text-center text-xs', d === hoje && 'bg-primary/10 font-semibold text-primary')}>
              <span className="block first-letter:uppercase">{unico ? nomeDia(d, 'longo') : nomeDia(d, 'curto')}</span>
              {!unico && <span className="block text-base font-semibold leading-tight">{Number(d.slice(8))}</span>}
            </button>
          ))}
        </div>
        <div className="grid" style={{ gridTemplateColumns: `3rem repeat(${dias.length}, minmax(0, 1fr))` }}>
          <div>{horas.map((h) => <div key={h} style={{ height: ALTURA_HORA }} className="pr-1 text-right text-[11px] text-muted-foreground"><span className="relative -top-2">{p2(h)}h</span></div>)}</div>
          {dias.map((d) => {
            const lista = porDia.get(d) ?? [];
            const pos = colunas(lista);
            return (
              <div key={d} className={cn('relative border-l', d === hoje && 'bg-primary/5')} style={{ height: horas.length * ALTURA_HORA }}>
                {horas.map((h) => <div key={h} style={{ height: ALTURA_HORA }} className="border-t border-border/60" />)}
                {d === hoje && posAgora > 0 && posAgora < horas.length * ALTURA_HORA && (
                  <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: posAgora }}><span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-red-500" /></div>
                )}
                {lista.map((e) => {
                  const p = pos.get(e.chave)!;
                  const topo = (horaDecimal(e.inicio) - ini) * ALTURA_HORA;
                  const alt = Math.max(e.duracaoH, 0.75) * ALTURA_HORA;
                  return (
                    <button key={e.chave} type="button" onClick={() => onAbrir(e)} title={`${horaTxt(e.inicio)} ${NOME_TIPO[e.tipo]} · ${e.titulo}`}
                      className={cn('absolute overflow-hidden rounded-md border-l-4 px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition-shadow hover:z-20 hover:shadow-md focus-visible:z-20', classeBloco(e), classeAlerta(e))}
                      style={{ top: topo + 1, height: alt - 2, left: `calc(${(p.col / p.total) * 100}% + 2px)`, width: `calc(${100 / p.total}% - 4px)` }}>
                      <span className="block font-semibold">{simbolo(e)}{horaTxt(e.inicio)} {e.titulo}</span>
                      {alt > 52 && <span className="block truncate opacity-80">{NOME_TIPO[e.tipo]} · {e.subtitulo}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function GradeMes({ dias, mesAtual, eventos, hoje, onAbrir, onDia }: {
  dias: string[]; mesAtual: number; eventos: EventoAgenda[]; hoje: string; onAbrir: (e: EventoAgenda) => void; onDia: (iso: string) => void;
}) {
  const porDia = new Map<string, EventoAgenda[]>();
  for (const e of eventos) { const k = isoDia(new Date(e.inicio)); porDia.set(k, [...(porDia.get(k) ?? []), e]); }
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="grid grid-cols-7 border-b text-center text-xs font-semibold text-muted-foreground">
        {dias.slice(0, 7).map((d) => <div key={d} className="py-2 capitalize">{nomeDia(d, 'curto')}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {dias.map((d) => {
          const lista = (porDia.get(d) ?? []).sort((a, b) => a.inicio.localeCompare(b.inicio));
          const fora = Number(d.slice(5, 7)) - 1 !== mesAtual;
          const perigo = lista.some((e) => e.situacao === 'ABERTO' && e.alertas.some((a) => a.nivel === 'perigo'));
          return (
            <div key={d} className={cn('min-h-[5.5rem] border-b border-l p-1 sm:min-h-28', fora && 'bg-muted/40 text-muted-foreground', d === hoje && 'bg-primary/10')}>
              <button type="button" onClick={() => onDia(d)} className={cn('mb-1 flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold hover:bg-muted', d === hoje && 'bg-primary text-primary-foreground hover:bg-primary')}>
                {Number(d.slice(8))}{perigo && <span className="ml-0.5 text-red-500">●</span>}
              </button>
              {/* Celular: bolinhas coloridas; telas maiores: faixas com a hora. */}
              <div className="flex flex-wrap gap-1 sm:hidden">
                {lista.slice(0, 6).map((e) => <button key={e.chave} type="button" aria-label={`${horaTxt(e.inicio)} ${e.titulo}`} onClick={() => onDia(d)} className={cn('h-2.5 w-2.5 rounded-full', e.situacao === 'CANCELADO' ? 'bg-muted-foreground/50' : COR_TIPO[e.tipo].ponto)} />)}
              </div>
              <div className="hidden space-y-0.5 sm:block">
                {lista.slice(0, 3).map((e) => (
                  <button key={e.chave} type="button" onClick={() => onAbrir(e)} className={cn('block w-full truncate rounded border-l-4 px-1 py-0.5 text-left text-[11px]', classeBloco(e), classeAlerta(e))}>
                    {simbolo(e)}{horaTxt(e.inicio)} {e.titulo}
                  </button>
                ))}
                {lista.length > 3 && <button type="button" onClick={() => onDia(d)} className="text-[11px] font-semibold text-primary hover:underline">+{lista.length - 3} mais</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
