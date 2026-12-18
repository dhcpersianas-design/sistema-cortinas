'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/cliente';

/**
 * Meta do mês (Gabriel, 17/12/2026): barra de GANHO LÍQUIDO do mês, no Financeiro (logo abaixo da barra do MEI) e na tela inicial.
 * Sempre verde degradê (intensidade pelo percentual), nunca vermelha ou âmbar. Sem meta cadastrada: convite, nunca barra zerada.
 * Tudo calculado no servidor (GET /api/financeiro/meta); aqui só aparece.
 */
export type MetaMes = {
  mes: string; semMeta: boolean; meta: string | null; realizado: string; faltam: string | null; percentual: string | null; batida?: boolean;
  origens: { dhcLiquido: string; terceirizado: string; fixo: string; comissao: string };
  ritmo: { dia: number; diasNoMes: number; esperadoAteHoje: string; selo: 'NO_RITMO' | 'ATRAS' | 'ADIANTADO' } | null;
  faltaPorDiaUtil: { diasUteisRestantes: number; valor: string | null } | null;
  mesAnterior: { mes: string; meta: string | null; realizado: string; percentual: string | null };
};

const reais = (v: string | number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nomeMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
const SELO = { NO_RITMO: 'No ritmo', ATRAS: 'Atrás', ADIANTADO: 'Adiantado' } as const;

/** Verde sempre; quanto mais perto de 100%, mais escuro e cheio. */
function degrade(pct: number) {
  const l = 62 - Math.min(100, Math.max(0, pct)) * 0.24;
  return `linear-gradient(90deg, hsl(152 62% ${l + 12}%), hsl(155 68% ${l}%))`;
}

export function BarraMeta({ podeConfigurar = false, compacta = false }: { podeConfigurar?: boolean; compacta?: boolean }) {
  const [m, setM] = useState<MetaMes | null>(null);
  const [erro, setErro] = useState(false);
  const [aberto, setAberto] = useState(false);
  useEffect(() => { api<MetaMes>('/api/financeiro/meta').then(setM).catch(() => setErro(true)); }, []);
  if (erro) return null;
  if (!m) return <p className="text-xs text-muted-foreground">Carregando a meta do mês…</p>;
  const titulo = `Meta do mês · ${nomeMes(m.mes)}`;

  if (m.semMeta || !m.meta) {
    return (
      <div className="space-y-1 text-sm">
        <div className="flex justify-between"><span>{titulo}</span></div>
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
          Ainda não há meta cadastrada para este mês.{' '}
          {podeConfigurar
            ? <Link href="/financeiro" className="font-semibold underline underline-offset-2">Cadastre a meta mensal líquida em Financeiro &gt; Configurar.</Link>
            : 'O Presidente cadastra em Financeiro > Configurar.'}
        </p>
      </div>
    );
  }

  const pct = Number(m.percentual ?? 0);
  const ant = m.mesAnterior;
  return (
    <div className="space-y-1 text-sm">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto} className="block w-full min-h-10 text-left">
        <div className="flex items-baseline justify-between gap-3">
          <span>{titulo}</span><span className="font-bold">{Math.round(pct)}%</span>
        </div>
        <div className="my-1.5 h-3 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(Math.min(100, pct))} aria-valuemin={0} aria-valuemax={100} aria-label="Meta do mês">
          <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: degrade(pct) }} />
        </div>
        <p className="text-xs text-muted-foreground">
          {reais(m.realizado)} de {reais(m.meta)} · {m.batida ? `Meta batida (+${reais(Number(m.realizado) - Number(m.meta))})` : `Faltam ${reais(m.faltam ?? 0)}`}
        </p>
      </button>
      {m.ritmo && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>Dia {m.ritmo.dia} de {m.ritmo.diasNoMes} · esperado até hoje {reais(m.ritmo.esperadoAteHoje)}</span>
          <span className="rounded-full border border-emerald-600/40 bg-emerald-600/10 px-2 py-0.5 font-medium text-emerald-800 dark:text-emerald-300">{SELO[m.ritmo.selo]}</span>
        </p>
      )}
      {!m.batida && m.faltaPorDiaUtil && m.faltaPorDiaUtil.valor != null && (
        <p className="text-xs text-muted-foreground">{reais(m.faltam ?? 0)} / {m.faltaPorDiaUtil.diasUteisRestantes} dias úteis restantes = {reais(m.faltaPorDiaUtil.valor)} por dia</p>
      )}
      {aberto && (
        <dl className="mt-1 space-y-0.5 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex justify-between"><dt>DHC líquido (recebido menos custo)</dt><dd className="font-medium tabular-nums">{reais(m.origens.dhcLiquido)}</dd></div>
          <div className="flex justify-between"><dt>Serviços terceirizados</dt><dd className="font-medium tabular-nums">{reais(m.origens.terceirizado)}</dd></div>
          <div className="flex justify-between"><dt>Valor fixo mensal</dt><dd className="font-medium tabular-nums">{reais(m.origens.fixo)}</dd></div>
          <div className="flex justify-between"><dt>Comissão</dt><dd className="font-medium tabular-nums">{reais(m.origens.comissao)}</dd></div>
        </dl>
      )}
      {!compacta || aberto ? (
        <p className="text-[11px] text-muted-foreground">
          Mês anterior ({nomeMes(ant.mes)}): {reais(ant.realizado)}{ant.meta ? ` de ${reais(ant.meta)}${ant.percentual ? ` (${Math.round(Number(ant.percentual))}%)` : ''}` : ''}
        </p>
      ) : null}
    </div>
  );
}
