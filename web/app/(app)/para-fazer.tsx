'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowUpRight, CalendarDays, CheckCheck, ClipboardCheck, Flame, MessagesSquare, ShoppingCart, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';
import { useNaoLidasChat } from '@/lib/chat-aviso';
import { cn } from '@/lib/utils';

/**
 * "Para fazer agora" (Início, Obsidiana): uma lista só com o que pede a pessoa hoje, do mais urgente ao menos, cada linha com
 * o botão que resolve. Só lê dados que o sistema já tem (agenda, pedidos, orçamentos, contas, chat); o servidor monta a lista
 * respeitando empresa e permissões (page.tsx). Mostra 6 linhas; "Ver todas" abre o resto aqui mesmo.
 */
export type GrupoAcao = 'agora' | 'hoje' | 'acompanhar';
export type IconeAcao = 'chat' | 'instalacao' | 'medicao' | 'reuniao' | 'orcamento' | 'pedido' | 'conta' | 'conferir';
export type Acao = { id: string; grupo: GrupoAcao; icone: IconeAcao; titulo: string; sub: string; rotulo: string; href: string };

const ICONES: Record<IconeAcao, LucideIcon> = {
  chat: MessagesSquare, instalacao: Wrench, medicao: CalendarDays, reuniao: Users, orcamento: Flame, pedido: ShoppingCart, conta: Wallet, conferir: ClipboardCheck,
};
const GRUPOS: { id: GrupoAcao; nome: string; cor: string }[] = [
  { id: 'agora', nome: 'Agora', cor: 'bg-destructive shadow-[0_0_0_4px_color-mix(in_srgb,var(--destructive)_20%,transparent)]' },
  { id: 'hoje', nome: 'Hoje', cor: 'bg-[var(--marca-1)]' },
  { id: 'acompanhar', nome: 'Acompanhar', cor: 'bg-amber-500' },
];
const LIMITE = 6;

/** Total de linhas, para o texto "N coisas pedem você" do cartão de boas-vindas. */
export function useTotalAcoes(acoes: Acao[]) {
  const chat = useNaoLidasChat();
  return acoes.length + (chat > 0 ? 1 : 0);
}

export function ParaFazerAgora({ acoes }: { acoes: Acao[] }) {
  const chat = useNaoLidasChat();
  const [todas, setTodas] = useState(false);
  const lista: Acao[] = [
    ...(chat > 0 ? [{ id: 'chat', grupo: 'agora' as const, icone: 'chat' as const, titulo: chat === 1 ? '1 mensagem nova no chat' : `${chat} mensagens novas no chat`, sub: 'Equipe', rotulo: 'Responder', href: '/chat' }] : []),
    ...acoes,
  ];
  const visiveis = todas ? lista : lista.slice(0, LIMITE);
  return (
    <section className="rounded-2xl border bg-card p-5 shadow-[var(--sombra)] sm:p-6" aria-labelledby="para-fazer-t">
      <h2 id="para-fazer-t" className="mb-1 flex items-center justify-between gap-3 font-titulo text-base font-semibold">
        Para fazer agora
        {lista.length > LIMITE && (
          <button type="button" onClick={() => setTodas((v) => !v)} className="inline-flex min-h-10 items-center text-xs font-semibold text-[color:var(--marca-1)]">
            {todas ? 'Ver menos' : `Ver todas (${lista.length})`}
          </button>
        )}
      </h2>
      {lista.length === 0 ? (
        <p className="flex items-center gap-3 py-8 text-sm text-muted-foreground"><CheckCheck className="size-6 text-[color:var(--marca-1)]" aria-hidden />Tudo em dia. Nada pede você agora.</p>
      ) : (
        GRUPOS.map((g) => {
          const itens = visiveis.filter((a) => a.grupo === g.id);
          if (!itens.length) return null;
          return (
            <div key={g.id}>
              <p className="fila-grupo"><span className={cn('size-2 rounded-full', g.cor)} aria-hidden />{g.nome}</p>
              <ul className="divide-y">
                {itens.map((a, i) => {
                  const Icone = ICONES[a.icone];
                  const primeira = g.id === 'agora' && i === 0;
                  return (
                    <li key={a.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3 sm:flex-nowrap">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted text-foreground/80" aria-hidden><Icone className="size-[18px]" /></span>
                      <span className="min-w-0 flex-1 basis-[calc(100%-3.5rem)] sm:basis-auto">
                        <span className="block text-sm font-semibold leading-snug">{a.titulo}</span>
                        <span className="block truncate text-xs text-muted-foreground">{a.sub}</span>
                      </span>
                      <Link href={a.href}
                        className={cn('ml-[3.25rem] inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border px-3.5 text-[13px] font-semibold shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:ml-0',
                          primeira ? 'btn-marca border-transparent' : 'bg-muted hover:bg-accent')}>
                        {a.rotulo}<ArrowUpRight className="size-4" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}

/** Texto do cartão de boas-vindas: quantas coisas pedem a pessoa hoje. */
export function ResumoPendencias({ acoes }: { acoes: Acao[] }) {
  const n = useTotalAcoes(acoes);
  return <>{n === 0 ? 'Tudo em dia por aqui.' : n === 1 ? '1 coisa pede você hoje.' : `${n} coisas pedem você hoje.`} Cada linha resolve com um toque.</>;
}
