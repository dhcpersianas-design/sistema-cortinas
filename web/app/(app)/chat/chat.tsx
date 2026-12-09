'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Camera, CheckCircle2, Columns3, Hash, ImagePlus, Megaphone, MessageSquareReply, Pin, PinOff, Search, Send, SlidersHorizontal, Trash2, X,
} from 'lucide-react';
import { api } from '@/lib/cliente';
import { NOMES_PERFIL, type Perfil } from '@/lib/perfis';
import { cn } from '@/lib/utils';
import { avisar } from '@/components/aviso-flutuante';
import { chatEstado, EV_ABRIR } from '@/lib/chat-aviso';
import { Avatar, reduzirImagem } from './avatar';

/**
 * Chat interno entre funcionários (Gabriel, 08-09/12/2026). Precisa de internet (não funciona offline).
 * Tempo real por "linha aberta" com o servidor (SSE); se cair, consulta a cada 5 s até voltar.
 * Mensagem = nome em negrito, texto abaixo e hora:minuto. Nunca aparece o login, só o nome.
 */
type Resumo = { naoLidas: number; mencoes: number; ultima: { autor: string; texto: string; em: string } | null };
export type Canal = Resumo & { tipo: 'canal'; id: string; nome: string; descricao: string; podePostar: boolean };
export type Pessoa = Resumo & {
  tipo: 'pessoa'; id: string; usuarioId: string; nome: string; cargo: string | null; perfil: Perfil; online: boolean; fotoV: number | null; podePostar: boolean;
};
export type Conversas = { eu: { id: string; nome: string; perfil: Perfil; fotoV: number | null }; canais: Canal[]; pessoas: Pessoa[] };
type Msg = {
  id: string; conversa: string; autorId: string; autor: string; perfil: Perfil; texto: string; em: string; minha: boolean;
  respostaA: { id: string; autor: string; texto: string } | null; respostas: number; mencionaMim: boolean; anexo: boolean;
  resolvida: { em: string; por: string } | null;
};
type Item = Canal | Pessoa;

/** Cargo e perfil, sem repetir quando são iguais. */
const legendaPessoa = (p: Pessoa) => (p.cargo && p.cargo.toLowerCase() !== NOMES_PERFIL[p.perfil].toLowerCase() ? `${p.cargo} · ${NOMES_PERFIL[p.perfil]}` : NOMES_PERFIL[p.perfil]);
const FUSO = 'America/Sao_Paulo';
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
const diaChave = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: FUSO });
function rotuloDia(iso: string) {
  const d = diaChave(iso);
  const hoje = diaChave(new Date().toISOString());
  const ontem = diaChave(new Date(Date.now() - 86_400_000).toISOString());
  return d === hoje ? 'Hoje' : d === ontem ? 'Ontem' : new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: FUSO });
}
const horaLista = (iso: string) => (diaChave(iso) === diaChave(new Date().toISOString()) ? hora(iso) : new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO }));

export function Chat({ inicial }: { inicial: Conversas | null }) {
  const [dados, setDados] = useState<Conversas | null>(inicial);
  const [aba, setAba] = useState<'tudo' | 'canais' | 'pessoas'>('tudo');
  const [filtro, setFiltro] = useState<'todos' | 'naoLidas' | 'prioridade'>('todos');
  const [busca, setBusca] = useState('');
  const [avancado, setAvancado] = useState(false);
  const [bDe, setBDe] = useState('');
  const [bAte, setBAte] = useState('');
  const [bConversa, setBConversa] = useState('');
  const [achadas, setAchadas] = useState<Msg[] | null>(null);
  const [ativa, setAtiva] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [temMais, setTemMais] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [digitando, setDigitando] = useState<Record<string, { nome: string; ate: number }>>({});
  const [fio, setFio] = useState<string | null>(null);
  const [aoVivo, setAoVivo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [destacar, setDestacar] = useState<string | null>(null);
  // Painéis lado a lado (só Administrador, só em tela larga).
  const [modo, setModo] = useState(false);
  const [paineis, setPaineis] = useState<string[]>([]);
  const [fixados, setFixados] = useState<string[]>([]);
  const [maxPaineis, setMaxPaineis] = useState(3);
  const [salvoCarregado, setSalvoCarregado] = useState(false);
  const ouvintes = useRef(new Set<(e: EventoChat) => void>());
  const ativaRef = useRef<string | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  const fioRef = useRef<string | null>(null);
  const fimRef = useRef<HTMLDivElement>(null);
  const rolarParaFim = useRef(true);
  ativaRef.current = ativa; msgsRef.current = msgs; fioRef.current = fio;

  const itens: Item[] = useMemo(() => (dados ? [...dados.canais, ...dados.pessoas] : []), [dados]);
  const itemAtivo = itens.find((i) => i.id === ativa) ?? null;
  const ehAdmin = dados?.eu.perfil === 'ADMIN' || dados?.eu.perfil === 'GERENTE';
  const chavePaineis = dados ? `chat-paineis:${dados.eu.id}` : null;

  // Lembra a escolha do Administrador neste aparelho (por usuário).
  useEffect(() => {
    if (!chavePaineis || !ehAdmin) return;
    try {
      const salvo = JSON.parse(localStorage.getItem(chavePaineis) ?? 'null') as { modo?: boolean; paineis?: string[]; fixados?: string[]; max?: number } | null;
      if (salvo) {
        setModo(!!salvo.modo); setPaineis(Array.isArray(salvo.paineis) ? salvo.paineis.slice(0, 4) : []);
        setFixados(Array.isArray(salvo.fixados) ? salvo.fixados : []); setMaxPaineis(Math.min(4, Math.max(1, Number(salvo.max) || 3)));
      }
    } catch { /* escolha antiga ilegível: começa limpa */ }
    setSalvoCarregado(true);
  }, [chavePaineis, ehAdmin]);
  useEffect(() => {
    if (!chavePaineis || !salvoCarregado) return;
    try { localStorage.setItem(chavePaineis, JSON.stringify({ modo, paineis, fixados, max: maxPaineis })); } catch { /* sem espaço: ignora */ }
  }, [chavePaineis, salvoCarregado, modo, paineis, fixados, maxPaineis]);

  /** Abre uma conversa num painel. Se estiver cheio, troca o painel mais antigo que não esteja fixado. */
  function abrirPainel(id: string) {
    if (paineis.includes(id)) return;
    if (paineis.length < maxPaineis) { setPaineis([...paineis, id]); return; }
    const sai = paineis.find((p) => !fixados.includes(p));
    if (!sai) { avisar('Todos os painéis estão fixados. Solte um (alfinete) ou feche para abrir outra conversa.'); return; }
    setPaineis([...paineis.filter((p) => p !== sai), id]);
    setFixados((f) => f.filter((x) => x !== sai));
  }
  function fecharPainel(id: string) { setPaineis((p) => p.filter((x) => x !== id)); setFixados((f) => f.filter((x) => x !== id)); }
  function alternarFixo(id: string) { setFixados((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id])); }
  function mudarMax(n: number) {
    setMaxPaineis(n);
    setPaineis((p) => {
      let sobra = p.length - n;
      if (sobra <= 0) return p;
      return p.filter((x) => (sobra > 0 && !fixados.includes(x) ? (sobra--, false) : true));
    });
  }
  const paineisValidos = useMemo(() => {
    const ok = paineis.filter((id) => itens.some((i) => i.id === id));
    return [...ok.filter((id) => fixados.includes(id)), ...ok.filter((id) => !fixados.includes(id))];
  }, [paineis, fixados, itens]);

  const recarregarLista = useCallback(async () => {
    try { setDados(await api<Conversas>('/api/chat/conversas')); } catch { /* sem internet: mantém o que tem */ }
  }, []);

  const marcarLida = useCallback(async (conversa: string) => {
    setDados((d) => d && ({
      ...d,
      canais: d.canais.map((c) => (c.id === conversa ? { ...c, naoLidas: 0, mencoes: 0 } : c)),
      pessoas: d.pessoas.map((p) => (p.id === conversa ? { ...p, naoLidas: 0, mencoes: 0 } : p)),
    }));
    try { await api('/api/chat/leituras', { method: 'POST', corpo: { conversa } }); window.dispatchEvent(new Event('chat-lidas')); } catch { /* tenta de novo na próxima */ }
  }, []);

  const juntar = useCallback((novas: Msg[]) => {
    setMsgs((atual) => {
      const mapa = new Map(atual.map((m) => [m.id, m]));
      for (const m of novas) mapa.set(m.id, m);
      return [...mapa.values()].sort((a, b) => Number(a.id) - Number(b.id));
    });
  }, []);

  /** Abre uma conversa. `alvo` = id de uma mensagem achada na busca (carrega em volta dela). */
  const abrir = useCallback(async (conversa: string, alvo?: string) => {
    setAtiva(conversa); setMsgs([]); setTemMais(false); setFio(null); setErro(null); setCarregando(true); setDigitando({});
    rolarParaFim.current = !alvo;
    try {
      const q = alvo ? `&antes=${Number(alvo) + 1}` : '';
      const r = await api<{ mensagens: Msg[]; temMais: boolean }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}${q}`);
      let todas = r.mensagens;
      if (alvo) {
        const depois = await api<{ mensagens: Msg[] }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}&depois=${alvo}`);
        todas = [...todas, ...depois.mensagens];
        setDestacar(alvo);
        setTimeout(() => document.getElementById(`msg-${alvo}`)?.scrollIntoView({ block: 'center' }), 60);
        setTimeout(() => setDestacar(null), 2500);
      }
      if (ativaRef.current !== conversa) return;
      setMsgs(todas); setTemMais(r.temMais);
      void marcarLida(conversa);
    } catch (e) { setErro((e as Error).message); } finally { setCarregando(false); }
  }, [marcarLida]);

  // Conversa aberta agora (o aviso na tela não repete para ela) e abertura vinda do aviso (?abrir=...).
  useEffect(() => { chatEstado.ativa = ativa; return () => { chatEstado.ativa = null; }; }, [ativa]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const pedida = url.searchParams.get('abrir');
    if (pedida) { url.searchParams.delete('abrir'); window.history.replaceState(null, '', url.pathname + url.search); void abrir(pedida); }
    const ouvir = (e: Event) => { void abrir((e as CustomEvent<string>).detail); };
    window.addEventListener(EV_ABRIR, ouvir);
    return () => window.removeEventListener(EV_ABRIR, ouvir);
  }, [abrir]);

  async function maisAntigas() {
    const primeira = msgsRef.current[0];
    if (!ativa || !primeira) return;
    const r = await api<{ mensagens: Msg[]; temMais: boolean }>(`/api/chat/mensagens?conversa=${encodeURIComponent(ativa)}&antes=${primeira.id}`);
    rolarParaFim.current = false;
    juntar(r.mensagens); setTemMais(r.temMais);
  }

  /** Busca o que chegou depois da última mensagem (plano B quando a linha ao vivo caiu, e ao reconectar). */
  const alcancar = useCallback(async () => {
    const conv = ativaRef.current;
    if (conv) {
      const ult = msgsRef.current[msgsRef.current.length - 1];
      try {
        const r = await api<{ mensagens: Msg[] }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conv)}&depois=${ult?.id ?? 0}`);
        if (r.mensagens.length && ativaRef.current === conv) { rolarParaFim.current = true; juntar(r.mensagens); void marcarLida(conv); }
      } catch { /* sem internet */ }
    }
    ouvintes.current.forEach((f) => f({ tipo: 'alcancar' }));
    void recarregarLista();
  }, [juntar, marcarLida, recarregarLista]);

  // Tempo real.
  useEffect(() => {
    let es: EventSource | null = null;
    let fecharam = false;
    let ultimaLista = 0;
    const listaLogo = () => { if (Date.now() - ultimaLista > 400) { ultimaLista = Date.now(); void recarregarLista(); } };
    function conectar() {
      es = new EventSource('/api/chat/eventos');
      es.onopen = () => { setAoVivo(true); void alcancar(); };
      es.onerror = () => { setAoVivo(false); if (es?.readyState === EventSource.CLOSED && !fecharam) setTimeout(conectar, 4000); };
      es.addEventListener('msg', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as { conversa: string; id: string };
        ouvintes.current.forEach((f) => f({ tipo: 'msg', conversa: d.conversa, id: d.id }));
        if (d.conversa === ativaRef.current || fioRef.current) {
          void api<{ mensagem: Msg }>(`/api/chat/mensagem/${d.id}`).then(({ mensagem }) => {
            if (mensagem.conversa === ativaRef.current) {
              rolarParaFim.current = true; juntar([mensagem]);
              if (!mensagem.minha && document.visibilityState === 'visible') void marcarLida(mensagem.conversa);
            }
            if (fioRef.current) void carregarFio(fioRef.current);
          }).catch(() => {});
        }
        listaLogo();
      });
      es.addEventListener('atualizada', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as { conversa: string; id: string };
        ouvintes.current.forEach((f) => f({ tipo: 'atualizada', conversa: d.conversa, id: d.id }));
        if (d.conversa === ativaRef.current) void api<{ mensagem: Msg }>(`/api/chat/mensagem/${d.id}`).then(({ mensagem }) => { rolarParaFim.current = false; juntar([mensagem]); }).catch(() => {});
      });
      es.addEventListener('digitando', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as { conversa: string; usuarioId: string; nome: string };
        if (d.conversa === ativaRef.current) setDigitando((x) => ({ ...x, [d.usuarioId]: { nome: d.nome, ate: Date.now() + 4500 } }));
      });
    }
    conectar();
    const limpaDigitando = setInterval(() => setDigitando((x) => {
      const agora = Date.now();
      const vivos = Object.fromEntries(Object.entries(x).filter(([, v]) => v.ate > agora));
      return Object.keys(vivos).length === Object.keys(x).length ? x : vivos;
    }), 1000);
    const lista = setInterval(() => { void recarregarLista(); }, 30_000);
    const volta = () => { if (document.visibilityState === 'visible') { void alcancar(); if (ativaRef.current) void marcarLida(ativaRef.current); } };
    document.addEventListener('visibilitychange', volta);
    return () => { fecharam = true; es?.close(); clearInterval(limpaDigitando); clearInterval(lista); document.removeEventListener('visibilitychange', volta); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Linha ao vivo caída: consulta a cada 5 s.
  useEffect(() => {
    if (aoVivo) return;
    const t = setInterval(() => { void alcancar(); }, 5000);
    return () => clearInterval(t);
  }, [aoVivo, alcancar]);

  useEffect(() => { if (rolarParaFim.current) fimRef.current?.scrollIntoView({ block: 'end' }); }, [msgs, digitando]);

  // Busca nas mensagens (palavra, conversa e data).
  useEffect(() => {
    const termo = busca.trim();
    if (termo.length < 2) { setAchadas(null); return; }
    const t = setTimeout(async () => {
      const p = new URLSearchParams({ q: termo });
      if (bConversa) p.set('conversa', bConversa);
      if (bDe) p.set('de', bDe);
      if (bAte) p.set('ate', bAte);
      try { setAchadas((await api<{ mensagens: Msg[] }>(`/api/chat/busca?${p}`)).mensagens); } catch { setAchadas([]); }
    }, 350);
    return () => clearTimeout(t);
  }, [busca, bConversa, bDe, bAte]);

  const [msgFio, setMsgFio] = useState<Msg[]>([]);
  async function carregarFio(raiz: string) {
    const conv = ativaRef.current;
    if (!conv) return;
    const r = await api<{ mensagens: Msg[] }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conv)}&raiz=${raiz}`);
    setMsgFio(r.mensagens);
  }
  function abrirFio(raiz: string) { setFio(raiz); setMsgFio([]); void carregarFio(raiz); }

  async function alternarResolvida(m: Msg) {
    try {
      const r = await api<{ mensagem: Msg }>(`/api/chat/mensagens/${m.id}/resolver`, { method: 'POST', corpo: { resolvida: !m.resolvida } });
      rolarParaFim.current = false; juntar([r.mensagem]);
    } catch (e) { avisar((e as Error).message); }
  }

  const termo = busca.trim().toLowerCase();
  const visiveis = itens.filter((i) => {
    if (aba === 'canais' && i.tipo !== 'canal') return false;
    if (aba === 'pessoas' && i.tipo !== 'pessoa') return false;
    if (filtro === 'naoLidas' && i.naoLidas === 0) return false;
    if (filtro === 'prioridade' && i.mencoes === 0) return false;
    return !termo || i.nome.toLowerCase().includes(termo);
  });
  const nomeConversa = (id: string) => itens.find((i) => i.id === id)?.nome ?? 'Conversa';
  const totalNaoLidas = itens.reduce((s, i) => s + i.naoLidas, 0);
  const quemDigita = Object.values(digitando).map((d) => d.nome);

  if (!dados) return <p className="text-sm text-muted-foreground">Não foi possível abrir o chat. Verifique a internet e tente de novo.</p>;

  return (
    <div className="flex h-[calc(100dvh-8.5rem)] min-h-[460px] overflow-hidden rounded-xl border bg-card shadow-sm">
      {/* Coluna esquerda: abas, busca, filtros e conversas */}
      <aside className={cn('flex w-full flex-col border-r md:w-[22rem] md:shrink-0', ativa && 'max-md:hidden')}>
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <MinhaFoto eu={dados.eu} onMudou={recarregarLista} />
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold leading-tight">Chat interno</h1>
            <p className="truncate text-xs text-muted-foreground">{dados.eu.nome} · {NOMES_PERFIL[dados.eu.perfil]}</p>
          </div>
          {ehAdmin && (
            <button type="button" onClick={() => setModo(!modo)} aria-pressed={modo} title="Ver várias conversas lado a lado"
              className={cn('hidden h-10 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium md:inline-flex', modo && 'border-primary bg-primary/10')}>
              <Columns3 className="size-4" aria-hidden />Painéis
            </button>
          )}
          <span className={cn('size-2.5 rounded-full', aoVivo ? 'bg-emerald-500' : 'bg-amber-500')} title={aoVivo ? 'Ao vivo' : 'Reconectando…'} />
        </div>
        <div className="flex gap-1 border-b px-3 pt-2" role="tablist">
          {([['tudo', 'Tudo'], ['canais', 'Canais'], ['pessoas', 'Pessoas']] as const).map(([k, nome]) => (
            <button
              key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}
              className={cn('border-b-2 px-3 pb-2 text-sm font-medium transition-colors', aba === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
            >
              {nome}{k === 'tudo' && totalNaoLidas > 0 && <span className="ml-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">{totalNaoLidas}</span>}
            </button>
          ))}
        </div>
        <div className="space-y-2 border-b p-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar conversa ou mensagem"
                className="h-10 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm" aria-label="Buscar conversa ou mensagem"
              />
            </div>
            <button type="button" onClick={() => setAvancado(!avancado)} aria-label="Filtros da busca" aria-pressed={avancado}
              className={cn('inline-flex size-10 items-center justify-center rounded-md border', avancado && 'bg-accent')}>
              <SlidersHorizontal className="size-4" aria-hidden />
            </button>
          </div>
          {avancado && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select value={bConversa} onChange={(e) => setBConversa(e.target.value)} className="col-span-2 h-9 rounded-md border border-input bg-background px-2" aria-label="Buscar em">
                <option value="">Em todas as conversas</option>
                {itens.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
              </select>
              <label className="space-y-0.5">De<input type="date" value={bDe} onChange={(e) => setBDe(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2" /></label>
              <label className="space-y-0.5">Até<input type="date" value={bAte} onChange={(e) => setBAte(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2" /></label>
            </div>
          )}
          <div className="flex gap-1.5 text-xs">
            {([['todos', 'Todas'], ['naoLidas', 'Não lidas'], ['prioridade', 'Prioridade']] as const).map(([k, nome]) => (
              <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)}
                className={cn('rounded-full border px-3 py-1.5 font-medium', filtro === k ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted')}>
                {nome}
              </button>
            ))}
          </div>
          {filtro === 'prioridade' && <p className="text-[11px] text-muted-foreground">Prioridade = conversas em que alguém mencionou você (@).</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {achadas && (
            <div className="border-b">
              <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mensagens encontradas ({achadas.length})</p>
              {achadas.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">Nenhuma mensagem com “{busca.trim()}”.</p>}
              {achadas.map((m) => (
                <button key={m.id} type="button" onClick={() => { setBusca(''); if (modo) abrirPainel(m.conversa); else void abrir(m.conversa, m.id); }} className="block w-full px-4 py-2.5 text-left hover:bg-muted/60">
                  <span className="flex justify-between gap-2 text-xs text-muted-foreground"><span className="truncate font-medium">{nomeConversa(m.conversa)}</span><span>{rotuloDia(m.em)} {hora(m.em)}</span></span>
                  <span className="block truncate text-sm"><b>{m.autor}</b>: {m.texto}</span>
                </button>
              ))}
            </div>
          )}
          {visiveis.length === 0 && !achadas && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhuma conversa aqui.</p>}
          {visiveis.map((i) => (
            <button key={i.id} type="button" onClick={() => (modo ? abrirPainel(i.id) : void abrir(i.id))}
              className={cn('flex w-full items-center gap-3 border-b border-border/50 px-4 py-3 text-left transition-colors hover:bg-muted/60', (modo ? paineisValidos.includes(i.id) : ativa === i.id) && 'bg-accent')}>
              {i.tipo === 'pessoa'
                ? <Avatar nome={i.nome} usuarioId={i.usuarioId} fotoV={i.fotoV} online={i.online} />
                : <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">{i.id === 'avisos' ? <Megaphone className="size-5" aria-hidden /> : <Hash className="size-5" aria-hidden />}</span>}
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={cn('truncate text-sm', i.naoLidas > 0 ? 'font-bold' : 'font-medium')}>{i.nome}</span>
                  {i.ultima && <span className="shrink-0 text-[11px] text-muted-foreground">{horaLista(i.ultima.em)}</span>}
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-muted-foreground">
                    {i.ultima ? <><b className="font-medium">{i.ultima.autor}:</b> {i.ultima.texto}</> : i.tipo === 'pessoa' ? legendaPessoa(i) : i.descricao}
                  </span>
                  {i.naoLidas > 0 && (
                    <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold', i.mencoes > 0 ? 'bg-destructive text-white' : 'bg-primary text-primary-foreground')}>
                      {i.mencoes > 0 ? '@ ' : ''}{i.naoLidas}
                    </span>
                  )}
                </span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Direita: conversa */}
      {ehAdmin && modo && (
        <section className="hidden min-w-0 flex-1 flex-col md:flex" aria-label="Painéis de conversas">
          <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
            <span className="whitespace-nowrap font-medium">Ver ao mesmo tempo</span>
            <div className="flex gap-1" role="group" aria-label="Quantos painéis">
              {[1, 2, 3, 4].map((n) => (
                <button key={n} type="button" aria-pressed={maxPaineis === n} disabled={n < fixados.filter((f) => paineisValidos.includes(f)).length} onClick={() => mudarMax(n)}
                  className={cn('size-9 rounded-md border text-sm font-medium disabled:opacity-40', maxPaineis === n ? 'border-primary bg-primary/10' : 'hover:bg-muted')}>{n}</button>
              ))}
            </div>
            <span className="hidden text-xs text-muted-foreground 2xl:inline">Escolha conversas na lista. Alfinete = fica fixo.</span>
            {paineisValidos.length > 0 && (
              <button type="button" onClick={() => { setPaineis([]); setFixados([]); }} className="ml-auto inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-xs text-muted-foreground hover:bg-muted">Fechar todos</button>
            )}
          </div>
          {paineisValidos.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
              <Columns3 className="size-10 opacity-40" aria-hidden />
              <p className="text-sm">Escolha conversas na lista para acompanhar várias ao mesmo tempo, lado a lado.</p>
            </div>
          ) : (
            <div className={cn('grid min-h-0 flex-1 gap-px bg-border', paineisValidos.length === 1 ? 'grid-cols-1' : paineisValidos.length === 3 ? 'grid-cols-3' : 'grid-cols-2', paineisValidos.length === 4 && 'grid-rows-2')}>
              {paineisValidos.map((id) => (
                <Painel key={id} item={itens.find((i) => i.id === id)!} dados={dados} fixado={fixados.includes(id)} ouvintes={ouvintes.current}
                  onFixar={() => alternarFixo(id)} onFechar={() => fecharPainel(id)} onLida={marcarLida} onEnviada={recarregarLista}
                  onVerRespostas={(raiz) => { setModo(false); void abrir(id).then(() => abrirFio(raiz)); }} />
              ))}
            </div>
          )}
        </section>
      )}

      <section className={cn('relative flex min-w-0 flex-1 flex-col', !ativa && 'max-md:hidden', ehAdmin && modo && 'md:hidden')}>
        {!itemAtivo ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
            <Hash className="size-10 opacity-40" aria-hidden />
            <p className="text-sm">Escolha um canal ou um colega na lista para conversar.</p>
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3 border-b px-4 py-3">
              <button type="button" onClick={() => { setAtiva(null); void recarregarLista(); }} className="inline-flex size-10 items-center justify-center rounded-full hover:bg-muted md:hidden" aria-label="Voltar para a lista">
                <ArrowLeft className="size-5" aria-hidden />
              </button>
              {itemAtivo.tipo === 'pessoa'
                ? <Avatar nome={itemAtivo.nome} usuarioId={itemAtivo.usuarioId} fotoV={itemAtivo.fotoV} online={itemAtivo.online} />
                : <span className="flex size-10 items-center justify-center rounded-full bg-primary/15 text-primary">{itemAtivo.id === 'avisos' ? <Megaphone className="size-5" aria-hidden /> : <Hash className="size-5" aria-hidden />}</span>}
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold leading-tight">{itemAtivo.nome}</h2>
                <p className="truncate text-xs text-muted-foreground">
                  {itemAtivo.tipo === 'pessoa' ? `${legendaPessoa(itemAtivo)} · ${itemAtivo.online ? 'online' : 'offline'}` : itemAtivo.descricao}
                </p>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {temMais && <button type="button" onClick={() => void maisAntigas()} className="mx-auto mb-3 block rounded-full border px-4 py-1.5 text-xs text-muted-foreground hover:bg-muted">Ver mensagens anteriores</button>}
              {carregando && <p className="py-6 text-center text-sm text-muted-foreground">Carregando…</p>}
              {erro && <p className="py-6 text-center text-sm text-destructive">{erro}</p>}
              {!carregando && !erro && msgs.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma mensagem ainda. Comece a conversa!</p>}
              {msgs.map((m, idx) => (
                <div key={m.id}>
                  {(idx === 0 || diaChave(msgs[idx - 1]!.em) !== diaChave(m.em)) && (
                    <p className="my-3 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{rotuloDia(m.em)}</p>
                  )}
                  <Mensagem
                    m={m} destacada={destacar === m.id} nomes={[...dados.pessoas.map((p) => p.nome), dados.eu.nome]}
                    fotoV={m.minha ? dados.eu.fotoV : dados.pessoas.find((p) => p.usuarioId === m.autorId)?.fotoV ?? null}
                    podeResponder={itemAtivo.podePostar} onResponder={() => abrirFio(m.respostaA?.id ?? m.id)} onResolver={() => void alternarResolvida(m)}
                    onIrPara={(id) => document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
                  />
                </div>
              ))}
              {quemDigita.length > 0 && (
                <p className="mt-2 flex items-center gap-1.5 text-xs italic text-muted-foreground">
                  <span className="inline-flex gap-0.5" aria-hidden><i className="size-1 animate-bounce rounded-full bg-muted-foreground" /><i className="size-1 animate-bounce rounded-full bg-muted-foreground [animation-delay:120ms]" /><i className="size-1 animate-bounce rounded-full bg-muted-foreground [animation-delay:240ms]" /></span>
                  {quemDigita.join(', ')} {quemDigita.length > 1 ? 'estão digitando…' : 'está digitando…'}
                </p>
              )}
              <div ref={fimRef} />
            </div>

            {itemAtivo.podePostar ? (
              <Escrever
                conversa={itemAtivo.id} pessoas={dados.pessoas}
                onEnviada={(m) => { rolarParaFim.current = true; juntar([m]); void recarregarLista(); }}
              />
            ) : (
              <p className="border-t px-4 py-3 text-center text-sm text-muted-foreground">Só o Administrador posta neste canal.</p>
            )}
          </>
        )}

        {/* Resposta em thread */}
        {fio && itemAtivo && (
          <div className="absolute inset-0 z-10 flex flex-col bg-card md:left-auto md:w-[26rem] md:border-l md:shadow-xl">
            <header className="flex items-center justify-between border-b px-4 py-3">
              <h3 className="text-sm font-semibold">Conversa da mensagem</h3>
              <button type="button" onClick={() => setFio(null)} className="inline-flex size-9 items-center justify-center rounded-full hover:bg-muted" aria-label="Fechar"><X className="size-5" aria-hidden /></button>
            </header>
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-3">
              {msgFio.map((m) => (
                <Mensagem key={m.id} m={m} nomes={[...dados.pessoas.map((p) => p.nome), dados.eu.nome]} semAcoes
                  fotoV={m.minha ? dados.eu.fotoV : dados.pessoas.find((p) => p.usuarioId === m.autorId)?.fotoV ?? null}
                  podeResponder={false} onResponder={() => {}} onResolver={() => {}} onIrPara={() => {}} />
              ))}
            </div>
            <Escrever conversa={itemAtivo.id} pessoas={dados.pessoas} respostaA={fio} placeholder="Responder nesta conversa…"
              onEnviada={(m) => { juntar([m]); rolarParaFim.current = false; void carregarFio(fio); void recarregarLista(); }} />
          </div>
        )}
      </section>
    </div>
  );
}

type EventoChat = { tipo: 'msg' | 'atualizada'; conversa: string; id: string } | { tipo: 'alcancar' };

/** Um painel de acompanhamento (modo lado a lado do Administrador): mostra uma conversa e atualiza sozinho. */
function Painel({ item, dados, fixado, ouvintes, onFixar, onFechar, onLida, onEnviada, onVerRespostas }: {
  item: Item; dados: Conversas; fixado: boolean; ouvintes: Set<(e: EventoChat) => void>;
  onFixar: () => void; onFechar: () => void; onLida: (conversa: string) => Promise<void>; onEnviada: () => Promise<void>; onVerRespostas: (raiz: string) => void;
}) {
  const conversa = item.id;
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [temMais, setTemMais] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  const fim = useRef<HTMLDivElement>(null);
  const rolar = useRef(true);
  msgsRef.current = msgs;
  const nomes = useMemo(() => [...dados.pessoas.map((p) => p.nome), dados.eu.nome], [dados]);

  const juntar = useCallback((novas: Msg[]) => {
    setMsgs((atual) => {
      const mapa = new Map(atual.map((m) => [m.id, m]));
      for (const m of novas) mapa.set(m.id, m);
      return [...mapa.values()].sort((a, b) => Number(a.id) - Number(b.id));
    });
  }, []);

  useEffect(() => {
    let vivo = true;
    setCarregando(true); setErro(null); setMsgs([]);
    api<{ mensagens: Msg[]; temMais: boolean }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}`)
      .then((r) => { if (!vivo) return; rolar.current = true; setMsgs(r.mensagens); setTemMais(r.temMais); void onLida(conversa); })
      .catch((e) => { if (vivo) setErro((e as Error).message); })
      .finally(() => { if (vivo) setCarregando(false); });
    const ouvir = (e: EventoChat) => {
      if (e.tipo === 'alcancar') {
        const ult = msgsRef.current[msgsRef.current.length - 1];
        void api<{ mensagens: Msg[] }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}&depois=${ult?.id ?? 0}`)
          .then((r) => { if (vivo && r.mensagens.length) { rolar.current = true; juntar(r.mensagens); } }).catch(() => {});
        return;
      }
      if (e.conversa !== conversa) return;
      void api<{ mensagem: Msg }>(`/api/chat/mensagem/${e.id}`).then(({ mensagem }) => {
        if (!vivo) return;
        rolar.current = e.tipo === 'msg'; juntar([mensagem]);
        if (e.tipo === 'msg' && !mensagem.minha && document.visibilityState === 'visible') void onLida(conversa);
      }).catch(() => {});
    };
    ouvintes.add(ouvir);
    return () => { vivo = false; ouvintes.delete(ouvir); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversa]);

  useEffect(() => { if (rolar.current) fim.current?.scrollIntoView({ block: 'end' }); }, [msgs]);

  async function maisAntigas() {
    const primeira = msgsRef.current[0];
    if (!primeira) return;
    const r = await api<{ mensagens: Msg[]; temMais: boolean }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}&antes=${primeira.id}`);
    rolar.current = false; juntar(r.mensagens); setTemMais(r.temMais);
  }
  async function alternarResolvida(m: Msg) {
    try {
      const r = await api<{ mensagem: Msg }>(`/api/chat/mensagens/${m.id}/resolver`, { method: 'POST', corpo: { resolvida: !m.resolvida } });
      rolar.current = false; juntar([r.mensagem]);
    } catch (e) { avisar((e as Error).message); }
  }

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col bg-card', fixado && 'ring-1 ring-inset ring-primary/40')}>
      <header className="flex items-center gap-2 border-b px-3 py-2">
        {item.tipo === 'pessoa'
          ? <Avatar nome={item.nome} usuarioId={item.usuarioId} fotoV={item.fotoV} online={item.online} tamanho={32} />
          : <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">{item.id === 'avisos' ? <Megaphone className="size-4" aria-hidden /> : <Hash className="size-4" aria-hidden />}</span>}
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{item.nome}</h3>
        <button type="button" onClick={onFixar} aria-pressed={fixado} aria-label={fixado ? `Soltar ${item.nome}` : `Fixar ${item.nome}`} title={fixado ? 'Soltar painel' : 'Fixar painel'}
          className={cn('inline-flex size-9 items-center justify-center rounded-md hover:bg-muted', fixado && 'bg-primary/10 text-primary')}>
          {fixado ? <Pin className="size-4" aria-hidden /> : <PinOff className="size-4" aria-hidden />}
        </button>
        <button type="button" onClick={onFechar} aria-label={`Fechar ${item.nome}`} title="Fechar painel" className="inline-flex size-9 items-center justify-center rounded-md hover:bg-muted">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {temMais && <button type="button" onClick={() => void maisAntigas()} className="mx-auto mb-3 block rounded-full border px-4 py-1.5 text-xs text-muted-foreground hover:bg-muted">Ver mensagens anteriores</button>}
        {carregando && <p className="py-6 text-center text-sm text-muted-foreground">Carregando…</p>}
        {erro && <p className="py-6 text-center text-sm text-destructive">{erro}</p>}
        {!carregando && !erro && msgs.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma mensagem ainda.</p>}
        {msgs.map((m, idx) => (
          <div key={m.id}>
            {(idx === 0 || diaChave(msgs[idx - 1]!.em) !== diaChave(m.em)) && (
              <p className="my-3 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{rotuloDia(m.em)}</p>
            )}
            <Mensagem m={m} nomes={nomes} fotoV={m.minha ? dados.eu.fotoV : dados.pessoas.find((p) => p.usuarioId === m.autorId)?.fotoV ?? null}
              podeResponder={item.podePostar} onResponder={() => onVerRespostas(m.respostaA?.id ?? m.id)} onResolver={() => void alternarResolvida(m)}
              onIrPara={(id) => document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })} />
          </div>
        ))}
        <div ref={fim} />
      </div>
      {item.podePostar
        ? <Escrever conversa={conversa} pessoas={dados.pessoas} onEnviada={(m) => { rolar.current = true; juntar([m]); void onEnviada(); }} />
        : <p className="border-t px-3 py-2 text-center text-xs text-muted-foreground">Só o Administrador posta neste canal.</p>}
    </div>
  );
}

/** Texto com as menções (@Nome) em destaque. */
function TextoComMencoes({ texto, nomes }: { texto: string; nomes: string[] }) {
  const partes = useMemo(() => {
    const lista = [...new Set(nomes.flatMap((n) => [n, n.split(/\s+/)[0]!]))].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!lista.length) return [texto];
    return texto.split(new RegExp(`(@(?:${lista.join('|')})(?![\\p{L}\\p{N}]))`, 'giu'));
  }, [texto, nomes]);
  return <>{partes.map((p, i) => (p.startsWith('@') && i % 2 === 1 ? <span key={i} className="rounded bg-primary/15 px-0.5 font-semibold text-primary">{p}</span> : <span key={i}>{p}</span>))}</>;
}

function Mensagem({ m, nomes, fotoV, destacada, podeResponder, semAcoes, onResponder, onResolver, onIrPara }: {
  m: Msg; nomes: string[]; fotoV: number | null; destacada?: boolean; podeResponder: boolean; semAcoes?: boolean;
  onResponder: () => void; onResolver: () => void; onIrPara: (id: string) => void;
}) {
  return (
    <div id={`msg-${m.id}`} className={cn('group relative flex gap-3 rounded-lg px-2 py-1.5 transition-colors', m.mencionaMim && 'bg-primary/5', destacada && 'bg-amber-200/40 dark:bg-amber-400/20', 'hover:bg-muted/40')}>
      <Avatar nome={m.autor} usuarioId={m.autorId} fotoV={fotoV} tamanho={36} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <b className="text-sm">{m.autor}</b>
          <span className="text-[11px] text-muted-foreground">{NOMES_PERFIL[m.perfil]}</span>
          <time className="text-[11px] text-muted-foreground" dateTime={m.em} title={new Date(m.em).toLocaleString('pt-BR', { timeZone: FUSO })}>{hora(m.em)}</time>
        </p>
        {m.respostaA && !semAcoes && (
          <button type="button" onClick={() => onIrPara(m.respostaA!.id)} className="mt-1 block max-w-full truncate rounded border-l-2 border-primary/60 bg-muted/50 px-2 py-1 text-left text-xs text-muted-foreground">
            <b>{m.respostaA.autor}</b>: {m.respostaA.texto || '📷 Foto'}
          </button>
        )}
        {m.texto && <p className="mt-0.5 whitespace-pre-wrap break-words text-sm"><TextoComMencoes texto={m.texto} nomes={nomes} /></p>}
        {m.anexo && (
          <a href={`/api/chat/anexos/${m.id}`} target="_blank" rel="noreferrer" className="mt-1 inline-block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/chat/anexos/${m.id}`} alt="Foto anexada" loading="lazy" className="max-h-56 max-w-full rounded-lg border object-cover" />
          </a>
        )}
        {m.resolvida && <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" aria-hidden />Resolvida por {m.resolvida.por}</p>}
        {!semAcoes && (
          <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground md:absolute md:-top-3 md:right-2 md:mt-0 md:rounded-md md:border md:bg-card md:opacity-0 md:shadow-sm md:transition-opacity md:group-hover:opacity-100 md:group-focus-within:opacity-100">
            {podeResponder && <button type="button" onClick={onResponder} className="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted"><MessageSquareReply className="size-3.5" aria-hidden />Responder</button>}
            <button type="button" onClick={onResolver} className="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted"><CheckCircle2 className="size-3.5" aria-hidden />{m.resolvida ? 'Reabrir' : 'Resolver'}</button>
          </div>
        )}
        {!semAcoes && m.respostas > 0 && <button type="button" onClick={onResponder} className="text-xs font-medium text-primary hover:underline">{m.respostas} {m.respostas === 1 ? 'resposta' : 'respostas'} · ver conversa</button>}
      </div>
    </div>
  );
}

function Escrever({ conversa, pessoas, respostaA, placeholder, onEnviada }: {
  conversa: string; pessoas: Pessoa[]; respostaA?: string; placeholder?: string; onEnviada: (m: Msg) => void;
}) {
  const [texto, setTexto] = useState('');
  const [foto, setFoto] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const ultimoAviso = useRef(0);
  const campo = useRef<HTMLTextAreaElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const sugestao = /(?:^|\s)@([\p{L}]*)$/u.exec(texto);
  const opcoes = sugestao ? pessoas.filter((p) => p.nome.toLowerCase().startsWith(sugestao[1]!.toLowerCase())).slice(0, 5) : [];

  function mudou(v: string) {
    setTexto(v); setErro(null);
    if (v.trim() && Date.now() - ultimoAviso.current > 3000) {
      ultimoAviso.current = Date.now();
      void api('/api/chat/digitando', { method: 'POST', corpo: { conversa } }).catch(() => {});
    }
  }
  async function escolherFoto(f: File | undefined) {
    if (!f) return;
    try { setFoto(await reduzirImagem(f, 1280, false)); } catch (e) { setErro((e as Error).message); }
    if (arquivo.current) arquivo.current.value = '';
  }
  async function enviar() {
    if ((!texto.trim() && !foto) || enviando) return;
    setEnviando(true); setErro(null);
    try {
      const r = await api<{ mensagem: Msg }>('/api/chat/mensagens', { method: 'POST', corpo: { conversa, texto, respostaA, anexo: foto ? { dados: foto } : undefined } });
      setTexto(''); setFoto(null); onEnviada(r.mensagem);
    } catch (e) { setErro((e as Error).message); } finally { setEnviando(false); campo.current?.focus(); }
  }
  return (
    <div className="relative border-t p-3">
      {opcoes.length > 0 && (
        <ul className="absolute bottom-full left-3 z-20 mb-1 w-64 overflow-hidden rounded-lg border bg-card shadow-lg">
          {opcoes.map((p) => (
            <li key={p.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setTexto(texto.replace(/@[\p{L}]*$/u, `@${p.nome} `)); campo.current?.focus(); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted">
                <Avatar nome={p.nome} usuarioId={p.usuarioId} fotoV={p.fotoV} tamanho={24} />{p.nome}
              </button>
            </li>
          ))}
        </ul>
      )}
      {erro && <p className="mb-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{erro}</p>}
      {foto && (
        <div className="mb-2 flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:image/jpeg;base64,${foto}`} alt="Foto a enviar" className="size-16 rounded-md border object-cover" />
          <button type="button" onClick={() => setFoto(null)} className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted"><Trash2 className="size-4" aria-hidden />Tirar foto</button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <input ref={arquivo} type="file" accept="image/*" className="hidden" onChange={(e) => void escolherFoto(e.target.files?.[0])} />
        <button type="button" onClick={() => arquivo.current?.click()} className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border hover:bg-muted" aria-label="Anexar foto (medição ou instalação)">
          <ImagePlus className="size-5" aria-hidden />
        </button>
        <textarea
          ref={campo} value={texto} rows={1} placeholder={placeholder ?? 'Escreva uma mensagem…'} aria-label="Mensagem"
          onChange={(e) => mudou(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void enviar(); } }}
          className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-input bg-background px-3 py-2 text-sm"
        />
        <button type="button" onClick={() => void enviar()} disabled={enviando || (!texto.trim() && !foto)}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40" aria-label="Enviar">
          <Send className="size-5" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Foto de perfil de quem está logado: toque para trocar; sem foto aparecem as iniciais. */
function MinhaFoto({ eu, onMudou }: { eu: Conversas['eu']; onMudou: () => void }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [aberto, setAberto] = useState(false);
  async function trocar(f: File | undefined) {
    if (!f) return;
    try {
      await api('/api/chat/foto', { method: 'PUT', corpo: { dados: await reduzirImagem(f, 256, true, 0.85) } });
      avisar('Foto atualizada'); onMudou();
    } catch (e) { avisar((e as Error).message); }
    setAberto(false);
  }
  async function remover() {
    try { await api('/api/chat/foto', { method: 'DELETE' }); avisar('Foto removida'); onMudou(); } catch (e) { avisar((e as Error).message); }
    setAberto(false);
  }
  return (
    <div className="relative">
      <button type="button" onClick={() => setAberto(!aberto)} className="relative rounded-full" aria-label="Minha foto" aria-expanded={aberto}>
        <Avatar nome={eu.nome} usuarioId={eu.id} fotoV={eu.fotoV} tamanho={44} />
        <span className="absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full border bg-card"><Camera className="size-3" aria-hidden /></span>
      </button>
      <input ref={arquivo} type="file" accept="image/*" className="hidden" onChange={(e) => void trocar(e.target.files?.[0])} />
      {aberto && (
        <div className="absolute left-0 top-full z-20 mt-2 w-48 overflow-hidden rounded-lg border bg-card text-sm shadow-lg">
          <button type="button" onClick={() => arquivo.current?.click()} className="block w-full px-3 py-2.5 text-left hover:bg-muted">Escolher minha foto</button>
          {eu.fotoV && <button type="button" onClick={() => void remover()} className="block w-full px-3 py-2.5 text-left hover:bg-muted">Remover foto</button>}
        </div>
      )}
    </div>
  );
}
