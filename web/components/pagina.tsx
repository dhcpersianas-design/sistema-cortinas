'use client';
import * as React from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

/**
 * Peças do visual novo para as telas internas (Fase 4, Ver. 0.0.71). Só aparência: cada tela mantém seus dados e regras.
 * Mesma linguagem das fases 1 a 3: cantos grandes, pílulas, números em destaque, cores só pelas variáveis do tema
 * (claro/escuro e cor da empresa) e alvos de toque de 40 px.
 */

/** Título da tela, texto de apoio e ações (botões) alinhadas à direita; no celular as ações descem. */
export function CabecalhoPagina({ titulo, descricao, acoes, status, sobre }: { sobre?: React.ReactNode; titulo: React.ReactNode; descricao?: React.ReactNode; acoes?: React.ReactNode; status?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        {sobre && <p className="sobretitulo mb-0.5">{sobre}</p>}
        <h1 className="text-3xl font-semibold tracking-tight">{titulo}</h1>
        {descricao && <p className="mt-0.5 text-sm text-muted-foreground">{descricao}</p>}
        {status && <div className="mt-1.5">{status}</div>}
      </div>
      {acoes && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
    </header>
  );
}

/** Filtros e abas em pílulas (mesmo estilo da lista de orçamentos). */
export function Pilulas<T extends string>({ valor, opcoes, onChange, rotulo, className }: { valor: T; opcoes: readonly (readonly [T, string])[]; onChange: (v: T) => void; rotulo: string; className?: string }) {
  return (
    <div role="group" aria-label={rotulo} className={cn('-mx-1 flex gap-2 overflow-x-auto px-1 pb-1', className)}>
      {opcoes.map(([v, nome]) => (
        <button key={v} type="button" aria-pressed={valor === v} onClick={() => onChange(v)}
          className={cn('inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-xs font-semibold transition-colors',
            valor === v ? 'border-transparent bg-primary text-primary-foreground shadow-sm' : 'bg-card hover:bg-muted')}>{nome}</button>
      ))}
    </div>
  );
}

/** Campo de busca com lupa. Aceita as mesmas props de um input (inclusive as do teclado ↑/↓). */
export function CampoBusca({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <div className="relative">
      <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" className={cn('h-11 w-full rounded-md pl-10', className)} {...props} />
    </div>
  );
}

/** Bloco com título (e ação opcional no canto). Substitui Card + CardHeader nas telas de painel. */
export function Painel({ titulo, acao, children, className }: { titulo?: React.ReactNode; acao?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn('rounded-2xl', className)}>
      {(titulo || acao) && (
        <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          {titulo && <h2 className="titulo-secao text-sm font-semibold tracking-tight">{titulo}</h2>}
          {acao}
        </div>
      )}
      <div className="p-5 pt-3">{children}</div>
    </Card>
  );
}

/** Número em destaque (resumo de topo). `tom` colore só o valor. */
export function Numero({ rotulo, valor, apoio, tom, onClick }: { rotulo: string; valor: React.ReactNode; apoio?: React.ReactNode; tom?: 'alerta' | 'bom' | 'aviso'; onClick?: () => void }) {
  const cor = tom === 'alerta' ? 'text-destructive' : tom === 'bom' ? 'text-ok' : tom === 'aviso' ? 'text-aviso' : '';
  const conteudo = (
    <>
      <p className="text-xs font-medium text-muted-foreground">{rotulo}</p>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums tracking-tight', cor)}>{valor}</p>
      {apoio && <p className="mt-0.5 text-xs text-muted-foreground">{apoio}</p>}
    </>
  );
  const base = 'block w-full rounded-2xl border bg-card p-4 text-left shadow-sm';
  return onClick
    ? <button type="button" onClick={onClick} className={cn(base, 'min-h-10 transition-colors hover:border-ring/40 hover:bg-muted')}>{conteudo}</button>
    : <div className={base}>{conteudo}</div>;
}

/** Texto de "nada por aqui" com cara de estado vazio. */
export function Vazio({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed bg-card/50 px-4 py-10 text-center text-sm text-muted-foreground">{children}</div>;
}

/** Linha de lista clicável (cliente, fornecedor, usuário...): ícone/avatar à esquerda, texto, e algo à direita. */
export function LinhaLista({ inicio, titulo, linhas, fim, onClick, className, ...rest }: {
  inicio?: React.ReactNode; titulo: React.ReactNode; linhas?: React.ReactNode; fim?: React.ReactNode; onClick?: () => void; className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'title'>) {
  return (
    <Card {...rest} onClick={onClick}
      className={cn('flex min-h-14 items-center gap-3 rounded-2xl p-3.5', onClick && 'cursor-pointer transition-colors hover:border-ring/40 hover:bg-muted', className)}>
      {inicio}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 font-medium">{titulo}</div>
        {linhas && <div className="truncate text-sm text-muted-foreground">{linhas}</div>}
      </div>
      {fim}
    </Card>
  );
}
