'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { dataBR } from './formato';
import { AvisoConfidencial, CartaoViagem, NovaViagem, Totais, type Resumo, type Viagem } from '../combustivel/viagens';

type Dados = {
  viagens: Viagem[]; total: Resumo;
  ciclos: { inicio: string; fim: string; atual: boolean; resumo: Resumo; outrosPedidos: boolean }[];
};

/** Custo de combustível do pedido (só ADMIN). Viagens de medição e instalação entram sozinhas. */
export function CombustivelPedido({ pedidoId, clienteId }: { pedidoId: string; clienteId: string }) {
  const [c, setC] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [nova, setNova] = useState(false);
  const carregar = useCallback(() => api<{ combustivel: Dados }>(`/api/combustivel/pedidos/${pedidoId}`)
    .then((r) => setC(r.combustivel)).catch((e) => setErro((e as Error).message)), [pedidoId]);
  useEffect(() => { carregar(); }, [carregar]);
  const mudou = (m: string) => { setOk(m); setErro(null); setNova(false); carregar(); };
  const falhou = (m: string) => { setErro(m); setOk(null); };

  return (
    <Card>
      <CardHeader><CardTitle>Custo de combustível</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <AvisoConfidencial />
        {erro && <p className="rounded bg-destructive/10 px-2 py-1 text-destructive">{erro}</p>}
        {ok && <p className="rounded bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-400">{ok}</p>}
        {!c ? <p className="text-muted-foreground">Carregando…</p> : (
          <>
            {c.viagens.length === 0
              ? <p className="text-muted-foreground">Nenhuma viagem ainda. A visita de medição entra sozinha quando as medidas são registradas, e a instalação (com a ida à fábrica) quando o cliente assina o aceite.</p>
              : <Totais r={c.total} titulo="Distância deste pedido" />}
            {c.viagens.map((v) => <CartaoViagem key={v.id} v={v} onMudou={mudou} onErro={falhou} />)}
            {c.ciclos.map((ci) => (
              <p key={ci.inicio} className="text-xs text-muted-foreground">
                Ciclo de 30 dias do cliente: {dataBR(ci.inicio)} a {dataBR(ci.fim)}{ci.atual ? ' (em andamento)' : ''} · {moeda(ci.resumo.custo)}
                {ci.outrosPedidos ? ' (inclui viagens de outro pedido do mesmo cliente)' : ''}
              </p>
            ))}
            {nova
              ? <NovaViagem pedidoId={pedidoId} onFeito={mudou} onErro={falhou} onCancelar={() => setNova(false)} />
              : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setNova(true)}>+ Lançar outra ida (retorno, visita…)</Button>
                  <Button asChild variant="ghost" size="sm"><Link href={`/combustivel?c=${clienteId}`}>Ver todos os ciclos do cliente</Link></Button>
                </div>
              )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
