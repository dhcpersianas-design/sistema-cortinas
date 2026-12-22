'use client';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * Grades da agenda única (Dia/Semana em horários e Mês). Só desenho: a tela da agenda monta os eventos,
 * calcula os alertas e decide o que acontece no clique.
 * Visual sóbrio: cartão claro com faixa lateral na cor do tipo (Medição = rosa, Instalação = laranja, Reunião = roxo),
 * texto sempre na cor normal do tema (bom contraste no claro e no escuro). Concluído = ✓, cancelado = tracejado e riscado,
 * alerta = selo discreto no canto (vermelho: atrasado/conflito; âmbar: atenção).
 */

export type TipoEvento = 'MEDICAO' | 'INSTALACAO' | 'REUNIAO' | 'TERCEIRIZADO';
export type Alerta = { nivel: 'perigo' | 'aviso'; texto: string };
export type EventoAgenda = {
  chave: string; tipo: TipoEvento; id: string; inicio: string; duracaoH: number; titulo: string; subtitulo: string;
  situacao: 'ABERTO' | 'CONCLUIDO' | 'CANCELADO'; situacaoNome: string; responsavel: string | null; alertas: Alerta[];
  /** Dados para a janela de detalhes (telefone, endereço, número, etc.). */
  extra: Record<string, string | null>;
  /** Serviço terceirizado sem hora: aparece na faixa "Sem hora definida" do dia (nunca some). `inicio` = começo do dia. */
  semHora?: boolean;
};

export const NOME_TIPO: Record<TipoEvento, string> = { MEDICAO: 'Medição', INSTALACAO: 'Instalação', REUNIAO: 'Reunião', TERCEIRIZADO: 'Serviço terceirizado' };
/** `bloco` = cartão tingido na cor do tipo (Obsidiana, 0.0.175); as cores por tipo continuam as mesmas. */
export const COR_TIPO: Record<TipoEvento, { faixa: string; ponto: string; pilula: string; bloco: string }> = {
  MEDICAO: { faixa: 'border-l-rose-500', ponto: 'bg-rose-500', pilula: 'border-rose-500/40 text-rose-700 dark:text-rose-300', bloco: 'bg-rose-500/[0.13] text-rose-950 hover:bg-rose-500/[0.2] dark:bg-rose-400/[0.16] dark:text-rose-50 dark:hover:bg-rose-400/[0.24]' },
  INSTALACAO: { faixa: 'border-l-orange-500', ponto: 'bg-orange-500', pilula: 'border-orange-500/40 text-orange-700 dark:text-orange-300', bloco: 'bg-orange-500/[0.13] text-orange-950 hover:bg-orange-500/[0.2] dark:bg-orange-400/[0.16] dark:text-orange-50 dark:hover:bg-orange-400/[0.24]' },
  REUNIAO: { faixa: 'border-l-violet-500', ponto: 'bg-violet-500', pilula: 'border-violet-500/40 text-violet-700 dark:text-violet-300', bloco: 'bg-violet-500/[0.13] text-violet-950 hover:bg-violet-500/[0.2] dark:bg-violet-400/[0.16] dark:text-violet-50 dark:hover:bg-violet-400/[0.24]' },
  TERCEIRIZADO: { faixa: 'border-l-teal-500', ponto: 'bg-teal-500', pilula: 'border-teal-500/40 text-teal-700 dark:text-teal-300', bloco: 'bg-teal-500/[0.13] text-teal-950 hover:bg-teal-500/[0.2] dark:bg-teal-400/[0.16] dark:text-teal-50 dark:hover:bg-teal-400/[0.24]' },
};

/** Maior gravidade entre os alertas abertos do evento (ou null). */
export function nivelAlerta(e: EventoAgenda): 'perigo' | 'aviso' | null {
  if (e.situacao !== 'ABERTO' || e.alertas.length === 0) return null;
  return e.alertas.some((a) => a.nivel === 'perigo') ? 'perigo' : 'aviso';
}

export function classeBloco(e: EventoAgenda) {
  if (e.situacao === 'CANCELADO') return 'border-dashed border-border bg-muted/40 text-muted-foreground line-through';
  return cn('border-transparent', COR_TIPO[e.tipo].bloco, e.situacao === 'CONCLUIDO' && 'opacity-70');
}
function Selo({ e }: { e: EventoAgenda }) {
  const n = nivelAlerta(e);
  if (e.situacao === 'CONCLUIDO') return <span aria-label="concluído" className="shrink-0 text-emerald-600 dark:text-emerald-400">✓</span>;
  if (!n) return null;
  return <span aria-label="alerta" className={cn('inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold leading-none text-white', n === 'perigo' ? 'bg-red-600' : 'bg-amber-500')}>!</span>;
}

const p2 = (n: number) => String(n).padStart(2, '0');
export const isoDia = (dt: Date) => `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
export const horaTxt = (v: string) => new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
/** Hora do evento para exibir; serviço sem hora mostra "Sem hora". */
export const horaEvento = (e: EventoAgenda) => (e.semHora ? 'Sem hora' : horaTxt(e.inicio));
const horaDecimal = (v: string) => { const d = new Date(v); return d.getHours() + d.getMinutes() / 60; };
const nomeDia = (iso: string, fmt: 'curto' | 'longo') => {
  const d = new Date(`${iso}T12:00:00`);
  return fmt === 'curto'
    ? d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')
    : d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
};

const ALTURA_HORA = 56;
const GUTTER = '3.25rem';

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

// Só visual: sábado e domingo ganham rótulo laranja em negrito e fundo leve na coluna inteira.
function ehFimDeSemana(iso: string) { const w = new Date(`${iso}T12:00:00`).getDay(); return w === 0 || w === 6; }
const FDS_FUNDO = 'bg-muted/40';
const FDS_TEXTO = 'font-bold text-foreground';

export function GradeTempo({ dias, eventos, hoje, onAbrir, onDia }: {
  dias: string[]; eventos: EventoAgenda[]; hoje: string; onAbrir: (e: EventoAgenda) => void; onDia?: (iso: string) => void;
}) {
  const porDia = new Map<string, EventoAgenda[]>(dias.map((d) => [d, []]));
  const semHora = new Map<string, EventoAgenda[]>(dias.map((d) => [d, []]));
  for (const e of eventos) (e.semHora ? semHora : porDia).get(isoDia(new Date(e.inicio)))?.push(e);
  const temFaixa = [...semHora.values()].some((l) => l.length > 0);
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
  const colunasCss = `${GUTTER} repeat(${dias.length}, minmax(0, 1fr))`;

  return (
    <div ref={rolagem} className="overflow-x-auto rounded-3xl border bg-card shadow-[var(--sombra-forte)]">
      <div style={{ minWidth: unico ? undefined : 780 }}>
        <div className="grid border-b" style={{ gridTemplateColumns: colunasCss }}>
          <div />
          {dias.map((d) => {
            const eHoje = d === hoje;
            return (
              <button key={d} type="button" onClick={() => onDia?.(d)} disabled={!onDia}
                className={cn('flex flex-col items-center gap-0.5 border-l py-2.5 text-xs transition-colors', onDia && 'hover:bg-muted/60', ehFimDeSemana(d) && FDS_FUNDO)}>
                <span className={cn('text-[10px] font-bold uppercase tracking-[0.14em]', ehFimDeSemana(d) ? FDS_TEXTO : eHoje ? 'text-foreground' : 'text-muted-foreground')}>
                  {unico ? nomeDia(d, 'longo') : nomeDia(d, 'curto')}
                </span>
                {!unico && (
                  <span className={cn('flex h-8 w-8 items-center justify-center rounded-full font-titulo text-base font-bold', eHoje ? 'btn-marca' : 'text-foreground')}>
                    {Number(d.slice(8))}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {temFaixa && (
          <div className="grid border-b bg-muted/20" style={{ gridTemplateColumns: colunasCss }} aria-label="Sem hora definida">
            <div className="pr-2 pt-1.5 text-right text-[10px] leading-tight text-muted-foreground">Sem hora</div>
            {dias.map((d) => (
              <div key={d} className={cn('flex min-w-0 flex-col gap-1 border-l p-1', ehFimDeSemana(d) && FDS_FUNDO)}>
                {(semHora.get(d) ?? []).map((e) => (
                  <button key={e.chave} type="button" onClick={() => onAbrir(e)} title={`Sem hora definida · ${NOME_TIPO[e.tipo]} · ${e.titulo}`}
                    className={cn('relative flex min-w-0 items-center gap-1 overflow-hidden rounded-md border py-1 pl-3 pr-1.5 text-left text-xs', classeBloco(e))}>
                    <span aria-hidden className={cn('absolute inset-y-1 left-1 w-[3px] rounded-full', e.situacao === 'CANCELADO' ? 'bg-muted-foreground/40' : COR_TIPO[e.tipo].ponto)} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{e.titulo}</span><Selo e={e} />
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="grid" style={{ gridTemplateColumns: colunasCss }}>
          <div className="relative">
            {horas.map((h) => (
              <div key={h} style={{ height: ALTURA_HORA }} className="pr-2 pt-1 text-right text-[11px] tabular-nums text-muted-foreground">{p2(h)}:00</div>
            ))}
          </div>
          {dias.map((d) => {
            const lista = porDia.get(d) ?? [];
            const pos = colunas(lista);
            return (
              <div key={d} className={cn('relative border-l', ehFimDeSemana(d) && FDS_FUNDO, d === hoje && 'bg-[color-mix(in_srgb,var(--marca-1)_6%,transparent)]')} style={{ height: horas.length * ALTURA_HORA }}>
                {horas.map((h) => <div key={h} style={{ height: ALTURA_HORA }} className="border-t border-border/70" />)}
                {d === hoje && posAgora > 0 && posAgora < horas.length * ALTURA_HORA && (
                  <div className="pointer-events-none absolute inset-x-0 z-10 border-t border-red-500" style={{ top: posAgora }}>
                    <span className="absolute -left-1 -top-[4px] h-2 w-2 rounded-full bg-red-500" />
                  </div>
                )}
                {lista.map((e) => {
                  const p = pos.get(e.chave)!;
                  const topo = (horaDecimal(e.inicio) - ini) * ALTURA_HORA;
                  const alt = Math.max(e.duracaoH, 0.75) * ALTURA_HORA;
                  const cascata = p.total > 1 && !unico; // semana: sobrepostos em cascata (lado a lado ficaria ilegível)
                  const estreito = false;
                  return (
                    <button key={e.chave} type="button" onClick={() => onAbrir(e)} title={`${horaTxt(e.inicio)} ${NOME_TIPO[e.tipo]} · ${e.titulo}`}
                      className={cn('absolute flex flex-col gap-0.5 overflow-hidden rounded-xl border py-1.5 pl-3.5 pr-2 text-left text-xs leading-tight transition-colors duration-150 hover:z-20 focus-visible:z-20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', classeBloco(e))}
                      style={cascata
                        ? { top: topo + 2, height: alt - 4, left: p.col * 16 + 3, width: `calc(100% - ${p.col * 16 + 6}px)`, zIndex: p.col + 1 }
                        : { top: topo + 2, height: alt - 4, left: `calc(${(p.col / p.total) * 100}% + 3px)`, width: `calc(${100 / p.total}% - 6px)` }}>
                      <span aria-hidden className={cn('absolute inset-y-1.5 left-1.5 w-[3px] rounded-full', e.situacao === 'CANCELADO' ? 'bg-muted-foreground/40' : COR_TIPO[e.tipo].ponto)} />
                      <span className="flex items-center gap-1">
                        <span className="min-w-0 flex-1 truncate font-semibold">{e.titulo}</span>
                        <Selo e={e} />
                      </span>
                      <span className="truncate text-[11px] opacity-70">{horaTxt(e.inicio)}{estreito ? '' : ` · ${NOME_TIPO[e.tipo]}`}</span>
                      {alt > 64 && !estreito && <span className="truncate text-[11px] opacity-70">{e.subtitulo}</span>}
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
    <div className="overflow-hidden rounded-3xl border bg-card shadow-[var(--sombra-forte)]">
      <div className="grid grid-cols-7 border-b text-center text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {dias.slice(0, 7).map((d) => <div key={d} className={cn('py-2.5', ehFimDeSemana(d) && [FDS_FUNDO, FDS_TEXTO])}>{nomeDia(d, 'curto')}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {dias.map((d, i) => {
          const lista = (porDia.get(d) ?? []).sort((a, b) => a.inicio.localeCompare(b.inicio));
          const fora = Number(d.slice(5, 7)) - 1 !== mesAtual;
          const nivel = lista.some((e) => nivelAlerta(e) === 'perigo') ? 'perigo' : lista.some((e) => nivelAlerta(e) === 'aviso') ? 'aviso' : null;
          return (
            <div key={d} className={cn('flex min-h-[4.75rem] min-w-0 flex-col gap-1 border-l p-1.5 sm:min-h-[7.5rem] sm:p-2', i >= 7 && 'border-t', i % 7 === 0 && 'border-l-0', fora && 'bg-muted/30', ehFimDeSemana(d) && FDS_FUNDO, d === hoje && 'bg-[color-mix(in_srgb,var(--marca-1)_7%,transparent)]')}>
              <button type="button" onClick={() => onDia(d)} aria-label={`Abrir o dia ${Number(d.slice(8))}`}
                className={cn('flex h-6 min-w-6 items-center justify-center gap-1 self-start rounded-full px-1.5 text-xs font-semibold tabular-nums transition-colors hover:bg-muted', fora && 'text-muted-foreground', d === hoje && 'btn-marca hover:bg-transparent')}>
                {Number(d.slice(8))}
                {nivel && <span className={cn('h-1.5 w-1.5 rounded-full', nivel === 'perigo' ? 'bg-red-500' : 'bg-amber-500')} />}
              </button>
              {/* Celular: bolinhas na cor do tipo; telas maiores: linhas com a hora. */}
              <div className="flex flex-wrap gap-1 px-0.5 sm:hidden">
                {lista.slice(0, 6).map((e) => <button key={e.chave} type="button" aria-label={`${horaEvento(e)} ${e.titulo}`} onClick={() => onDia(d)} className={cn('h-2 w-2 rounded-full', e.situacao === 'CANCELADO' ? 'bg-muted-foreground/40' : COR_TIPO[e.tipo].ponto)} />)}
              </div>
              <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                {lista.slice(0, 3).map((e) => (
                  <button key={e.chave} type="button" onClick={() => onAbrir(e)} title={`${horaEvento(e)} ${e.titulo}`}
                    className={cn('flex w-full min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-left text-[11px] transition-colors', e.situacao === 'CANCELADO' ? 'text-muted-foreground line-through hover:bg-muted' : COR_TIPO[e.tipo].bloco)}>
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', e.situacao === 'CANCELADO' ? 'bg-muted-foreground/40' : COR_TIPO[e.tipo].ponto)} />
                    <span className="shrink-0 tabular-nums opacity-70">{e.semHora ? '—' : horaTxt(e.inicio)}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{e.titulo}</span>
                    <Selo e={e} />
                  </button>
                ))}
                {lista.length > 3 && <button type="button" onClick={() => onDia(d)} className="px-1.5 text-left text-[11px] font-semibold text-primary hover:underline">+{lista.length - 3} mais</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
