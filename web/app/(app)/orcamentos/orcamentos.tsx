'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBuscaComLista, useListaTeclado } from '@/lib/teclado';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { buscar as buscarClientes, enviarFila as enviarClientes, type Cliente } from '@/lib/clientes-offline';
import {
  baixarPacote, contarPendentes, CONDICOES_PADRAO, enviarPendentes, guardarNovo, listar, marcarQuente, type ResumoLista,
} from '@/lib/orcamentos-offline';
import { NOME_ETAPA, SITUACOES, type FiltroSituacao } from '@sistema/motor-calculo/navegador';
import { EditorOrcamento } from './editor';
import { corSemaforo, moeda, STATUS } from './formato';
import { Bolinha, Foguinho, Legenda } from './situacao';

/**
 * Texto padrão das Observações internas da empresa (Gabriel, 08/12/2026). Guarda uma cópia no aparelho
 * para o orçamento novo também vir preenchido sem internet.
 */
async function obsInternasPadrao(): Promise<string | null> {
  const chave = 'obsInternasPadrao';
  try {
    const r = await fetch('/api/empresa', { credentials: 'same-origin' });
    if (r.ok) {
      const t = ((await r.json()) as { empresa?: { id: string; obsInternasPadrao?: string | null } }).empresa;
      const v = t?.obsInternasPadrao ?? null;
      try { localStorage.setItem(chave, JSON.stringify({ id: t?.id, v })); } catch { /* sem espaço: segue */ }
      return v;
    }
  } catch { /* sem internet: usa a cópia do aparelho */ }
  try {
    const c = JSON.parse(localStorage.getItem(chave) ?? 'null') as { v?: string | null } | null;
    return c?.v ?? null;
  } catch { return null; }
}

const dataCurta = (v?: string | null) => {
  if (!v) return null;
  const [a, m, d] = v.slice(0, 10).split('-');
  return a && m && d ? `${d}/${m}` : null;
};

/** Linha de detalhe da situação: etapa do pedido com a data que vale, ou o motivo da perda. */
function detalheSituacao(o: ResumoLista): string | null {
  if (o.situacao === 'PEDIDO_FECHADO') {
    const etapa = o.etapa ? NOME_ETAPA[o.etapa] : 'Pedido fechado';
    const data = o.etapa === 'ENTREGUE' ? dataCurta(o.instalacaoRealizada) && `em ${dataCurta(o.instalacaoRealizada)}`
      : o.instalacaoAgendada ? `instalação ${dataCurta(o.instalacaoAgendada)}`
        : o.previsaoEntrega ? `previsão ${dataCurta(o.previsaoEntrega)}` : null;
    return [o.pedidoNumero, etapa, data].filter(Boolean).join(' · ');
  }
  if (o.situacao === 'AGUARDANDO_RETORNO' && o.status !== 'ENVIADO') return STATUS[o.status] ?? null;
  if (o.situacao === 'NAO_FECHOU') return o.motivoPerda ? `Não fechou: ${o.motivoPerda}` : 'Não fechou';
  return null;
}

/** Troca a tela sem ir ao servidor (funciona offline): ?o=<id> abre o configurador. */
function irPara(id: string | null, substituir = false) {
  const url = id ? `/orcamentos?o=${id}` : '/orcamentos';
  if (substituir) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
}

/** Dois cliques/toques rápidos na bolinha (ou Enter/Espaço no teclado) marcam ou desmarcam "quente". */
const INTERVALO_DUPLO_MS = 400;

export function Orcamentos({ admin, verCusto, podeEnviar = true, podeWhatsapp = true, podePdf = true, podeLiberar, podeCriarModelo, podeSinal }: { admin: boolean; verCusto: boolean; podeEnviar?: boolean; podeWhatsapp?: boolean; podePdf?: boolean; podeLiberar?: boolean; podeCriarModelo?: boolean; podeSinal?: boolean }) {
  const sp = useSearchParams();
  const aberto = sp.get('o');
  const clienteInicial = sp.get('cliente');

  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState<FiltroSituacao>('ATIVOS');
  const [lista, setLista] = useState<ResumoLista[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [pendentes, setPendentes] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [ok, setOk] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const [novo, setNovo] = useState(Boolean(clienteInicial) || sp.get('novo') === '1');
  // Com "Novo orçamento" aberto, o cursor fica na busca de cliente, não na da lista.
  const { listaRef, propsBusca } = useBuscaComLista(q, { focar: !novo });
  // Mensagem que sobrevive à troca de versão (o configurador reabre com o novo id).
  const [recado, setRecado] = useState<string | null>(null);

  const sincronizar = useCallback(async (forcar = false) => {
    try {
      // Clientes cadastrados na obra vão antes: o orçamento depende deles.
      await enviarClientes().catch(() => null);
      const r = await enviarPendentes();
      if (r.avisos.length || r.recusados.length) setAvisos([...r.avisos, ...r.recusados.map((x) => `Recusado: ${x}`)]);
      if (r.enviados) setVersao((v) => v + 1);
      await baixarPacote(forcar === true);
    } catch { /* sem internet */ }
    setPendentes(await contarPendentes());
  }, []);

  useEffect(() => {
    sincronizar();
    const aoVoltarOnline = () => { void sincronizar(true); };
    window.addEventListener('online', aoVoltarOnline);
    return () => window.removeEventListener('online', aoVoltarOnline);
  }, [sincronizar]);

  useEffect(() => {
    if (aberto) return;
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const r = await listar(q, filtro);
        if (vivo) { setLista(r.orcamentos); setOffline(r.offline); setErro(null); }
      } catch (e) { if (vivo) setErro((e as Error).message); }
    }, q ? 250 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [q, filtro, versao, aberto]);

  const ultimoToque = useRef<{ id: string; t: number } | null>(null);
  const [mudando, setMudando] = useState<string | null>(null);

  async function alternarQuente(o: ResumoLista) {
    if (mudando) return;
    setMudando(o.id); setErro(null);
    try {
      await marcarQuente(o.id, !o.quente);
      setLista((l) => l && l.map((x) => (x.id === o.id ? { ...x, quente: !o.quente } : x)));
      setVersao((v) => v + 1); // reordena: quentes no topo dos amarelos
    } catch (e) { setErro((e as Error).message); }
    setMudando(null);
  }

  function aoClicarBolinha(ev: React.MouseEvent, o: ResumoLista) {
    ev.stopPropagation();
    // detail 0 = teclado (Enter/Espaço): vale direto. Mouse e toque precisam de 2 cliques rápidos.
    const agora = Date.now();
    const anterior = ultimoToque.current;
    if (ev.detail === 0 || (anterior && anterior.id === o.id && agora - anterior.t < INTERVALO_DUPLO_MS)) {
      ultimoToque.current = null;
      void alternarQuente(o);
    } else ultimoToque.current = { id: o.id, t: agora };
  }

  /**
   * Escolheu o cliente: abre o orçamento novo SEM gravar (Gabriel, 01/12/2026). Ele só é gravado (e
   * aparece na lista) quando o vendedor salva o primeiro item ou dado; voltar antes disso não deixa nada.
   */
  async function criar(c: Cliente) {
    setErro(null);
    const obsInternas = await obsInternasPadrao();
    const id = crypto.randomUUID();
    guardarNovo({
      id, status: 'RASCUNHO', titulo: null, clienteId: c.id, clienteNome: c.nomeCompleto,
      atualizadoEm: null, editavel: true, condicoes: { ...CONDICOES_PADRAO, observacoesInternas: obsInternas }, itens: [],
    });
    setNovo(false);
    irPara(id);
  }

  if (aberto) {
    return (
      <EditorOrcamento key={aberto} id={aberto} admin={admin} verCusto={verCusto} podeEnviar={podeEnviar} podeWhatsapp={podeWhatsapp} podePdf={podePdf} podeLiberar={podeLiberar ?? admin} podeCriarModelo={podeCriarModelo ?? admin} podeSinal={podeSinal ?? admin} recado={recado}
        onVoltar={(msg) => { irPara(null); setRecado(null); setOk(msg ?? null); setVersao((v) => v + 1); contarPendentes().then(setPendentes).catch(() => {}); }}
        onTrocarId={(id, msg) => { setRecado(msg ?? null); irPara(id, true); }} />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Orçamentos</h1>
        <Button className="h-11 border-0 bg-gradient-to-r from-[#ec5242] to-[#f2915a] text-white hover:opacity-90" onClick={() => setNovo((v) => !v)}>+ Novo orçamento</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {offline && <Badge className="border-amber-500/50 text-amber-700 dark:text-amber-400">Sem internet: dados do aparelho</Badge>}
        {pendentes > 0 && <Badge className="border-amber-500/50 text-amber-700 dark:text-amber-400">{pendentes} orçamento(s) aguardando envio</Badge>}
        {pendentes > 0 && !offline && <button type="button" className="underline" onClick={() => void sincronizar(true)}>Enviar agora</button>}
      </div>
      <Mensagens erro={erro} ok={ok} avisos={avisos} />

      {novo && <EscolherCliente inicial={clienteInicial} onEscolher={criar} onCancelar={() => setNovo(false)} />}

      <details className="group">
        <summary className="inline-flex min-h-10 cursor-pointer items-center text-xs text-muted-foreground underline-offset-2 hover:underline">Legenda das cores</summary>
        <div className="mt-2"><Legenda /></div>
      </details>

      {/* Fase 3 do visual novo (Ver. 0.0.69): filtros em pílulas (mesmos valores do seletor antigo) e busca em linha própria. */}
      <div role="group" aria-label="Mostrar" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {([['ATIVOS', 'Mais importantes primeiro'], ...SITUACOES.filter((s) => !s.arquivado).map((s) => [s.valor, s.nome] as const), ['ARQUIVADOS', 'Arquivados'], ['TODOS', 'Todos']] as const).map(([v, nome]) => (
          <button key={v} type="button" aria-pressed={filtro === v} onClick={() => setFiltro(v as FiltroSituacao)}
            className={`inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-xs font-semibold transition-colors ${filtro === v ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{nome}</button>
        ))}
      </div>
      <Input className="h-11 w-full rounded-xl" type="search" placeholder="Buscar por cliente, código ou obra" aria-label="Buscar orçamentos" value={q} onChange={(e) => setQ(e.target.value)} {...propsBusca} />

      {lista === null ? <p className="text-sm text-muted-foreground">Carregando…</p> : lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">{filtro === 'ARQUIVADOS' ? 'Nenhum orçamento arquivado.' : 'Nenhum orçamento encontrado.'}</p>
      ) : (
        <div ref={listaRef} className="grid gap-2">
          {lista.map((o) => (
            <div key={o.id} className="relative">
            <button type="button" data-teclado-item className="block w-full rounded-xl text-left" onClick={() => irPara(o.id)}>
              <Card className="rounded-2xl transition-colors hover:bg-muted">
                <CardContent className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 p-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5"><Bolinha situacao={o.situacao} etapa={o.etapa} /></span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-medium">
                        <span className="min-w-0">{o.clienteNome}{o.titulo ? ` · ${o.titulo}` : ''}</span>
                        {o.quente && o.situacao === 'AGUARDANDO_RETORNO' && <Foguinho className="size-6" />}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {o.codigo ?? 'Ainda sem código'}{o.versao ? ` · v${o.versao}` : ''} · {o.qtdItens} item(ns){admin && o.vendedorNome ? ` · ${o.vendedorNome}` : ''}
                      </p>
                      {detalheSituacao(o) && <p className="text-xs text-muted-foreground">{detalheSituacao(o)}</p>}
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 pl-8 sm:w-auto sm:justify-end sm:pl-0">
                    {o.vendedorPerfil === 'ATENDENTE' && o.status === 'RASCUNHO' && <Badge className="border-sky-500/50 text-sky-700 dark:text-sky-400">Rascunho de Atendente</Badge>}
                    {o.pendente && <Badge className="border-amber-500/50 text-amber-700 dark:text-amber-400">No aparelho</Badge>}
                    {o.semaforo && o.semaforo !== 'PENDENTE' && <Badge className={corSemaforo(o.semaforo)}>{o.semaforo.toLowerCase()}</Badge>}
                    <span className="text-base font-semibold">{moeda(o.total)}</span>
                  </div>
                </CardContent>
              </Card>
            </button>
            {podeEnviar && o.situacao === 'AGUARDANDO_RETORNO' && (
              <button type="button" disabled={mudando === o.id} aria-pressed={Boolean(o.quente)} aria-label={o.quente ? 'Tirar de quente' : 'Marcar como quente'}
                title={o.quente ? 'Quente. Dê 2 cliques para desmarcar' : 'Dê 2 cliques rápidos para marcar como quente'}
                className="absolute left-2 top-2 size-11 touch-manipulation select-none rounded-full opacity-0 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={(ev) => aoClicarBolinha(ev, o)} onDoubleClick={(ev) => ev.stopPropagation()} />
            )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EscolherCliente({ inicial, onEscolher, onCancelar }: { inicial: string | null; onEscolher: (c: Cliente) => void; onCancelar: () => void }) {
  const [q, setQ] = useState('');
  const [lista, setLista] = useState<Cliente[]>([]);
  // Digita o nome, ↑/↓ escolhe e Enter abre o orçamento para esse cliente.
  const { listaRef, onKeyDown } = useListaTeclado({ chave: q, destacarPrimeiro: q.trim() !== '' });
  useEffect(() => {
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const r = await buscarClientes(q);
        if (!vivo) return;
        setLista(r.clientes.slice(0, 8));
        const c = inicial ? r.clientes.find((x) => x.id === inicial) : undefined;
        if (c && !q) setLista([c]);
      } catch { /* */ }
    }, q ? 250 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [q, inicial]);
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <p className="text-sm font-medium">Para qual cliente?</p>
        <Input autoFocus placeholder="Nome, telefone ou CPF" aria-label="Buscar cliente" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') onCancelar(); else onKeyDown(e); }} />
        <div ref={listaRef} className="grid gap-1">
          {lista.map((c) => (
            <button key={c.id} type="button" data-teclado-item className="rounded-md border px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => onEscolher(c)}>
              {c.nomeCompleto} <span className="text-xs text-muted-foreground">{c.telefoneFormatado}{c.pendente ? ' · ainda no aparelho' : ''}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Cliente novo? Cadastre em <a className="underline" href="/clientes?c=novo">Clientes</a> (funciona sem internet).</p>
        <Button variant="ghost" size="sm" onClick={onCancelar}>Cancelar</Button>
      </CardContent>
    </Card>
  );
}
