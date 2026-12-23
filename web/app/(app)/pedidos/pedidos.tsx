'use client';
import { avisarProximidade } from '@/components/logistica';
import { useCallback, useEffect, useState } from 'react';
import { useBuscaComLista } from '@/lib/teclado';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, classeTextarea, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { copiaDosPedidosEm, listarPedidosLocal, pedidoLocal } from '@/lib/pedidos-offline';
import { AvisoEstoque } from '@/components/aviso-estoque';
import { FORMAS, metros, moeda } from '../orcamentos/formato';
import { NotasImportadas } from './notas-importadas';
import { CartaoOrdem, LoteOrdens, mensagemLote, processarLote, type Ordem } from './ordens';
import { FinanceiroPedido, type FinanceiroDoPedido } from './financeiro-pedido';
import { CamposSinal, corpoSinal, sinalInicial } from './campos-sinal';
import { corStatus, dataBR, dataHoraBR, ETAPAS, hojeISO, isoParaLocal, localParaIso, STATUS_PEDIDO } from './formato';

type Resumo = {
  id: string; numero: string; titulo: string | null; status: string; clienteNome: string; vendedorNome: string;
  valorTotal: string; dataCompra: string; previsaoEntrega: string | null; instalacaoAgendada: string | null;
  aditivoAberto: boolean; semNota: boolean; atrasado: boolean;
};
type Aditivo = {
  id: string; numero: number; tipo: 'CONFERENCIA_MEDIDAS' | 'ALTERACAO'; status: string; motivo: string | null; orcamentoId?: string | null;
  orcamentoNovoId: string | null; valorAnterior: string; valorNovo: string | null; diferenca: string | null; criadoEm: string; criadoPor: string | null;
};
type Pedido = {
  id: string; numero: string; status: string; statusNome: string; titulo: string | null;
  orcamentoId: string; orcamentoCodigo: string; orcamentoVersao: number;
  clienteId: string; clienteNome: string; clienteTelefone: string; clienteEndereco: string | null; clienteObsAcesso: string | null;
  vendedorNome: string; dataCompra: string; previsaoEntrega: string | null;
  instalacaoAgendada: string | null; duracaoHoras: string | null; instalacaoRealizada: string | null;
  instaladorId: string | null; instaladorNome: string | null; obsInstalacao: string | null;
  formaPagamento?: string | null; valorTotal: string; valorOriginal: string | null; /** Ausente para o cargo Presencial (sem saldo, sinal nem forma de pagamento). */ saldo?: string;
  custoPrevisto?: string; custoReal?: string | null;
  sinalValor?: string | null; sinalForma?: string | null; sinalRecebidoEm?: string | null; liberadoSemSinal?: boolean;
  medidasConferidasEm: string | null; motivoCancelamento: string | null;
  nfeNumero: string | null; nfeChave: string | null; nfseNumero: string | null;
  itens: { id: string; ambiente: string; tipo: string; descricaoComercial: string; larguraProducao: string; alturaProducao: string; vendaTotal: string; alertas: { severidade: string; mensagem: string }[] }[];
  aditivos: Aditivo[]; aditivoAberto: Aditivo | null; compras: Ordem[];
  aceite: { nomeRecebedor: string; assinadoEm: string; ressalvas: boolean; observacoes: string | null; offline: boolean } | null;
  eventos: { id: string; acao: string; descricao: string; offline: boolean; criadoEm: string; usuario: string | null }[];
  acoes: string[];
  financeiro?: FinanceiroDoPedido | null;
};

const CHAVE_INSTALADOR = 'ultimoInstalador';

/** Data sugerida para a instalação: a previsão de entrega (ou amanhã), às 9h, pulando fim de semana. */
function dataSugerida(previsao: string | null): string {
  const hoje = new Date();
  const amanha = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1);
  let d = amanha;
  if (previsao) {
    const [a, m, dia] = previsao.slice(0, 10).split('-').map(Number);
    const prev = new Date(a, m - 1, dia);
    if (prev > amanha) d = prev;
  }
  while (d.getDay() === 0 || d.getDay() === 6) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const dois = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}T09:00`;
}

/** Instalador já escolhido no pedido, o único cadastrado ou o último usado. */
function instaladorPadrao(atual: string | null, lista: { id: string }[]): string {
  if (atual) return atual;
  if (lista.length === 1) return lista[0].id;
  try { const u = localStorage.getItem(CHAVE_INSTALADOR); if (u && lista.some((i) => i.id === u)) return u; } catch { /* ignora */ }
  return '';
}

function irPara(id: string | null, acao?: string) {
  window.history.pushState(null, '', id ? `/pedidos?p=${id}${acao ? `&a=${acao}` : ''}` : '/pedidos');
}

/** Próximo passo de cada etapa: abre o pedido já no lugar certo, ou resolve na hora (enviar/receber as ordens). */
function proximoPasso(p: Resumo, admin: boolean): { texto: string; abrir?: string; lote?: 'ENVIAR' | 'RECEBER' } | null {
  if (p.aditivoAberto) return { texto: 'Resolver o aditivo' };
  switch (p.status) {
    case 'CONFERENCIA_MEDIDAS': return { texto: 'Conferir as medidas' };
    case 'AGUARDANDO_SINAL': return admin ? { texto: 'Confirmar o sinal' } : null;
    case 'EM_COMPRA': return admin ? { texto: 'Enviar todas as ordens', lote: 'ENVIAR' } : null;
    case 'EM_PRODUCAO': return admin ? { texto: 'Chegou tudo', lote: 'RECEBER' } : null;
    case 'PRONTO_ESTOQUE': return admin ? { texto: 'Agendar a instalação', abrir: 'agendar' } : null;
    case 'INSTALACAO_AGENDADA': return { texto: 'Aceite do cliente na obra' };
    default: return null;
  }
}

export function Pedidos({ admin }: { admin: boolean }) {
  const sp = useSearchParams();
  const aberto = sp.get('p');
  const [q, setQ] = useState('');
  const { listaRef, propsBusca } = useBuscaComLista(q);
  const [status, setStatus] = useState('ABERTOS');
  const [lista, setLista] = useState<Resumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [ocupadoId, setOcupadoId] = useState<string | null>(null);
  /** Sem internet: lista da cópia deste aparelho (só consulta), com a data em que foi tirada. */
  const [copiaEm, setCopiaEm] = useState<string | null>(null);

  /** Resolve o passo na própria lista: envia ou recebe todas as ordens do pedido. */
  async function lote(p: Resumo, acao: 'ENVIAR' | 'RECEBER') {
    setOcupadoId(p.id); setErro(null); setOk(null);
    try {
      const { pedido } = await api<{ pedido: Pedido }>(`/api/pedidos/${p.id}`);
      const m = mensagemLote(acao, await processarLote(pedido.compras, acao));
      setErro(m.erro ? `${p.numero}: ${m.erro}` : null); setOk(m.ok ? `${p.numero}: ${m.ok}` : null);
      setRecarga((n) => n + 1);
    } catch (e) { setErro(e instanceof TypeError ? 'Sem internet: precisa de conexão.' : (e as Error).message); }
    setOcupadoId(null);
  }

  useEffect(() => {
    if (aberto) return;
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const p = new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}) });
        const r = await api<{ pedidos: Resumo[] }>(`/api/pedidos?${p}`);
        if (vivo) { setLista(r.pedidos); setErro(null); setCopiaEm(null); }
      } catch (e) {
        if (!vivo) return;
        if (!(e instanceof TypeError)) { setErro((e as Error).message); return; }
        const quando = await copiaDosPedidosEm().catch(() => undefined);
        if (quando) { setLista(await listarPedidosLocal(q, status)); setCopiaEm(quando); setErro(null); }
        else setErro('Sem internet e ainda não há cópia dos pedidos neste aparelho. Abra o sistema uma vez com internet.');
      }
    }, q ? 250 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [q, status, aberto, recarga]);

  if (aberto) return <DetalhePedido id={aberto} admin={admin} acaoInicial={sp.get('a')} onVoltar={() => irPara(null)} />;

  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow">Vendas</p>
        <h1 className="codigo-grande">Pedidos</h1>
      </div>
      <p className="text-sm text-muted-foreground">Pedido nasce quando o cliente aprova o orçamento (botão &quot;Cliente aprovou&quot; no orçamento enviado).</p>
      {/* Fase 3 do visual novo (Ver. 0.0.70): filtros em pílulas e barra de progresso das etapas em cada pedido. */}
      <div role="group" aria-label="Mostrar" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {([['ABERTOS', 'Em andamento'], ['', 'Todos'], ...Object.entries(STATUS_PEDIDO)] as [string, string][]).map(([v, nome]) => (
          <button key={v || 'todos'} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}
            className={`inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-xs font-semibold transition-colors ${status === v ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{nome}</button>
        ))}
      </div>
      <Input className="h-11 w-full rounded-xl" type="search" placeholder="Buscar cliente, número ou projeto" aria-label="Buscar pedidos" value={q} onChange={(e) => setQ(e.target.value)} {...propsBusca} />
      <Mensagens erro={erro} ok={ok} />
      {copiaEm && <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">Sem internet: mostrando a cópia deste aparelho, só para consulta (atualizada em {dataHoraBR(copiaEm)}). Para mudar um pedido, espere a internet voltar.</p>}
      {lista && lista.length === 0 && <p className="text-sm text-muted-foreground">Nenhum pedido.</p>}
      <div ref={listaRef} className="space-y-2">
        {lista?.map((p) => {
          const passo = copiaEm ? null : proximoPasso(p, admin);
          return (
          <div key={p.id} className="cartao-item cartao-item-link">
          <button type="button" data-teclado-item onClick={() => irPara(p.id)} className="block w-full rounded-2xl p-4 text-left">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-titulo font-bold">{p.numero}</span>
              <Badge className={corStatus(p.status)}>{STATUS_PEDIDO[p.status] ?? p.status}</Badge>
              {p.aditivoAberto && <Badge className="border-amber-500/50 text-amber-700 dark:text-amber-400">Aditivo em aberto</Badge>}
              {p.atrasado && <Badge className="border-red-500/50 text-red-700 dark:text-red-400">Atrasado</Badge>}
              {p.semNota && admin && <Badge className="border-red-500/50 text-red-700 dark:text-red-400">Sem nota fiscal</Badge>}
              <span className="ml-auto font-titulo text-lg font-bold tabular-nums">{moeda(p.valorTotal)}</span>
            </div>
            <div className="mt-1 text-sm text-muted-foreground">
              {p.clienteNome}{p.titulo ? ` · ${p.titulo}` : ''}{admin ? ` · ${p.vendedorNome}` : ''}
              {p.instalacaoAgendada ? ` · instalação ${dataHoraBR(p.instalacaoAgendada)}` : p.previsaoEntrega ? ` · entrega ${dataBR(p.previsaoEntrega)}` : ''}
            </div>
            {ETAPAS.includes(p.status) && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Etapa do pedido" aria-valuemin={0} aria-valuemax={ETAPAS.length} aria-valuenow={ETAPAS.indexOf(p.status) + 1}>
                <div className="barra-marca h-full rounded-full" style={{ width: `${((ETAPAS.indexOf(p.status) + 1) / ETAPAS.length) * 100}%` }} />
              </div>
            )}
          </button>
          {passo && (
            <div className="flex items-center gap-2 border-t px-4 py-2 text-sm">
              <span className="text-xs text-muted-foreground">Próximo passo</span>
              <Button size="sm" className="ml-auto min-h-9" disabled={ocupadoId === p.id}
                onClick={() => (passo.lote ? lote(p, passo.lote) : irPara(p.id, passo.abrir))}>{passo.texto}{passo.lote ? '' : ' →'}</Button>
            </div>
          )}
          </div>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ detalhe

function DetalhePedido({ id, admin, acaoInicial, onVoltar }: { id: string; admin: boolean; acaoInicial?: string | null; onVoltar: () => void }) {
  const [p, setP] = useState<Pedido | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [painel, setPainel] = useState<string | null>(acaoInicial === 'agendar' ? 'AGENDAR' : null);
  const [aba, setAba] = useState('resumo');
  /** Pedido aberto da cópia do aparelho (sem internet): só consulta, sem nenhum botão que grave. */
  const [copiaEm, setCopiaEm] = useState<string | null>(null);
  const lei = copiaEm !== null;
  const [instaladores, setInstaladores] = useState<{ id: string; nomeFantasia: string }[]>([]);

  const carregar = useCallback(async () => {
    try { setP((await api<{ pedido: Pedido }>(`/api/pedidos/${id}`)).pedido); setCopiaEm(null); setErro(null); }
    catch (e) {
      if (!(e instanceof TypeError)) { setErro((e as Error).message); return; }
      const local = await pedidoLocal(id).catch(() => undefined);
      if (local) { setP({ ...(local as unknown as Pedido), acoes: [] }); setCopiaEm((await copiaDosPedidosEm().catch(() => undefined)) ?? ''); setErro(null); }
      else setErro('Sem internet e este pedido não está guardado neste aparelho. Para o aceite na obra, use Instalações.');
    }
  }, [id]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => {
    if (painel === 'AGENDAR' && instaladores.length === 0) {
      api<{ fornecedores: { id: string; nomeFantasia: string }[] }>('/api/fornecedores?categoria=INSTALADOR')
        .then((r) => setInstaladores(r.fornecedores)).catch(() => null);
    }
  }, [painel, instaladores.length]);

  async function acao(caminho: string, corpo: unknown, mensagem: string) {
    setErro(null); setOk(null); setAvisos([]); setOcupado(true);
    try {
      const r = await api<{ pedido: Pedido; resultado?: { avisos: string[] }; avisos?: string[]; orcamentoId?: string }>(caminho, { method: 'POST', corpo });
      setP(r.pedido);
      setOk(mensagem);
      setAvisos([...(r.resultado?.avisos ?? []), ...(r.avisos ?? [])]);
      setPainel(null);
      return r;
    } catch (e) { setErro((e as Error).message); return null; }
    finally { setOcupado(false); }
  }

  async function abrirAditivo(motivo: string) {
    const r = await acao(`/api/pedidos/${id}/aditivo`, { motivo: motivo || null }, 'Aditivo aberto.');
    if (r?.orcamentoId) window.location.href = `/orcamentos?o=${r.orcamentoId}`;
  }

  async function linkOs() {
    try {
      const r = await api<{ whatsapp: string }>(`/api/pedidos/${id}/link-documento`, { method: 'POST', corpo: { tipo: 'OS_INSTALACAO', origem: window.location.origin } });
      window.open(r.whatsapp, '_blank', 'noopener');
    } catch (e) { setErro((e as Error).message); }
  }

  if (!p) return <div className="space-y-3"><Button variant="ghost" size="sm" onClick={onVoltar}>← Pedidos</Button>{erro ? <Mensagens erro={erro} /> : <p className="text-sm text-muted-foreground">Carregando…</p>}</div>;

  const tem = (a: string) => p.acoes.includes(a);
  const idxEtapa = ETAPAS.indexOf(p.status);
  const abas: [string, string][] = [['resumo', 'Resumo'], ['itens', 'Itens'], ...(admin && !lei && p.compras.length > 0 ? [['compras', 'Compras'] as [string, string]] : []),
    ...(p.financeiro && !lei ? [['financeiro', 'Financeiro'] as [string, string]] : []), ...(lei ? [] : [['documentos', 'Documentos'] as [string, string]]), ['historico', 'Histórico']];
  const grupos = new Map<string, Pedido['itens']>();
  for (const i of p.itens) grupos.set(i.ambiente, [...(grupos.get(i.ambiente) ?? []), i]);

  return (
    <div className="space-y-4">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 min-h-10" onClick={onVoltar}>← Pedidos</Button>
        <p className="eyebrow mt-1">Pedido · vendido em {dataBR(p.dataCompra)}</p>
        <h1 className="codigo-grande">{p.numero}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <p className="text-sm text-muted-foreground">
            {p.clienteNome}{p.titulo ? ` · ${p.titulo}` : ''} · vendedor {p.vendedorNome} ·{' '}
            <a className="underline" href={`/orcamentos?o=${p.orcamentoId}`}>orçamento {p.orcamentoCodigo} v{p.orcamentoVersao}</a>
          </p>
          <Badge className={corStatus(p.status)}>{p.statusNome}</Badge>
        </div>
      </div>

      {p.status !== 'CANCELADO' && (
        <ol className="etapas" aria-label="Etapas do pedido">
          {ETAPAS.map((e, i) => (
            <li key={e} className={`etapa ${i < idxEtapa ? 'etapa-feita' : i === idxEtapa ? 'etapa-atual' : ''}`} aria-current={i === idxEtapa ? 'step' : undefined}>
              {STATUS_PEDIDO[e]}
            </li>
          ))}
        </ol>
      )}

      <Mensagens erro={erro} ok={ok} avisos={avisos} />
      {lei && <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">Sem internet: pedido da cópia deste aparelho, só para consulta{copiaEm ? ` (atualizada em ${dataHoraBR(copiaEm)})` : ''}. Para mudar o pedido, espere a internet voltar.</p>}
      {!lei && p.status !== 'CANCELADO' && p.status !== 'INSTALADO_CONCLUIDO' && <AvisoEstoque url={`/api/pedidos/${id}/estoque`} chave={p.status} />}

      {/* Fase 3 do visual novo (Ver. 0.0.70): abas no lugar da página longa. Cada aba mostra os mesmos blocos de antes. */}
      <div role="tablist" aria-label="Seções do pedido" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1">
        {abas.map(([k, nome]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}
            className={`min-h-11 shrink-0 border-b-2 px-4 text-sm font-semibold ${aba === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{nome}</button>
        ))}
      </div>
      {aba === 'resumo' && (
      <div className="space-y-4">
      {/* Próximo passo */}
      <Card>
        <CardHeader><CardTitle>Próximo passo</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {p.status === 'CANCELADO' && <p>Pedido cancelado. Motivo: {p.motivoCancelamento}</p>}
          {p.status === 'INSTALADO_CONCLUIDO' && <p>Instalado em {dataHoraBR(p.instalacaoRealizada)}. {p.saldo != null && Number(p.saldo) > 0 ? `Saldo a receber: ${moeda(p.saldo)}.` : 'Pedido concluído.'}</p>}

          {p.aditivoAberto && (
            <div className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3">
              <p>
                <strong>Aditivo {p.aditivoAberto.numero}</strong> ({p.aditivoAberto.tipo === 'CONFERENCIA_MEDIDAS' ? 'medição no local' : 'alteração pedida pelo cliente'}) em aberto
                {p.aditivoAberto.motivo ? `: ${p.aditivoAberto.motivo}` : ''}.
                Ajuste as medidas e os itens no configurador e depois confirme aqui.
              </p>
              {!lei && <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline"><a href={`/orcamentos?o=${p.aditivoAberto.orcamentoId}`}>Editar o aditivo</a></Button>
                <Button disabled={ocupado} onClick={() => acao(`/api/pedidos/${id}/aditivo/confirmar`, {}, 'Aditivo confirmado.')}>Confirmar aditivo</Button>
                <Button variant="ghost" className="text-destructive" disabled={ocupado} onClick={() => acao(`/api/pedidos/${id}/aditivo/descartar`, {}, 'Aditivo descartado.')}>Descartar</Button>
              </div>}
            </div>
          )}

          {p.status === 'CONFERENCIA_MEDIDAS' && !p.aditivoAberto && !lei && (
            <div className="space-y-2">
              <p>A venda foi fechada antes da medição. Meça no local: se nada mudar, confirme; se mudar, abra o aditivo de medição (o valor é recalculado e a diferença fica registrada).</p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={ocupado} onClick={() => acao(`/api/pedidos/${id}/conferir-medidas`, {}, 'Medidas conferidas.')}>Medidas conferidas, sem mudança</Button>
                <Button variant="outline" disabled={ocupado} onClick={() => abrirAditivo('Medição no local')}>Mudou algo: abrir aditivo de medição</Button>
                <Button asChild variant="outline">
                  <a href={`/agenda?novo=1&cliente=${p.clienteId}&nome=${encodeURIComponent(p.clienteNome)}&orcamento=${p.orcamentoId}`}>Marcar a visita de medição</a>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Dica: na Agenda, a medição registra os vãos e as fotos na obra (sem internet) e a conferência de lá faz o mesmo que os botões acima.</p>
            </div>
          )}

          {p.status === 'AGUARDANDO_SINAL' && !p.aditivoAberto && !lei && (
            tem('REGISTRAR_SINAL') ? <FormSinal p={p} ocupado={ocupado} onSinal={(c) => acao(`/api/pedidos/${id}/liberar-compras`, c, 'Compras liberadas: as ordens por fornecedor foram geradas.')} />
              : <p>Aguardando o administrador confirmar o sinal para liberar as compras.</p>
          )}

          {['EM_COMPRA', 'EM_PRODUCAO'].includes(p.status) && (
            <p>{p.status === 'EM_COMPRA' ? 'Compras liberadas: envie as ordens aos fornecedores.' : 'Tudo encomendado: aguardando chegar e ficar pronto.'}
              {p.instalacaoAgendada ? ` Instalação pré-agendada para ${dataHoraBR(p.instalacaoAgendada)}.` : ''}</p>
          )}
          {admin && !lei && ['EM_COMPRA', 'EM_PRODUCAO'].includes(p.status) && (
            <LoteOrdens ordens={p.compras} onMudou={carregar} onErro={(m, okMsg) => { setErro(m); setOk(okMsg ?? null); }} />
          )}
          {p.status === 'PRONTO_ESTOQUE' && <p>Tudo pronto. Agende a instalação.</p>}
          {p.status === 'INSTALACAO_AGENDADA' && (
            <p>Instalação em <strong>{dataHoraBR(p.instalacaoAgendada)}</strong> com {p.instaladorNome}{p.duracaoHoras ? ` (cerca de ${p.duracaoHoras} h)` : ''}.</p>
          )}

          <div className="flex flex-wrap gap-2">
            {tem('ACEITE') && ['PRONTO_ESTOQUE', 'INSTALACAO_AGENDADA'].includes(p.status) && <Button asChild><a href={`/agenda?i=${id}`}>Aceite do cliente na obra</a></Button>}
            {tem('AGENDAR') && <Button variant="outline" onClick={() => setPainel(painel === 'AGENDAR' ? null : 'AGENDAR')}>{p.instalacaoAgendada ? 'Reagendar instalação' : 'Agendar instalação'}</Button>}
            {tem('DESMARCAR') && <Button variant="ghost" disabled={ocupado} onClick={() => acao(`/api/pedidos/${id}/desmarcar`, {}, 'Instalação desmarcada.')}>Desmarcar</Button>}
            {tem('ABRIR_ADITIVO') && p.status !== 'CONFERENCIA_MEDIDAS' && <Button variant="outline" onClick={() => setPainel(painel === 'ADITIVO' ? null : 'ADITIVO')}>Cliente pediu mudança (aditivo)</Button>}
            {tem('CANCELAR') && <Button variant="ghost" className="text-destructive" onClick={() => setPainel(painel === 'CANCELAR' ? null : 'CANCELAR')}>Cancelar pedido</Button>}
          </div>

          {painel === 'AGENDAR' && (
            <form key={instaladores.length} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2" onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              try { localStorage.setItem(CHAVE_INSTALADOR, String(f.get('instalador'))); } catch { /* sem armazenamento: só não lembra */ }
              acao(`/api/pedidos/${id}/agendar`, {
                data: localParaIso(String(f.get('data'))), instaladorId: f.get('instalador'),
                duracaoHoras: f.get('duracao') || null, observacoes: f.get('obs') || null,
              }, 'Instalação agendada.').then((r) => { if (r) avisarProximidade('INSTALACAO', id); });
            }}>
              <label className="flex flex-col gap-1">Data e hora<Input type="datetime-local" name="data" required defaultValue={p.instalacaoAgendada ? isoParaLocal(p.instalacaoAgendada) : dataSugerida(p.previsaoEntrega)} /></label>
              <label className="flex flex-col gap-1">Instalador
                <select name="instalador" className={classeSelect} required defaultValue={instaladorPadrao(p.instaladorId, instaladores)}>
                  <option value="" disabled>Escolha</option>
                  {instaladores.map((f) => <option key={f.id} value={f.id}>{f.nomeFantasia}</option>)}
                </select>
                {instaladores.length === 0 && <span className="text-xs text-muted-foreground">Cadastre o instalador em Fornecedores (categoria Instalador).</span>}
              </label>
              <label className="flex flex-col gap-1">Duração (horas)<Input name="duracao" inputMode="decimal" placeholder="Ex.: 3" defaultValue={p.duracaoHoras ?? ''} /></label>
              <label className="flex flex-col gap-1 sm:col-span-2">Observações para o instalador<textarea name="obs" className={classeTextarea} defaultValue={p.obsInstalacao ?? ''} /></label>
              <div className="sm:col-span-2"><Button disabled={ocupado}>Salvar agenda</Button></div>
            </form>
          )}
          {painel === 'ADITIVO' && (
            <form className="flex flex-wrap items-end gap-2 rounded-md border p-3" onSubmit={(e) => { e.preventDefault(); abrirAditivo(String(new FormData(e.currentTarget).get('motivo') ?? '')); }}>
              <Input name="motivo" className="w-72" placeholder="O que o cliente pediu (ex.: incluir bandô)" />
              <Button disabled={ocupado}>Abrir aditivo</Button>
            </form>
          )}
          {painel === 'CANCELAR' && (
            <form className="flex flex-wrap items-end gap-2 rounded-md border border-destructive/40 p-3" onSubmit={(e) => {
              e.preventDefault();
              acao(`/api/pedidos/${id}/cancelar`, { motivo: String(new FormData(e.currentTarget).get('motivo') ?? '') }, 'Pedido cancelado.');
            }}>
              <Input name="motivo" className="w-72" required minLength={3} placeholder="Motivo do cancelamento" />
              <Button variant="destructive" disabled={ocupado}>Confirmar cancelamento</Button>
            </form>
          )}
        </CardContent>
      </Card>
      {/* Valores */}
      <Card>
        <CardHeader><CardTitle>Valores</CardTitle></CardHeader>
        <CardContent className="grid gap-1 text-sm sm:grid-cols-2">
          <Linha r="Total do pedido" v={moeda(p.valorTotal)} forte />
          {p.valorOriginal && p.valorOriginal !== p.valorTotal && <Linha r="Valor na aprovação" v={moeda(p.valorOriginal)} />}
          {p.formaPagamento !== undefined && <Linha r="Forma combinada" v={FORMAS.find(([k]) => k === p.formaPagamento)?.[1] ?? 'A definir'} />}
          {p.sinalValor && <Linha r={`Sinal (${dataBR(p.sinalRecebidoEm)})`} v={moeda(p.sinalValor)} />}
          {p.liberadoSemSinal && <Linha r="Sinal" v="Liberado sem sinal" />}
          {p.saldo != null && <Linha r="Saldo a receber" v={moeda(p.saldo)} forte />}
          {p.custoPrevisto && <Linha r="Custo previsto" v={moeda(p.custoPrevisto)} />}
          {p.custoReal != null && p.custoPrevisto && Number(p.custoReal) > 0 && <Linha r="Custo real (recebido até agora)" v={moeda(p.custoReal)} />}
          {p.previsaoEntrega && <Linha r="Entrega prevista" v={`${dataBR(p.previsaoEntrega)} (dias úteis)`} />}
        </CardContent>
      </Card>
      </div>
      )}
      {aba === 'itens' && (
      <div className="space-y-4">
      {/* Itens */}
      <Card>
        <CardHeader><CardTitle>Itens</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {[...grupos.entries()].map(([amb, itens]) => (
            <div key={amb}>
              <div className="font-medium">{amb}</div>
              {itens.map((i) => (
                <div key={i.id} className="flex gap-2 border-t py-1">
                  <span className="flex-1">{i.descricaoComercial}<span className="block text-xs text-muted-foreground">{metros(i.larguraProducao)} x {metros(i.alturaProducao)}</span></span>
                  <span>{moeda(i.vendaTotal)}</span>
                </div>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>
      </div>
      )}
      {aba === 'compras' && (
      <div className="space-y-4">
      {/* Compras */}
      {admin && p.compras.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Compras e produção</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <LoteOrdens ordens={p.compras} onMudou={carregar} onErro={(m, okMsg) => { setErro(m); setOk(okMsg ?? null); }} />
            {p.compras.map((o) => (
              <CartaoOrdem key={o.id} ordem={o} onMudou={carregar} onErro={(m, okMsg) => { setErro(m); setOk(okMsg ?? null); }} />
            ))}
          </CardContent>
        </Card>
      )}
      </div>
      )}
      {aba === 'financeiro' && (
      <div className="space-y-4">
      {p.financeiro && (
        <FinanceiroPedido pedidoId={id} fin={p.financeiro} saldo={p.saldo ?? '0'} forma={p.formaPagamento ?? null} cancelado={p.status === 'CANCELADO'}
          onMudou={(m) => { setOk(m); setErro(null); carregar(); }} onErro={(m) => { setErro(m); setOk(null); }} />
      )}
      </div>
      )}
      {aba === 'documentos' && (
      <div className="space-y-4">
      {/* Documentos */}
      <Card>
        <CardHeader><CardTitle>Documentos</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><a href={`/api/orcamentos/${p.orcamentoId}/proposta.pdf`} target="_blank" rel="noopener">Proposta (cliente)</a></Button>
          <Button asChild variant="outline"><a href={`/api/pedidos/${id}/os.pdf`} target="_blank" rel="noopener">OS de instalação</a></Button>
          <Button variant="outline" onClick={linkOs}>WhatsApp: OS para o instalador</Button>
          {admin && <Button asChild variant="outline"><a href={`/api/pedidos/${id}/producao.pdf?tipo=CORTINA`} target="_blank" rel="noopener">Ficha de corte</a></Button>}
          {admin && <Button asChild variant="outline"><a href={`/api/pedidos/${id}/producao.pdf?tipo=PERSIANA`} target="_blank" rel="noopener">Pedido de fábrica</a></Button>}
          {p.aceite && <Button asChild variant="outline"><a href={`/api/pedidos/${id}/termo-aceite.pdf`} target="_blank" rel="noopener">Termo de aceite assinado</a></Button>}
        </CardContent>
      </Card>
      {/* Nota fiscal */}
      {tem('REGISTRAR_NF') && (
        <Card>
          <CardHeader><CardTitle>Nota fiscal</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-2 text-xs text-muted-foreground">As notas são emitidas no portal do governo. Aqui só fica o registro do número.</p>
            <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              acao(`/api/pedidos/${id}/nota-fiscal`, { nfeNumero: f.get('nfe') || null, nfeChave: f.get('chave') || null, nfseNumero: f.get('nfse') || null }, 'Nota registrada.');
            }}>
              <label className="flex flex-col gap-1">NF-e (produto)<Input name="nfe" defaultValue={p.nfeNumero ?? ''} /></label>
              <label className="flex flex-col gap-1">Chave da NF-e (44 dígitos)<Input name="chave" inputMode="numeric" defaultValue={p.nfeChave ?? ''} /></label>
              <label className="flex flex-col gap-1">NFS-e (instalação)<Input name="nfse" defaultValue={p.nfseNumero ?? ''} /></label>
              <div className="sm:col-span-3"><Button variant="outline" disabled={ocupado}>Salvar nota</Button></div>
            </form>
          </CardContent>
        </Card>
      )}
      {tem('REGISTRAR_NF') && <NotasImportadas pedidoId={id} />}
      {/* Aceite */}
      {p.aceite && (
        <Card>
          <CardHeader><CardTitle>Aceite do cliente</CardTitle></CardHeader>
          <CardContent className="text-sm">
            Assinado por {p.aceite.nomeRecebedor} em {dataHoraBR(p.aceite.assinadoEm)}{p.aceite.offline ? ' (no aparelho, sem internet)' : ''}.
            {p.aceite.ressalvas && <span className="text-red-700 dark:text-red-400"> Com ressalvas.</span>}
            {p.aceite.observacoes && <p className="mt-1 text-muted-foreground">{p.aceite.observacoes}</p>}
          </CardContent>
        </Card>
      )}
      </div>
      )}
      {aba === 'historico' && (
      <div className="space-y-4">
      {/* Aditivos e histórico */}
      <Card>
        <CardHeader><CardTitle>Aditivos e histórico</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {p.aditivos.length > 0 && (
            <ul className="space-y-1">
              {p.aditivos.map((a) => (
                <li key={a.id} className="flex flex-wrap gap-2 border-t pt-1">
                  <span className="font-medium">Aditivo {a.numero}</span>
                  <span>{a.tipo === 'CONFERENCIA_MEDIDAS' ? 'medição' : 'alteração'}</span>
                  <Badge className="text-muted-foreground">{a.status === 'RASCUNHO' ? 'Em aberto' : a.status === 'CONFIRMADO' ? 'Confirmado' : 'Descartado'}</Badge>
                  {a.diferenca != null && <span>{Number(a.diferenca) >= 0 ? '+' : ''}{moeda(a.diferenca)}</span>}
                  {a.motivo && <span className="text-muted-foreground">{a.motivo}</span>}
                </li>
              ))}
            </ul>
          )}
          <ul className="space-y-1">
            {p.eventos.map((e) => (
              <li key={e.id} className="border-t pt-1">
                <span className="text-xs text-muted-foreground">{dataHoraBR(e.criadoEm)}{e.usuario ? ` · ${e.usuario}` : ''}{e.offline ? ' · offline' : ''}</span>
                <div>{e.descricao}</div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      </div>
      )}
    </div>
  );
}

function Linha({ r, v, forte }: { r: string; v: string; forte?: boolean }) {
  return <div className="flex justify-between gap-2 border-b py-1"><span className="text-muted-foreground">{r}</span><span className={forte ? 'font-semibold' : ''}>{v}</span></div>;
}

function FormSinal({ p, ocupado, onSinal }: { p: Pedido; ocupado: boolean; onSinal: (c: object) => void }) {
  const [semSinal, setSemSinal] = useState(false);
  const [sinal, setSinal] = useState(() => sinalInicial(p.valorTotal, p.formaPagamento, hojeISO()));
  return (
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      onSinal(semSinal ? { semSinal: true, motivo: new FormData(e.currentTarget).get('motivo') || null } : corpoSinal(sinal));
    }}>
      <p>Confirme o sinal para liberar as compras. As ordens por fornecedor são geradas na hora.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={semSinal} onChange={(e) => setSemSinal(e.target.checked)} /> Liberar sem sinal (decisão do administrador)</label>
      {semSinal ? <Input name="motivo" className="w-72" placeholder="Motivo (opcional)" /> : <CamposSinal s={sinal} onChange={setSinal} />}
      <Button disabled={ocupado}>{semSinal ? 'Liberar compras sem sinal' : 'Confirmar sinal e liberar compras'}</Button>
    </form>
  );
}
