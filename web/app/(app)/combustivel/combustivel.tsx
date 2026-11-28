'use client';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { dataBR } from '../pedidos/formato';
import { AvisoConfidencial, CartaoViagem, km, NovaViagem, Totais, type Resumo, type Viagem } from './viagens';

type Relatorio = {
  mes: string; total: Resumo;
  clientes: ({ clienteId: string; clienteNome: string; pedidos: string[] } & Resumo)[];
  viagens: Viagem[];
  meses: { mes: string; viagens: number; km: string; custo: string; pendentes: number }[];
};
type Config = { enderecoBase: string; nomeFabrica: string; enderecoFabrica: string; kmPorLitro: string; precoLitro: string };

const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (m: string) => `${NOMES_MES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
const mesAtual = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
function somarMes(m: string, n: number) {
  const dt = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}
function ir(url: string) { window.history.pushState(null, '', url); }

export function Combustivel() {
  const params = useSearchParams();
  const [cliente, setCliente] = useState<string | null>(params.get('c'));
  const [aba, setAba] = useState<'MES' | 'CONFIG'>('MES');
  useEffect(() => {
    const voltar = () => setCliente(new URLSearchParams(window.location.search).get('c'));
    window.addEventListener('popstate', voltar);
    return () => window.removeEventListener('popstate', voltar);
  }, []);

  if (cliente) return <CiclosCliente id={cliente} onVoltar={() => { ir('/combustivel'); setCliente(null); }} />;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Custo de combustível</h1>
        <AvisoConfidencial />
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant={aba === 'MES' ? 'default' : 'outline'} onClick={() => setAba('MES')}>Por mês e cliente</Button>
        <Button size="sm" variant={aba === 'CONFIG' ? 'default' : 'outline'} onClick={() => setAba('CONFIG')}>Configuração</Button>
      </div>
      {aba === 'MES' ? <Mes onCliente={(id) => { ir(`/combustivel?c=${id}`); setCliente(id); }} /> : <Configuracao />}
    </div>
  );
}

function Mes({ onCliente }: { onCliente: (id: string) => void }) {
  const [mes, setMes] = useState(mesAtual());
  const [r, setR] = useState<{ relatorio: Relatorio; pendentes: Viagem[]; mapaConfigurado: boolean } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const carregar = useCallback(() => api<{ relatorio: Relatorio; pendentes: Viagem[]; mapaConfigurado: boolean }>(`/api/combustivel/relatorio?mes=${mes}`)
    .then(setR).catch((e) => setErro((e as Error).message)), [mes]);
  useEffect(() => { carregar(); }, [carregar]);
  const mudou = (m: string) => { setOk(m); setErro(null); carregar(); };

  return (
    <div className="space-y-4">
      <Mensagens erro={erro} ok={ok} />
      {r && !r.mapaConfigurado && <AvisoSemMapa />}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => setMes(somarMes(mes, -1))}>←</Button>
        <span className="min-w-40 text-center font-medium first-letter:uppercase">{nomeMes(mes)}</span>
        <Button size="sm" variant="outline" onClick={() => setMes(somarMes(mes, 1))} disabled={mes >= mesAtual()}>→</Button>
      </div>
      {!r ? <p className="text-sm text-muted-foreground">Carregando…</p> : (
        <>
          <Totais r={r.relatorio.total} titulo="Rodado no mês" />
          <Card>
            <CardHeader><CardTitle>Por cliente</CardTitle></CardHeader>
            <CardContent className="text-sm">
              {r.relatorio.clientes.length === 0 && <p className="text-muted-foreground">Nenhuma viagem neste mês.</p>}
              {r.relatorio.clientes.map((c) => (
                <button key={c.clienteId} type="button" onClick={() => onCliente(c.clienteId)}
                  className="flex w-full items-center gap-2 border-b py-2 text-left hover:bg-accent/50">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{c.clienteNome}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.viagens} viagem(ns) · {km(c.km)}{c.pedidos.length ? ` · ${c.pedidos.join(', ')}` : ''}{c.pendentes ? ` · ${c.pendentes} sem km` : ''}
                    </span>
                  </span>
                  <span className="font-semibold">{moeda(c.custo)}</span>
                </button>
              ))}
            </CardContent>
          </Card>
          {r.pendentes.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Viagens sem km (de qualquer mês)</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                <p className="text-sm text-muted-foreground">Toque no lápis para digitar o km do trecho, ou em Recalcular depois de completar o endereço do cliente.</p>
                {r.pendentes.map((v) => <CartaoViagem key={v.id} v={v} mostrarCliente onMudou={mudou} onErro={(m) => { setErro(m); setOk(null); }} />)}
              </CardContent>
            </Card>
          )}
          {r.relatorio.meses.length > 1 && (
            <Card>
              <CardHeader><CardTitle>Últimos meses</CardTitle></CardHeader>
              <CardContent className="text-sm">
                {r.relatorio.meses.map((m) => (
                  <button key={m.mes} type="button" onClick={() => setMes(m.mes)} className="flex w-full justify-between border-b py-1.5 text-left hover:bg-accent/50">
                    <span className="first-letter:uppercase">{nomeMes(m.mes)} <span className="text-xs text-muted-foreground">· {m.viagens} viagem(ns) · {km(m.km)}</span></span>
                    <span className="font-medium">{moeda(m.custo)}</span>
                  </button>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

type Ciclo = { inicio: string; fim: string; atual: boolean; resumo: Resumo; viagens: Viagem[] };

function CiclosCliente({ id, onVoltar }: { id: string; onVoltar: () => void }) {
  const [d, setD] = useState<{ cliente: { nome: string }; ciclos: Ciclo[]; total: Resumo } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [nova, setNova] = useState(false);
  const carregar = useCallback(() => api<{ cliente: { nome: string }; ciclos: Ciclo[]; total: Resumo }>(`/api/combustivel/clientes/${id}`)
    .then(setD).catch((e) => setErro((e as Error).message)), [id]);
  useEffect(() => { carregar(); }, [carregar]);
  const mudou = (m: string) => { setOk(m); setErro(null); setNova(false); carregar(); };
  const falhou = (m: string) => { setErro(m); setOk(null); };
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onVoltar}>← Combustível</Button>
      <div>
        <h1 className="text-xl font-semibold">{d?.cliente.nome ?? 'Cliente'}</h1>
        <p className="text-sm text-muted-foreground">
          O custo conta em ciclos de 30 dias: o ciclo começa na primeira viagem e vai até 29 dias depois. Uma viagem depois disso (cliente que voltou a comprar) começa um ciclo novo, do zero.
        </p>
        <AvisoConfidencial />
      </div>
      <Mensagens erro={erro} ok={ok} />
      {nova
        ? <NovaViagem clienteId={id} onFeito={mudou} onErro={falhou} onCancelar={() => setNova(false)} />
        : <Button variant="outline" size="sm" onClick={() => setNova(true)}>+ Lançar viagem para este cliente</Button>}
      {!d ? <p className="text-sm text-muted-foreground">Carregando…</p> : d.ciclos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma viagem.</p> : d.ciclos.map((c) => (
        <Card key={c.inicio}>
          <CardHeader>
            <CardTitle>Ciclo {dataBR(c.inicio)} a {dataBR(c.fim)}{c.atual ? ' (em andamento)' : ''}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Totais r={c.resumo} />
            {c.viagens.map((v) => <CartaoViagem key={v.id} v={v} onMudou={mudou} onErro={falhou} />)}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function AvisoSemMapa() {
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="font-medium">O mapa ainda não está ligado.</p>
      <p className="text-muted-foreground">
        Enquanto isso, as viagens nascem sozinhas mas sem km: digite o km de cada trecho (o sistema guarda e usa de novo nas próximas).
        Para o km sair sozinho, cadastre a chave do Google Maps no Easypanel (veja o passo a passo enviado).
      </p>
    </div>
  );
}

function Configuracao() {
  const [c, setC] = useState<{ config: Config; mapaConfigurado: boolean } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { api<{ config: Config; mapaConfigurado: boolean }>('/api/combustivel/config').then(setC).catch((e) => setErro((e as Error).message)); }, []);
  if (!c) return erro ? <Mensagens erro={erro} /> : <p className="text-sm text-muted-foreground">Carregando…</p>;
  const v = (x: string) => String(Number(x)).replace('.', ',');
  return (
    <Card>
      <CardHeader><CardTitle>Endereços e consumo</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Mensagens erro={erro} ok={ok} />
        {c.mapaConfigurado
          ? <p className="text-emerald-700 dark:text-emerald-400">Mapa ligado: o km de cada trecho sai sozinho pelo Google Maps.</p>
          : <AvisoSemMapa />}
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          setOcupado(true);
          try {
            const r = await api<{ config: Config }>('/api/combustivel/config', { method: 'PUT', corpo: f });
            setC({ ...c, config: r.config }); setOk('Configuração salva. Vale para as próximas viagens (use Recalcular numa viagem antiga para aplicar).'); setErro(null);
          } catch (err) { setErro((err as Error).message); setOk(null); }
          finally { setOcupado(false); }
        }}>
          <label className="space-y-1 sm:col-span-2"><span className="text-xs text-muted-foreground">Endereço da base (de onde o carro sai e volta)</span>
            <Input name="enderecoBase" defaultValue={c.config.enderecoBase} required /></label>
          <label className="space-y-1"><span className="text-xs text-muted-foreground">Fábrica (onde busca o material)</span>
            <Input name="nomeFabrica" defaultValue={c.config.nomeFabrica} required /></label>
          <label className="space-y-1"><span className="text-xs text-muted-foreground">Endereço da fábrica</span>
            <Input name="enderecoFabrica" defaultValue={c.config.enderecoFabrica} required /></label>
          <label className="space-y-1"><span className="text-xs text-muted-foreground">O carro faz quantos km por litro</span>
            <Input name="kmPorLitro" inputMode="decimal" defaultValue={v(c.config.kmPorLitro)} required /></label>
          <label className="space-y-1"><span className="text-xs text-muted-foreground">Preço do litro (R$)</span>
            <Input name="precoLitro" inputMode="decimal" defaultValue={v(c.config.precoLitro)} required /></label>
          <div className="sm:col-span-2"><Button disabled={ocupado}>Salvar</Button></div>
        </form>
        <p className="text-xs text-muted-foreground">
          Rota padrão: medição = base → cliente → base; instalação = base → fábrica → cliente → base. O endereço do cliente vem do cadastro dele.
        </p>
      </CardContent>
    </Card>
  );
}
