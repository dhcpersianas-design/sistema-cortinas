'use client';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Numero, Painel, Vazio } from '@/components/pagina';
import { api } from '@/lib/cliente';
import { dataHoraBR } from '../pedidos/formato';

type Estado = 'MONTANDO' | 'REPROVADA' | 'RETIDA' | 'ENVIANDO' | 'ENVIADA' | 'ERRO' | 'FORA_DA_JANELA';
type Proposta = {
  id: string; estado: Estado; motivo: string | null; tentativas: number; criadoEm: string; atualizadoEm: string;
  conversaId: string; telefone: string; nomePerfil: string | null; orcamentoId: string; codigo: string; versao: number; clienteNome: string;
};
type ResumoDia = { dia: string; total: number; enviadas: number; reprovadas: number; retidas: number; erros: number };
type Resposta = { propostas: Proposta[]; resumoDiario: ResumoDia[] };

const ESTADO: Record<Estado, { texto: string; cor: string }> = {
  MONTANDO: { texto: 'Montando', cor: 'text-muted-foreground' },
  ENVIANDO: { texto: 'Enviando', cor: 'border-sky-500/50 text-sky-700 dark:text-sky-400' },
  ENVIADA: { texto: 'Enviada', cor: 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400' },
  REPROVADA: { texto: 'Reprovada', cor: 'border-red-500/50 text-red-700 dark:text-red-400' },
  RETIDA: { texto: 'Retida', cor: 'border-amber-500/50 text-amber-700 dark:text-amber-400' },
  ERRO: { texto: 'Erro (retenta sozinho)', cor: 'border-amber-500/50 text-amber-700 dark:text-amber-400' },
  FORA_DA_JANELA: { texto: 'Fora da janela de 24h', cor: 'border-amber-500/50 text-amber-700 dark:text-amber-400' },
};
const fone = (t: string) => { const d = t.replace(/^55/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : `+${t}`; };
const erroDe = (e: unknown) => (e instanceof TypeError ? 'Sem internet.' : (e as Error).message);
const diaBR = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

/**
 * "Propostas do robô" (PR C, 19/12/2026): lista e resumo diário do que o robô montou, conferiu e mandou
 * sozinho (fase 1: só no número de teste). Só leitura: nenhum botão daqui monta, confere ou envia nada
 * — isso é sempre o robô, pelas 3 conferências automáticas. A mesma lista existe na API da Gabrielly.
 */
export function PropostasRobo({ onErro }: { onErro: (m: string | null) => void }) {
  const [r, setR] = useState<Resposta | null>(null);

  useEffect(() => {
    let vivo = true;
    const carregar = () => api<Resposta>('/api/whatsapp/propostas-robo').then((x) => { if (vivo) { setR(x); onErro(null); } }).catch((e) => { if (vivo) onErro(erroDe(e)); });
    carregar();
    const t = setInterval(carregar, 30000);
    return () => { vivo = false; clearInterval(t); };
  }, [onErro]);

  if (!r) return <Vazio>Carregando…</Vazio>;
  const hoje = r.resumoDiario[0];

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        O robô monta o orçamento, confere dados e dinheiro, gera o PDF de verdade e manda pelo WhatsApp sozinho — só no número de teste, por enquanto.
        Nenhuma linha aqui foi tocada por uma pessoa.
      </p>
      {hoje && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Numero rotulo="Hoje" valor={hoje.total} apoio="propostas tentadas" />
          <Numero rotulo="Enviadas" valor={hoje.enviadas} />
          <Numero rotulo="Reprovadas" valor={hoje.reprovadas} tom={hoje.reprovadas ? 'alerta' : undefined} />
          <Numero rotulo="Retidas" valor={hoje.retidas} tom={hoje.retidas ? 'aviso' : undefined} />
          <Numero rotulo="Erro (retenta)" valor={hoje.erros} tom={hoje.erros ? 'aviso' : undefined} />
        </div>
      )}
      <Painel titulo="Resumo dos últimos 14 dias">
        {r.resumoDiario.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma proposta do robô ainda.</p> : (
          <ul className="text-sm">
            {r.resumoDiario.map((d) => (
              <li key={d.dia} className="flex items-center justify-between gap-3 border-b py-1.5 last:border-0">
                <span className="capitalize">{diaBR(d.dia)}</span>
                <span className="tabular-nums text-muted-foreground">
                  {d.total} total · {d.enviadas} enviada(s){d.reprovadas ? ` · ${d.reprovadas} reprovada(s)` : ''}{d.retidas ? ` · ${d.retidas} retida(s)` : ''}{d.erros ? ` · ${d.erros} erro(s)` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Painel>
      <Painel titulo="Propostas recentes">
        {r.propostas.length === 0 ? <Vazio>Nenhuma proposta do robô ainda.</Vazio> : (
          <ul className="divide-y text-sm">
            {r.propostas.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.clienteNome} <span className="font-normal text-muted-foreground">· {p.nomePerfil ?? fone(p.telefone)}</span></p>
                  <p className="truncate text-xs text-muted-foreground">{p.codigo} v{p.versao} · {dataHoraBR(p.atualizadoEm)}{p.tentativas > 1 ? ` · ${p.tentativas}ª tentativa` : ''}{p.motivo ? ` · ${p.motivo}` : ''}</p>
                </div>
                <Badge className={ESTADO[p.estado].cor}>{ESTADO[p.estado].texto}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Painel>
    </div>
  );
}
