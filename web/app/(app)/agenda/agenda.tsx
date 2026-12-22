'use client';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useListaTeclado } from '@/lib/teclado';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { MenuMais } from '@/components/menu-mais';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, classeTextarea, Mensagens } from '@/components/cadastro/campos';
import { buscar, type Cliente } from '@/lib/clientes-offline';
import { agendar, carregarPacote, chamar, contarPendentes, enviarPendentes, ErroApi, visitasSoNoAparelho, type Medicao } from '@/lib/medicoes-offline';
import { carregarInstalacoes, contarAceitesPendentes, enviarAceitesPendentes, type Instalacao as InstalacaoLocal } from '@/lib/instalacoes-offline';
import { gravar, ler, todos } from '@/lib/offline-db';
import type { Orcamento } from '@/lib/orcamentos-offline';
import { cn } from '@/lib/utils';
import { dataBR, dataHoraBR, isoParaLocal, localParaIso, STATUS_PEDIDO } from '../pedidos/formato';
import { TelaMedicao } from './medicao';
import { Aceite } from '../instalacoes/instalacoes';
import { AvisosAgenda } from '@/components/avisos-agenda';
import { avisarProximidade, ConfigLogistica, LocalCompromisso, MapaDoDia, OportunidadesAgrupar, SugestoesDoCompromisso } from '@/components/logistica';
import {
  COR_TIPO, GradeMes, GradeTempo, horaEvento, horaTxt, isoDia, NOME_TIPO, nivelAlerta, type Alerta, type EventoAgenda, type TipoEvento,
} from '@/components/agenda-grade';

/**
 * Agenda única (Ver. 0.0.79): medições, instalações e reuniões numa grade só (Dia, Semana e Mês), com cores por tipo e
 * alertas (atrasado, conflito de horário, medida a conferir, sem data). Substitui as telas "Agenda e medição" e "Instalações".
 */

type ResumoMedicao = {
  id: string; numero: string; status: string; statusNome: string; dataAgendada: string; duracaoHoras: string | null;
  clienteNome: string; clienteTelefone: string; endereco: string | null; responsavelNome: string | null;
  orcamentoCodigo: string | null; pedidoNumero: string | null; observacoes: string | null; qtdVaos: number;
};
type Instalacao = {
  id: string; numero: string; titulo: string | null; status: string; data: string; duracaoHoras: string | null;
  clienteNome: string; clienteTelefone: string; endereco: string | null; instaladorNome: string | null; vendedorNome: string;
};
type Reuniao = {
  id: string; titulo: string; status: string; dataInicio: string; duracaoHoras: string | null; local: string | null; observacoes: string | null;
  clienteId: string | null; clienteNome: string | null; clienteTelefone: string | null; responsavelId: string; responsavelNome: string;
  motivoCancelamento: string | null;
};
type Terceirizado = {
  id: string; pedido: string; dataServico: string; horaInicio: string | null; periodo?: 'MANHA' | 'TARDE' | 'DIA_TODO' | null; inicio: string | null; duracaoHoras: string | null;
  cliente: string; endereco: string; numero: string; produto: string; quantidade: number; extras: { descricao: string; quantidade: number }[];
  observacoes: string | null; status: string; responsavelNome: string | null;
};
type SemVisita = { tipo: 'ORCAMENTO' | 'PEDIDO'; id: string; orcamentoId: string; codigo: string; clienteId: string; clienteNome: string; vendedorNome: string; status: string };
type RespostaAgenda = {
  de: string; ate: string; medicoes: ResumoMedicao[]; instalacoes: Instalacao[]; reunioes: Reuniao[]; terceirizados?: Terceirizado[];
  pendencias: { semVisita: SemVisita[]; aConferir: ResumoMedicao[]; atrasadas: ResumoMedicao[] };
};
type SemData = { id: string; numero: string; clienteNome: string; status: string };
type Visao = 'DIA' | 'SEMANA' | 'MES';
type Prefill = { clienteId: string; clienteNome: string; orcamentoId?: string | null } | null;
type FormReuniaoEstado = { reuniao: Reuniao | null } | null;

const aoMeioDia = (iso: string) => new Date(`${iso}T12:00:00`);
const somar = (iso: string, dias: number) => { const d = aoMeioDia(iso); d.setDate(d.getDate() + dias); return isoDia(d); };
const segunda = (iso: string) => somar(iso, -((aoMeioDia(iso).getDay() + 6) % 7));

/** Dias exibidos (e período a buscar) para a visão e o dia de referência. */
function periodo(visao: Visao, ref: string) {
  if (visao === 'DIA') return [ref];
  if (visao === 'SEMANA') { const s = segunda(ref); return Array.from({ length: 7 }, (_, i) => somar(s, i)); }
  const d = aoMeioDia(ref);
  const primeiro = isoDia(new Date(d.getFullYear(), d.getMonth(), 1, 12));
  const ultimo = isoDia(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
  const ini = segunda(primeiro);
  const n = Math.round((aoMeioDia(segunda(ultimo)).getTime() - aoMeioDia(ini).getTime()) / 864e5) + 7;
  return Array.from({ length: n }, (_, i) => somar(ini, i));
}
function titulo(visao: Visao, ref: string, dias: string[]) {
  const f = (iso: string, o: Intl.DateTimeFormatOptions) => aoMeioDia(iso).toLocaleDateString('pt-BR', o);
  if (visao === 'DIA') return f(ref, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  if (visao === 'MES') return f(ref, { month: 'long', year: 'numeric' });
  const mesmo = aoMeioDia(dias[0]!).getMonth() === aoMeioDia(dias[6]!).getMonth();
  return mesmo ? `${f(dias[0]!, { day: 'numeric' })} – ${f(dias[6]!, { day: 'numeric', month: 'long' })}` : `${f(dias[0]!, { day: 'numeric', month: 'short' })} – ${f(dias[6]!, { day: 'numeric', month: 'short' })}`;
}
const horasNum = (v: string | null, padrao: number) => { const n = Number((v ?? '').replace(',', '.')); return n > 0 ? n : padrao; };
const fimDe = (e: { inicio: string; duracaoH: number }) => new Date(e.inicio).getTime() + e.duracaoH * 36e5;

/** Número da semana (ISO) para o selo do topo. */
function semanaDoAno(iso: string) {
  const d = aoMeioDia(iso);
  const dia = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dia + 3);
  const primeira = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - primeira.getTime()) / 864e5 - 3 + ((primeira.getDay() + 6) % 7)) / 7);
}

function irPara(q: string | null) {
  window.history.pushState(null, '', q ? `/agenda?${q}` : '/agenda');
}

/** Marca os alertas: atrasado, a conferir, pedido ainda não pronto e conflito de horário (mesmo responsável). */
function alertar(lista: EventoAgenda[]) {
  const agora = Date.now();
  for (const e of lista) {
    if (e.situacao !== 'ABERTO') continue;
    if (e.tipo === 'MEDICAO' && e.extra.status === 'REALIZADA') e.alertas.push({ nivel: 'aviso', texto: 'Medidas tiradas: falta conferir.' });
    else if (fimDe(e) < agora) {
      if (e.tipo === 'MEDICAO') e.alertas.push({ nivel: 'perigo', texto: 'A visita passou da data e não tem registro.' });
      if (e.tipo === 'INSTALACAO') e.alertas.push({ nivel: 'perigo', texto: 'A data da instalação passou e o pedido não foi concluído.' });
      if (e.tipo === 'REUNIAO') e.alertas.push({ nivel: 'aviso', texto: 'A reunião já passou: conclua ou cancele.' });
    }
    if (e.tipo === 'INSTALACAO' && ['EM_COMPRA', 'EM_PRODUCAO', 'CONFERENCIA_MEDIDAS', 'AGUARDANDO_SINAL'].includes(e.extra.status ?? '')) {
      e.alertas.push({ nivel: 'aviso', texto: `Pedido ainda não está pronto (${e.situacaoNome}).` });
    }
  }
  const abertos = lista.filter((e) => e.situacao === 'ABERTO' && e.responsavel && !e.semHora);
  for (const a of abertos) {
    for (const b of abertos) {
      if (a === b || a.responsavel !== b.responsavel) continue;
      if (new Date(a.inicio).getTime() < fimDe(b) && new Date(b.inicio).getTime() < fimDe(a)) {
        a.alertas.push({ nivel: 'perigo', texto: `Conflito de horário com ${NOME_TIPO[b.tipo].toLowerCase()} de ${b.titulo} (${horaTxt(b.inicio)}).` });
      }
    }
  }
}

/** `verPedidos`: quem não vê pedidos (Atendente) não baixa instalações nem a lista "sem data" (a API recusaria com 403). */
export function Agenda({ admin, presidente = false, verPedidos = true }: { admin: boolean; presidente?: boolean; verPedidos?: boolean }) {
  const sp = useSearchParams();
  const aberta = sp.get('m');
  const aceite = sp.get('i');
  const novo = sp.get('novo');
  const [hoje, setHoje] = useState('');
  const [visao, setVisao] = useState<Visao>('SEMANA');
  const [ref, setRef] = useState('');
  const [tipos, setTipos] = useState<Record<TipoEvento, boolean>>({ MEDICAO: true, INSTALACAO: true, REUNIAO: true, TERCEIRIZADO: true });
  const [mostrarCanceladas, setMostrarCanceladas] = useState(false);
  const [responsavel, setResponsavel] = useState('');
  const [vendedores, setVendedores] = useState<{ id: string; nome: string }[]>([]);
  const [dados, setDados] = useState<RespostaAgenda | null>(null);
  const [semData, setSemData] = useState<SemData[]>([]);
  const [offline, setOffline] = useState<{ medicoes: Medicao[]; instalacoes: InstalacaoLocal[]; baixadoEm: string | null } | null>(null);
  const [pendentes, setPendentes] = useState(0);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [tique, setTique] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<Prefill>(null);
  const [formReuniao, setFormReuniao] = useState<FormReuniaoEstado>(null);
  const [locais, setLocais] = useState<Medicao[]>([]);
  const [detalhe, setDetalhe] = useState<EventoAgenda | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [configLog, setConfigLog] = useState(false);
  const [mapaDia, setMapaDia] = useState(false);

  // No celular a agenda abre no dia; no resto, na semana.
  // O dia de hoje vem do aparelho (o servidor roda em UTC e erraria o dia depois das 21h).
  useEffect(() => {
    const h = isoDia(new Date());
    setHoje(h); setRef(h);
    if (window.matchMedia('(max-width: 639px)').matches) setVisao('DIA');
  }, []);

  const sincronizar = useCallback(async () => {
    const r = await enviarPendentes().catch(() => null);
    const a = await enviarAceitesPendentes().catch(() => null);
    const msgs: string[] = [];
    if (r) {
      msgs.push(...r.recusados.map((x) => `Não aplicado: ${x}`));
      if (r.enviados) msgs.push(`${r.enviados} mudança(s) feita(s) sem internet foram enviadas.`);
      msgs.push(...r.avisos);
    }
    if (a?.recusados.length) msgs.push(...a.recusados.map((x) => `Aceite recusado: ${x}`));
    if (a?.enviados) msgs.push(`${a.enviados} aceite(s) feito(s) sem internet foram enviados.`);
    if (msgs.length) setAvisos(msgs);
    setPendentes((await contarPendentes()) + (await contarAceitesPendentes()));
  }, []);

  useEffect(() => {
    sincronizar();
    window.addEventListener('online', sincronizar);
    return () => window.removeEventListener('online', sincronizar);
  }, [sincronizar]);

  useEffect(() => {
    if (!admin) return;
    // A lista fica no aparelho para marcar visita sem internet.
    chamar<{ vendedores: { id: string; nome: string }[] }>('/api/clientes-vendedores')
      .then((r) => { setVendedores(r.vendedores); gravar('meta', r.vendedores, 'vendedores').catch(() => {}); })
      .catch(async () => setVendedores((await ler<{ id: string; nome: string }[]>('meta', 'vendedores').catch(() => undefined)) ?? []));
  }, [admin]);

  const dias = useMemo(() => (ref ? periodo(visao, ref) : []), [visao, ref]);
  const de = dias[0] ?? '';
  const ate = dias[dias.length - 1] ?? '';

  useEffect(() => {
    if (aberta || aceite || !de) return;
    (async () => {
      // Sempre atualiza os pacotes da obra (ficam no aparelho para medir e colher o aceite sem internet).
      const pacote = tique ? null : await carregarPacote().catch(() => null); // nas atualizações automáticas só a agenda é buscada
      const pacoteInst = tique || !verPedidos ? null : await carregarInstalacoes().catch(() => null);
      setLocais(await visitasSoNoAparelho().catch(() => []));
      try {
        const r = await chamar<RespostaAgenda>(`/api/agenda?de=${de}&ate=${ate}${responsavel ? `&responsavel=${responsavel}` : ''}`);
        setDados(r); setOffline(null); setErro(null);
        if (verPedidos) chamar<{ semData: SemData[] }>('/api/instalacoes?de=2000-01-01&ate=2000-01-01').then((x) => setSemData(x.semData)).catch(() => {});
      } catch (e) {
        if (e instanceof ErroApi && e.status !== 503) { setErro(e.message); return; }
        setOffline({ medicoes: pacote?.medicoes ?? [], instalacoes: pacoteInst?.instalacoes ?? [], baixadoEm: pacote?.baixadoEm ?? null });
      }
    })();
  }, [aberta, aceite, de, ate, responsavel, pendentes, recarregar, tique]);

  // A Agenda acompanha o que muda em Serviços terceirizados, no Pedido e nas reuniões: recarrega a cada 20 s e ao voltar para a tela.
  useEffect(() => {
    const bater = () => { if (document.visibilityState === 'visible' && navigator.onLine) setTique((t) => t + 1); };
    const relogio = setInterval(bater, 20_000);
    document.addEventListener('visibilitychange', bater);
    return () => { clearInterval(relogio); document.removeEventListener('visibilitychange', bater); };
  }, []);

  useEffect(() => {
    if (novo && sp.get('cliente')) setPrefill({ clienteId: sp.get('cliente')!, clienteNome: sp.get('nome') ?? '', orcamentoId: sp.get('orcamento') });
  }, [novo, sp]);

  // Atalho de teclado (0.0.166): ?marcar=medicao ou ?marcar=reuniao abre o mesmo formulário dos botões e limpa o endereço.
  const marcar = sp.get('marcar');
  useEffect(() => {
    if (marcar === 'medicao') { setPrefill({ clienteId: '', clienteNome: '' }); setFormReuniao(null); }
    else if (marcar === 'reuniao' && !offline) { setFormReuniao({ reuniao: null }); setPrefill(null); }
    if (marcar) window.history.replaceState(null, '', '/agenda');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marcar]);

  const eventos = useMemo(() => {
    const lista: EventoAgenda[] = [];
    const medicao = (m: { id: string; numero: string; status: string; statusNome: string; dataAgendada: string; duracaoHoras: string | null; clienteNome: string; clienteTelefone?: string; endereco: string | null; responsavelNome: string | null; pedidoNumero: string | null; orcamentoCodigo: string | null }) => {
      lista.push({
        chave: `M${m.id}`, tipo: 'MEDICAO', id: m.id, inicio: m.dataAgendada, duracaoH: horasNum(m.duracaoHoras, 1), titulo: m.clienteNome,
        subtitulo: m.endereco ?? 'Endereço não informado',
        situacao: m.status === 'CANCELADA' ? 'CANCELADO' : m.status === 'CONFERIDA' ? 'CONCLUIDO' : 'ABERTO', situacaoNome: m.statusNome,
        responsavel: m.responsavelNome, alertas: [],
        extra: { numero: [m.numero, m.pedidoNumero ?? m.orcamentoCodigo].filter(Boolean).join(' · '), telefone: m.clienteTelefone ?? null, endereco: m.endereco, status: m.status },
      });
    };
    if (offline) {
      locais.forEach(medicao);
      offline.medicoes.filter((m) => !locais.some((l) => l.id === m.id)).forEach(medicao);
      offline.instalacoes.filter((i) => i.instalacaoAgendada).forEach((i) => lista.push({
        chave: `I${i.id}`, tipo: 'INSTALACAO', id: i.id, inicio: i.instalacaoAgendada!, duracaoH: 2, titulo: i.clienteNome, subtitulo: i.endereco ?? 'Endereço não informado',
        situacao: i.status === 'INSTALADO_CONCLUIDO' ? 'CONCLUIDO' : 'ABERTO', situacaoNome: i.status === 'INSTALACAO_AGENDADA' ? 'Pronto' : STATUS_PEDIDO[i.status] ?? i.status,
        responsavel: null, alertas: [], extra: { numero: i.numero, telefone: i.clienteTelefone, endereco: i.endereco, status: i.status, instalador: i.instaladorNome },
      }));
    } else if (dados) {
      locais.filter((m) => !dados.medicoes.some((x) => x.id === m.id)).forEach(medicao);
      dados.medicoes.forEach(medicao);
      dados.instalacoes.forEach((i) => lista.push({
        chave: `I${i.id}`, tipo: 'INSTALACAO', id: i.id, inicio: i.data, duracaoH: horasNum(i.duracaoHoras, 2), titulo: i.clienteNome,
        subtitulo: [i.endereco ?? 'Endereço não informado', i.instaladorNome].filter(Boolean).join(' · '),
        situacao: i.status === 'INSTALADO_CONCLUIDO' ? 'CONCLUIDO' : 'ABERTO', situacaoNome: i.status === 'INSTALACAO_AGENDADA' ? 'Pronto' : STATUS_PEDIDO[i.status] ?? i.status,
        responsavel: i.vendedorNome, alertas: [],
        extra: { numero: i.numero, telefone: i.clienteTelefone, endereco: i.endereco, status: i.status, instalador: i.instaladorNome, vendedor: i.vendedorNome },
      }));
      dados.reunioes.forEach((r) => lista.push({
        chave: `R${r.id}`, tipo: 'REUNIAO', id: r.id, inicio: r.dataInicio, duracaoH: horasNum(r.duracaoHoras, 1), titulo: r.titulo,
        subtitulo: [r.clienteNome, r.local].filter(Boolean).join(' · ') || r.responsavelNome,
        situacao: r.status === 'CANCELADA' ? 'CANCELADO' : r.status === 'REALIZADA' ? 'CONCLUIDO' : 'ABERTO',
        situacaoNome: r.status === 'CANCELADA' ? 'Cancelada' : r.status === 'REALIZADA' ? 'Realizada' : 'Marcada',
        responsavel: r.responsavelNome, alertas: [],
        extra: { telefone: r.clienteTelefone, cliente: r.clienteNome, local: r.local, obs: r.observacoes, motivo: r.motivoCancelamento },
      }));
    }
    (dados?.terceirizados ?? []).forEach((t) => {
      const semHora = !t.inicio;
      const nomePeriodo = t.periodo === 'MANHA' ? 'Manhã' : t.periodo === 'TARDE' ? 'Tarde' : t.periodo === 'DIA_TODO' ? 'Dia todo' : null;
      const inicio = semHora ? new Date(`${t.dataServico}T00:00:00`).toISOString() : t.inicio!;
      const qtd = `${t.produto} x${t.quantidade}`;
      lista.push({
        chave: `T${t.id}`, tipo: 'TERCEIRIZADO', id: t.id, inicio, duracaoH: horasNum(t.duracaoHoras, 2), semHora,
        titulo: t.cliente, subtitulo: [qtd, `${t.endereco}, ${t.numero}`, t.responsavelNome].filter(Boolean).join(' · '),
        situacao: t.status === 'RECEBIDO' ? 'CONCLUIDO' : 'ABERTO', situacaoNome: t.status === 'RECEBIDO' ? 'Concluído (baixa feita)' : semHora ? 'Sem hora definida' : t.horaInicio ? 'Agendado' : `Período: ${nomePeriodo}`,
        responsavel: t.responsavelNome, alertas: [],
        extra: {
          numero: `Pedido ${t.pedido}`, endereco: `${t.endereco}, ${t.numero}`, cliente: t.cliente, obs: t.observacoes,
          produto: [qtd, ...(t.extras ?? []).map((x) => `${x.descricao} x${x.quantidade}`)].join(' + '), data: t.dataServico,
        },
      });
    });
    alertar(lista);
    return lista.sort((a, b) => a.inicio.localeCompare(b.inicio));
  }, [dados, offline, locais]);


  const visiveis = eventos.filter((e) => tipos[e.tipo] && (mostrarCanceladas || e.situacao !== 'CANCELADO'));
  const doDia = visiveis.filter((e) => isoDia(new Date(e.inicio)) === hoje);
  const comAlerta = visiveis.filter((e) => e.situacao === 'ABERTO' && e.alertas.length > 0);

  if (!hoje) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (aberta) return <TelaMedicao id={aberta} admin={admin} vendedores={vendedores} onVoltar={() => irPara(null)} onMudou={sincronizar} />;
  if (aceite) return <Aceite id={aceite} onVoltar={() => irPara(null)} onFeito={sincronizar} />;

  const pend = dados?.pendencias;
  const mover = (n: number) => {
    if (visao === 'MES') { const d = aoMeioDia(ref); d.setDate(1); d.setMonth(d.getMonth() + n); setRef(isoDia(d)); } else setRef(somar(ref, n * (visao === 'DIA' ? 1 : 7)));
  };
  const abrirEvento = (e: EventoAgenda) => setDetalhe(e);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{visao === 'SEMANA' ? `Semana ${semanaDoAno(dias[0] ?? ref)}` : visao === 'MES' ? 'Mês' : 'Dia'} · Agenda</p>
          <h1 className="text-2xl font-bold tracking-tight first-letter:uppercase sm:text-4xl">{titulo(visao, ref, dias)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{(dados || offline) ? `${visiveis.length} compromisso${visiveis.length === 1 ? '' : 's'} · hoje ${doDia.length} · ${comAlerta.length} alerta${comAlerta.length === 1 ? '' : 's'}` : 'Medições, instalações e reuniões numa agenda só'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => { setFormReuniao({ reuniao: null }); setPrefill(null); }} disabled={Boolean(offline)}>Marcar reunião</Button>
          <Button variant="marca" onClick={() => { setPrefill({ clienteId: '', clienteNome: '' }); setFormReuniao(null); }}>Marcar medição</Button>
          <MenuMais itens={[
            { rotulo: 'Mapa do dia', onClick: () => setMapaDia(true), ocultar: !presidente || Boolean(offline) },
            { rotulo: 'Logística', onClick: () => setConfigLog(true), ocultar: !presidente || Boolean(offline) },
          ]} />
        </div>
      </header>
      <AvisosAgenda admin={admin} />
      {presidente && !offline && visao === 'SEMANA' && de && <OportunidadesAgrupar de={de} ate={ate} recarregar={recarregar} onMudou={() => setRecarregar((n) => n + 1)} onConfigurar={() => setConfigLog(true)} />}
      {mapaDia && <MapaDoDia dia={visao === 'DIA' ? ref : hoje} onFechar={() => setMapaDia(false)} />}
      {configLog && <ConfigLogistica onFechar={() => setConfigLog(false)} onMudou={() => setRecarregar((n) => n + 1)} />}
      {offline && (
        <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          Sem internet: mostrando as suas visitas e instalações guardadas no aparelho{offline.baixadoEm ? ` (baixadas em ${dataHoraBR(offline.baixadoEm)})` : ''}.
          Dá para marcar visita, medir, tirar fotos, conferir e colher o aceite; tudo é enviado quando a conexão voltar. Reuniões só aparecem com internet.
        </p>
      )}
      {pendentes > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{pendentes} mudança(s), foto(s) ou aceite(s) aguardando internet para enviar.</p>}
      <Mensagens erro={erro} avisos={avisos} />

      {prefill && (
        <FormAgendar admin={admin} vendedores={vendedores} prefill={prefill}
          onFechar={() => { setPrefill(null); if (novo) irPara(null); }}
          onFeito={(id) => { setPrefill(null); setPendentes(-1); irPara(`m=${id}`); if (presidente) avisarProximidade('MEDICAO', id); }} />
      )}
      {formReuniao && (
        <FormReuniao admin={admin} vendedores={vendedores} reuniao={formReuniao.reuniao} onFechar={() => setFormReuniao(null)}
          onFeito={(av) => { setFormReuniao(null); setAvisos(av); setRecarregar((n) => n + 1); }} />
      )}

      {/* Barra: navegação, visão, legenda/filtro por tipo e equipe */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" className="rounded-full" aria-label="Anterior" onClick={() => mover(-1)}>←</Button>
          <Button size="sm" variant={ref === hoje ? 'default' : 'outline'} className="rounded-full" onClick={() => setRef(hoje)}>Hoje</Button>
          <Button size="sm" variant="outline" className="rounded-full" aria-label="Próximo" onClick={() => mover(1)}>→</Button>
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 sm:w-auto sm:flex-1 sm:gap-x-4">
          {(['MEDICAO', 'INSTALACAO', 'REUNIAO', 'TERCEIRIZADO'] as TipoEvento[]).map((t) => (
            <button key={t} type="button" aria-pressed={tipos[t]} onClick={() => setTipos({ ...tipos, [t]: !tipos[t] })}
              className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-md px-0.5 text-xs font-semibold transition-opacity hover:opacity-100', !tipos[t] && 'opacity-40')}>
              <span className={cn('h-2.5 w-2.5 rounded-[4px]', COR_TIPO[t].ponto)} />{NOME_TIPO[t]}
            </button>
          ))}
          <button type="button" aria-pressed={mostrarCanceladas} onClick={() => setMostrarCanceladas(!mostrarCanceladas)}
            className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-md px-0.5 text-xs font-semibold transition-opacity hover:opacity-100', !mostrarCanceladas && 'opacity-40')}>
            <span className="h-2.5 w-2.5 rounded-[4px] border border-dashed border-muted-foreground" />Canceladas
          </button>
        </div>
        {admin && (
          <select aria-label="Responsável" className={`${classeSelect} !h-9 w-full rounded-full text-xs sm:w-52`} value={responsavel} onChange={(e) => setResponsavel(e.target.value)}>
            <option value="">Toda a equipe</option>
            {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
          </select>
        )}
        <div role="group" aria-label="Visão da agenda" className="flex w-full gap-1.5 max-sm:order-first sm:w-auto">
          {([['DIA', 'Dia'], ['SEMANA', 'Semana'], ['MES', 'Mês']] as const).map(([v, nome]) => (
            <button key={v} type="button" aria-pressed={visao === v} onClick={() => setVisao(v)}
              className={cn('min-h-10 flex-1 rounded-full border px-5 text-xs font-bold transition-colors sm:flex-none', visao === v ? 'border-primary bg-primary text-primary-foreground shadow-[var(--sombra)]' : 'bg-card hover:bg-muted')}>{nome}</button>
          ))}
        </div>
      </div>

      {visao === 'MES'
        ? <GradeMes dias={dias} mesAtual={aoMeioDia(ref).getMonth()} eventos={visiveis} hoje={hoje} onAbrir={abrirEvento} onDia={(d) => { setRef(d); setVisao('DIA'); }} />
        : <GradeTempo dias={dias} eventos={visiveis} hoje={hoje} onAbrir={abrirEvento} onDia={visao === 'SEMANA' ? (d) => { setRef(d); setVisao('DIA'); } : undefined} />}
      {(dados || offline) && visiveis.length === 0 && <p className="text-sm text-muted-foreground">Nada marcado neste período.</p>}

      {!offline && (comAlerta.length > 0 || (pend && (pend.semVisita.length > 0 || pend.aConferir.length > 0 || pend.atrasadas.length > 0)) || semData.length > 0) && (
        <section aria-label="Precisa de atenção" className="overflow-hidden rounded-3xl border bg-card shadow-[var(--sombra)]">
          <h3 className="border-b px-5 py-4 font-titulo text-sm font-bold">Precisa de atenção</h3>
          <div className="divide-y text-sm">
            {comAlerta.length > 0 && (
              <GrupoAlerta titulo="Alertas neste período" total={comAlerta.length}>
                {comAlerta.map((e) => (
                  <LinhaAlerta key={e.chave} onClick={() => abrirEvento(e)} ponto={COR_TIPO[e.tipo].ponto} titulo={`${horaEvento(e)} · ${e.titulo}`}
                    detalhe={e.alertas[0]!.texto} nivel={nivelAlerta(e)} />
                ))}
              </GrupoAlerta>
            )}
            {pend && pend.aConferir.length > 0 && (
              <GrupoAlerta titulo="Medidas tiradas, falta conferir" total={pend.aConferir.length}>
                {pend.aConferir.map((m) => (
                  <LinhaAlerta key={m.id} onClick={() => irPara(`m=${m.id}`)} ponto={COR_TIPO.MEDICAO.ponto} titulo={m.clienteNome} detalhe={`${m.numero} · ${m.pedidoNumero ?? m.orcamentoCodigo ?? 'sem orçamento'}`} nivel="aviso" />
                ))}
              </GrupoAlerta>
            )}
            {pend && pend.atrasadas.length > 0 && (
              <GrupoAlerta titulo="Visitas que passaram da data sem registro" total={pend.atrasadas.length}>
                {pend.atrasadas.map((m) => (
                  <LinhaAlerta key={m.id} onClick={() => irPara(`m=${m.id}`)} ponto={COR_TIPO.MEDICAO.ponto} titulo={m.clienteNome} detalhe={`${dataHoraBR(m.dataAgendada)} · ${m.numero}`} nivel="perigo" />
                ))}
              </GrupoAlerta>
            )}
            {pend && pend.semVisita.length > 0 && (
              <GrupoAlerta titulo="Esperando medição, sem visita marcada" total={pend.semVisita.length}>
                {pend.semVisita.map((x) => (
                  <div key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                    <span className={cn('h-2 w-2 shrink-0 rounded-full', COR_TIPO.MEDICAO.ponto)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{x.clienteNome}</span>
                      <span className="block truncate text-xs text-muted-foreground">{x.tipo === 'PEDIDO' ? `Pedido ${x.codigo} (venda fechada)` : `Orçamento ${x.codigo}`}{admin ? ` · ${x.vendedorNome}` : ''}</span>
                    </span>
                    <Button size="sm" variant="outline" onClick={() => setPrefill({ clienteId: x.clienteId, clienteNome: x.clienteNome, orcamentoId: x.orcamentoId })}>Marcar</Button>
                  </div>
                ))}
              </GrupoAlerta>
            )}
            {semData.length > 0 && (
              <GrupoAlerta titulo="Pedidos para instalar, sem data marcada" total={semData.length}>
                {semData.map((a) => (
                  <a key={a.id} href={`/pedidos?p=${a.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 transition-colors hover:bg-muted/50">
                    <span className={cn('h-2 w-2 shrink-0 rounded-full', COR_TIPO.INSTALACAO.ponto)} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{a.clienteNome}</span><span className="block text-xs text-muted-foreground">{a.numero}</span></span>
                    <Badge>{STATUS_PEDIDO[a.status] ?? a.status}</Badge>
                  </a>
                ))}
              </GrupoAlerta>
            )}
          </div>
        </section>
      )}
      {!offline && <p className="text-xs text-muted-foreground">As instalações são marcadas no pedido (tela Pedidos) e aparecem aqui junto com as medições e reuniões.</p>}

      {detalhe && (
        <Detalhe e={detalhe} offline={Boolean(offline)} dados={dados} presidente={presidente} onFechar={() => setDetalhe(null)}
          onEditar={(r) => { setDetalhe(null); setFormReuniao({ reuniao: r }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
          onMudou={(av) => { setDetalhe(null); setAvisos(av); setRecarregar((n) => n + 1); }} />
      )}
    </div>
  );
}

function GrupoAlerta({ titulo, total, children }: { titulo: string; total: number; children: ReactNode }) {
  return (
    <div>
      <p className="flex items-center justify-between px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span>{titulo}</span><span className="rounded-full bg-muted px-2 py-0.5 tabular-nums">{total}</span>
      </p>
      <div className="pb-1">{children}</div>
    </div>
  );
}
function LinhaAlerta({ ponto, titulo, detalhe, nivel, onClick }: { ponto: string; titulo: string; detalhe: string; nivel: 'perigo' | 'aviso' | null; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/50">
      <span className={cn('h-2 w-2 shrink-0 rounded-full', ponto)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{titulo}</span>
        <span className="block text-xs text-muted-foreground">{detalhe}</span>
      </span>
      <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', nivel === 'perigo' ? 'bg-red-500/10 text-red-700 dark:text-red-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300')}>{nivel === 'perigo' ? 'Urgente' : 'Atenção'}</span>
    </button>
  );
}

// ------------------------------------------------------------------ janela do compromisso

function Detalhe({ e, offline, dados, presidente, onFechar, onEditar, onMudou }: {
  e: EventoAgenda; offline: boolean; dados: RespostaAgenda | null; presidente: boolean; onFechar: () => void;
  onEditar: (r: Reuniao) => void; onMudou: (avisos: string[]) => void;
}) {
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const reuniao = e.tipo === 'REUNIAO' ? dados?.reunioes.find((r) => r.id === e.id) ?? null : null;
  const mapa = e.extra.endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.extra.endereco)}` : null;

  async function acao(caminho: string, corpo?: unknown) {
    setErro(null); setOcupado(true);
    try { await chamar(caminho, 'POST', corpo ?? {}); onMudou([]); } catch (x) { setErro((x as Error).message); }
    setOcupado(false);
  }

  return (
    <div data-sl="fundo" className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 sm:items-center sm:p-4" onClick={onFechar}>
      <div data-sl="folha" role="dialog" aria-modal="true" aria-label={`${NOME_TIPO[e.tipo]}: ${e.titulo}`} onClick={(ev) => ev.stopPropagation()}
        className="max-h-[85vh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-3xl border bg-card p-5 text-sm shadow-[var(--sombra-forte)] sm:rounded-3xl">
        <div className="flex items-start gap-2">
          <span className={cn('mt-1.5 h-3 w-3 shrink-0 rounded-full', COR_TIPO[e.tipo].ponto)} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase text-muted-foreground">{NOME_TIPO[e.tipo]}{e.extra.numero ? ` · ${e.extra.numero}` : ''}</p>
            <h3 className="text-lg font-semibold leading-tight">{e.titulo}</h3>
          </div>
          <Button size="sm" variant="ghost" aria-label="Fechar" onClick={onFechar}>✕</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge className={cn('bg-transparent', COR_TIPO[e.tipo].pilula)}>{e.situacaoNome}</Badge>
        </div>
        {e.alertas.length > 0 && e.situacao === 'ABERTO' && (
          <ul className="space-y-1">
            {e.alertas.map((a: Alerta, i) => (
              <li key={i} className={cn('rounded-lg border px-2 py-1', a.nivel === 'perigo' ? 'border-red-500/60 bg-red-500/10 text-red-700 dark:text-red-300' : 'border-amber-500/60 bg-amber-500/10 text-amber-800 dark:text-amber-300')}>⚠ {a.texto}</li>
            ))}
          </ul>
        )}
        <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2 border-y py-3">
          <dt className="text-muted-foreground">Quando</dt><dd className="font-medium">{e.semHora ? <>{dataBR(e.extra.data!)} <span className="font-normal text-muted-foreground">· sem hora definida</span></> : <>{dataHoraBR(e.inicio)} <span className="font-normal text-muted-foreground">até {horaTxt(new Date(fimDe(e)).toISOString())}</span></>}</dd>
          {e.responsavel && <><dt className="text-muted-foreground">Responsável</dt><dd>{e.responsavel}</dd></>}
          {e.extra.produto && <><dt className="text-muted-foreground">Produto</dt><dd>{e.extra.produto}</dd></>}
          {e.extra.instalador && <><dt className="text-muted-foreground">Instalador</dt><dd>{e.extra.instalador}</dd></>}
          {e.extra.cliente && <><dt className="text-muted-foreground">Cliente</dt><dd>{e.extra.cliente}</dd></>}
          {e.extra.endereco && <><dt className="text-muted-foreground">Endereço</dt><dd>{e.extra.endereco} {mapa && <a className="whitespace-nowrap text-primary underline" href={mapa} target="_blank" rel="noopener">ver mapa</a>}</dd></>}
          {e.extra.local && <><dt className="text-muted-foreground">Local</dt><dd>{e.extra.local}</dd></>}
          {e.extra.telefone && <><dt className="text-muted-foreground">Telefone</dt><dd><a className="text-primary underline" href={`tel:${e.extra.telefone}`}>{e.extra.telefone}</a></dd></>}
          {e.extra.obs && <><dt className="text-muted-foreground">Observações</dt><dd>{e.extra.obs}</dd></>}
          {e.extra.motivo && <><dt className="text-muted-foreground">Cancelada</dt><dd>{e.extra.motivo}</dd></>}
        </dl>
        {!offline && e.situacao === 'ABERTO' && (
          <>
            <LocalCompromisso tipo={e.tipo} id={e.id} onMudou={() => onMudou([])} />
            {presidente && e.tipo !== 'REUNIAO' && <SugestoesDoCompromisso tipo={e.tipo} id={e.id} />}
          </>
        )}
        {erro && <p className="rounded-lg border border-red-500/50 bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300">{erro}</p>}

        {cancelando ? (
          <div className="space-y-2">
            <Input placeholder="Motivo do cancelamento" value={motivo} onChange={(x) => setMotivo(x.target.value)} autoFocus />
            <div className="flex gap-2">
              <Button disabled={ocupado} onClick={() => acao(`/api/reunioes/${e.id}/cancelar`, { motivo })}>Confirmar cancelamento</Button>
              <Button variant="outline" onClick={() => setCancelando(false)}>Voltar</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {e.tipo === 'MEDICAO' && <Button onClick={() => irPara(`m=${e.id}`)}>Abrir medição</Button>}
            {e.tipo === 'INSTALACAO' && e.extra.status !== 'INSTALADO_CONCLUIDO' && <Button onClick={() => irPara(`i=${e.id}`)}>Abrir na obra / aceite</Button>}
            {e.tipo === 'INSTALACAO' && !offline && <Button asChild variant="outline"><a href={`/pedidos?p=${e.id}`}>Pedido</a></Button>}
            {e.tipo === 'INSTALACAO' && !offline && <Button asChild variant="outline"><a href={`/api/pedidos/${e.id}/os.pdf`} target="_blank" rel="noopener">OS (PDF)</a></Button>}
            {e.tipo === 'TERCEIRIZADO' && !offline && <Button asChild variant="outline"><a href="/servicos-terceirizados">Editar em Serviços terceirizados</a></Button>}
            {e.tipo === 'TERCEIRIZADO' && <p className="w-full text-xs text-muted-foreground">Este compromisso espelha o serviço lançado em Serviços terceirizados. Para alterar data, hora, cliente ou valores, edite lá; a Agenda atualiza sozinha.</p>}
            {e.tipo === 'REUNIAO' && e.situacao === 'ABERTO' && reuniao && (
              <>
                <Button disabled={ocupado} onClick={() => acao(`/api/reunioes/${e.id}/concluir`)}>Concluir</Button>
                <Button variant="outline" onClick={() => onEditar(reuniao)}>Editar</Button>
                <Button variant="outline" onClick={() => setCancelando(true)}>Cancelar</Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ marcar reunião

function FormReuniao({ admin, vendedores, reuniao, onFechar, onFeito }: {
  admin: boolean; vendedores: { id: string; nome: string }[]; reuniao: Reuniao | null; onFechar: () => void; onFeito: (avisos: string[]) => void;
}) {
  const [assunto, setAssunto] = useState(reuniao?.titulo ?? '');
  const [quando, setQuando] = useState(reuniao ? isoParaLocal(reuniao.dataInicio) : proximaHoraCheia());
  const [duracao, setDuracao] = useState(reuniao?.duracaoHoras?.replace('.', ',') ?? '1');
  const [local, setLocal] = useState(reuniao?.local ?? '');
  const [obs, setObs] = useState(reuniao?.observacoes ?? '');
  const [responsavelId, setResponsavelId] = useState(reuniao?.responsavelId ?? '');
  const [cliente, setCliente] = useState<{ id: string; nome: string } | null>(reuniao?.clienteId ? { id: reuniao.clienteId, nome: reuniao.clienteNome ?? '' } : null);
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<Cliente[]>([]);
  const { listaRef, onKeyDown } = useListaTeclado({ chave: busca, destacarPrimeiro: busca.trim() !== '' });
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (cliente || busca.trim().length < 2) { setAchados([]); return; }
    const t = setTimeout(() => buscar(busca).then((r) => setAchados(r.clientes.slice(0, 8))).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [busca, cliente]);

  async function salvar() {
    if (assunto.trim().length < 2) { setErro('Informe o assunto da reunião.'); return; }
    if (!quando) { setErro('Informe o dia e a hora.'); return; }
    setErro(null); setSalvando(true);
    try {
      const corpo = {
        titulo: assunto.trim(), dataInicio: localParaIso(quando), duracaoHoras: duracao || null, local: local.trim() || null,
        observacoes: obs.trim() || null, clienteId: cliente?.id ?? null, responsavelId: admin && responsavelId ? responsavelId : null,
      };
      const r = await chamar<{ avisos: string[] }>(reuniao ? `/api/reunioes/${reuniao.id}` : '/api/reunioes', reuniao ? 'PUT' : 'POST', corpo);
      onFeito(r.avisos);
    } catch (e) { setErro(e instanceof ErroApi ? e.message : (e as Error).message); }
    setSalvando(false);
  }

  return (
    <Card>
      <CardHeader><CardTitle>{reuniao ? 'Editar reunião' : 'Marcar reunião'}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <label className="flex flex-col gap-1">Assunto<Input value={assunto} onChange={(e) => setAssunto(e.target.value)} maxLength={120} autoFocus /></label>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 sm:col-span-2">Dia e hora<Input type="datetime-local" value={quando} onChange={(e) => setQuando(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Duração (horas)<Input inputMode="decimal" value={duracao} onChange={(e) => setDuracao(e.target.value)} /></label>
        </div>
        <label className="flex flex-col gap-1">Local (opcional)<Input value={local} onChange={(e) => setLocal(e.target.value)} maxLength={200} placeholder="Loja, endereço, chamada de vídeo…" /></label>
        <label className="flex flex-col gap-1">Cliente (opcional)
          {cliente ? (
            <span className="flex items-center gap-2"><strong>{cliente.nome || 'Cliente escolhido'}</strong><Button size="sm" variant="ghost" onClick={() => setCliente(null)}>tirar</Button></span>
          ) : (
            <Input placeholder="Nome, telefone ou CPF" value={busca} onChange={(e) => setBusca(e.target.value)} autoComplete="off" onKeyDown={onKeyDown} />
          )}
        </label>
        <div ref={listaRef}>
          {!cliente && achados.map((c) => (
            <button key={c.id} type="button" data-teclado-item className="block w-full border-t px-1 py-1 text-left hover:underline" onClick={() => setCliente({ id: c.id, nome: c.nomeCompleto })}>
              {c.nomeCompleto} <span className="text-muted-foreground">{[c.bairro, c.cidade].filter(Boolean).join(', ')}</span>
            </button>
          ))}
        </div>
        {admin && (
          <label className="flex flex-col gap-1">Responsável
            <select className={classeSelect} value={responsavelId} onChange={(e) => setResponsavelId(e.target.value)}>
              <option value="">{reuniao ? 'Manter' : 'Eu mesmo'}</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1">Observações<textarea className={classeTextarea} value={obs} onChange={(e) => setObs(e.target.value)} /></label>
        <Mensagens erro={erro} />
        <div className="flex gap-2">
          <Button disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : reuniao ? 'Salvar' : 'Marcar reunião'}</Button>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------ marcar medição

type Projeto = { orcamentoId: string; codigo: string; versao: number; titulo: string | null; status: string; pedidoNumero: string | null; pedidoStatus: string | null };

function proximaHoraCheia() {
  const dt = new Date(Date.now() + 864e5);
  dt.setHours(9, 0, 0, 0);
  return isoParaLocal(dt.toISOString());
}

function FormAgendar({ admin, vendedores, prefill, onFechar, onFeito }: {
  admin: boolean; vendedores: { id: string; nome: string }[]; prefill: NonNullable<Prefill>; onFechar: () => void; onFeito: (id: string) => void;
}) {
  const [cliente, setCliente] = useState<{ id: string; nome: string } | null>(prefill.clienteId ? { id: prefill.clienteId, nome: prefill.clienteNome } : null);
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<Cliente[]>([]);
  const { listaRef, onKeyDown } = useListaTeclado({ chave: busca, destacarPrimeiro: busca.trim() !== '' });
  const [projetos, setProjetos] = useState<Projeto[]>([]);
  const [orcamentoId, setOrcamentoId] = useState(prefill.orcamentoId ?? '');
  const [quando, setQuando] = useState(proximaHoraCheia());
  const [duracao, setDuracao] = useState('1');
  const [responsavelId, setResponsavelId] = useState('');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (cliente || busca.trim().length < 2) { setAchados([]); return; }
    const t = setTimeout(() => buscar(busca).then((r) => setAchados(r.clientes.slice(0, 8))).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [busca, cliente]);

  useEffect(() => {
    if (!cliente) { setProjetos([]); return; }
    chamar<{ projetos: Projeto[] }>(`/api/clientes/${cliente.id}/projetos`).catch(async () => {
      // Sem internet: os orçamentos deste cliente que estão no aparelho (versão mais nova de cada projeto).
      const os = (await todos<Orcamento>('orcamentos')).filter((o) => o.clienteId === cliente.id && o.codigo && !['PERDIDO', 'EXPIRADO'].includes(o.status));
      const porCodigo = new Map<string, Orcamento>();
      for (const o of os) if ((porCodigo.get(o.codigo!)?.versao ?? 0) < (o.versao ?? 0)) porCodigo.set(o.codigo!, o);
      return { projetos: [...porCodigo.values()].map((o) => ({ orcamentoId: o.id, codigo: o.codigo!, versao: o.versao ?? 1, titulo: o.titulo, status: o.status, pedidoNumero: o.pedidoNumero ?? null, pedidoStatus: null })) };
    }).then((r) => {
      setProjetos(r.projetos);
      // Projeto já escolhido (veio da pendência) pode ser uma versão antiga: troca pela mais nova do mesmo projeto.
      if (prefill.orcamentoId && !r.projetos.some((p) => p.orcamentoId === prefill.orcamentoId) && r.projetos.length === 1) setOrcamentoId(r.projetos[0]!.orcamentoId);
    }).catch(() => setProjetos([]));
  }, [cliente, prefill.orcamentoId]);

  async function salvar() {
    if (!cliente) { setErro('Escolha o cliente.'); return; }
    if (!quando) { setErro('Informe o dia e a hora.'); return; }
    setErro(null); setSalvando(true);
    try {
      const r = await agendar({
        id: crypto.randomUUID(), clienteId: cliente.id, orcamentoId: orcamentoId || null, dataAgendada: localParaIso(quando),
        duracaoHoras: duracao || null, responsavelId: responsavelId || null, observacoes: obs.trim() || null,
      }, { responsavelNome: vendedores.find((v) => v.id === responsavelId)?.nome ?? null });
      onFeito(r.id);
    } catch (e) { setErro(e instanceof ErroApi ? e.message : (e as Error).message); }
    setSalvando(false);
  }

  return (
    <Card>
      <CardHeader><CardTitle>Marcar medição</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <label className="flex flex-col gap-1">Cliente
          {cliente ? (
            <span className="flex items-center gap-2"><strong>{cliente.nome || 'Cliente escolhido'}</strong>
              <Button size="sm" variant="ghost" onClick={() => { setCliente(null); setOrcamentoId(''); }}>trocar</Button></span>
          ) : (
            <Input placeholder="Nome, telefone ou CPF" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus autoComplete="off" onKeyDown={onKeyDown} />
          )}
        </label>
        <div ref={listaRef}>
          {!cliente && achados.map((c) => (
            <button key={c.id} type="button" data-teclado-item className="block w-full border-t px-1 py-1 text-left hover:underline" onClick={() => setCliente({ id: c.id, nome: c.nomeCompleto })}>
              {c.nomeCompleto} <span className="text-muted-foreground">{[c.bairro, c.cidade].filter(Boolean).join(', ')}</span>
            </button>
          ))}
        </div>
        {cliente && (
          <label className="flex flex-col gap-1">Orçamento / pedido
            <select className={classeSelect} value={orcamentoId} onChange={(e) => setOrcamentoId(e.target.value)}>
              <option value="">Nenhum ainda (visita antes do orçamento)</option>
              {projetos.map((p) => (
                <option key={p.orcamentoId} value={p.orcamentoId}>
                  {p.codigo} v{p.versao}{p.titulo ? ` · ${p.titulo}` : ''}{p.pedidoNumero ? ` · pedido ${p.pedidoNumero} (${STATUS_PEDIDO[p.pedidoStatus ?? ''] ?? ''})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 sm:col-span-2">Dia e hora<Input type="datetime-local" value={quando} onChange={(e) => setQuando(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Duração (horas)<Input inputMode="decimal" value={duracao} onChange={(e) => setDuracao(e.target.value)} /></label>
        </div>
        {admin && (
          <label className="flex flex-col gap-1">Quem vai medir
            <select className={classeSelect} value={responsavelId} onChange={(e) => setResponsavelId(e.target.value)}>
              <option value="">Eu mesmo</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1">Observações (portaria, o que levar, falar com quem)
          <textarea className={classeTextarea} value={obs} onChange={(e) => setObs(e.target.value)} />
        </label>
        <Mensagens erro={erro} />
        <div className="flex gap-2">
          <Button disabled={salvando} onClick={salvar}>{salvando ? 'Marcando…' : 'Marcar visita'}</Button>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
        </div>
      </CardContent>
    </Card>
  );
}
