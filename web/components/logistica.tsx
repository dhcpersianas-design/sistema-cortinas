'use client';
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/cliente';
import { cn } from '@/lib/utils';

/**
 * Logística da Agenda por proximidade (0.0.123, Gabriel 16/12/2026). O sistema SÓ SUGERE: nada é remarcado sem o clique de confirmação.
 * Base, rota do dia e sugestões: só o Presidente (a API recusa os demais). Tempo de deslocamento é ESTIMADO (sem trânsito) e não
 * mexe no intervalo de 2h30. Mapa: Leaflet com as imagens do OpenStreetMap (configurável por NEXT_PUBLIC_MAPA_TILES).
 */
export type TipoCompromisso = 'MEDICAO' | 'INSTALACAO' | 'REUNIAO' | 'TERCEIRIZADO';
type Periodo = 'MANHA' | 'TARDE' | 'DIA_TODO' | null;
type Ref = { tipo: TipoCompromisso; id: string; nomeTipo: string; rotulo: string; dia: string; de: string; ate: string; endereco: string; periodo: Periodo };
export type Sugestao = {
  chave: string; assinatura: string; mover: Ref; para: Ref;
  novo: { dia: string; de: string; ate: string; bloco: boolean; periodo: Periodo };
  antes: { km: number; min: number }; depois: { km: number; min: number }; economia: { km: number; min: number; reais: number | null };
  entreKm: number; aproximada: boolean; estimado: true;
};
type RespostaSugestoes = { semBase: boolean; baseSemLocalizacao: boolean; sugestoes: Sugestao[]; pendentes: number; semLocalizacao: number; situacao?: { chave: string; tipo: TipoCompromisso; id: string; semLocalizacao: boolean }[] };
type Problema = { cod: string; com: string; texto: string };
type RespostaRemarcar = { ok: boolean; gravado: boolean; problemas: Problema[]; novo: { dia: string; de: string; ate: string } };

const num = (n: number) => n.toFixed(1).replace('.', ',');
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const tempo = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')} min` : `${Math.round(min)} min`);
const diaCurto = (dia: string) => new Date(`${dia}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
const NOME_PERIODO = { MANHA: 'Manhã', TARDE: 'Tarde', DIA_TODO: 'Dia todo' } as const;

// ------------------------------------------------------------------ janela e mapa

function Janela({ titulo, onFechar, children, larga }: { titulo: string; onFechar: () => void; children: ReactNode; larga?: boolean }) {
  return (
    <div data-sl="fundo" className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onFechar}>
      <div data-sl="folha" role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}
        className={cn('max-h-[90vh] w-full space-y-3 overflow-y-auto rounded-t-3xl border bg-card p-5 text-sm shadow-[var(--sombra-forte)] sm:rounded-3xl', larga ? 'max-w-2xl' : 'max-w-lg')}>
        <div className="flex items-start gap-2">
          <h3 className="min-w-0 flex-1 text-lg font-semibold leading-tight">{titulo}</h3>
          <Button size="sm" variant="ghost" aria-label="Fechar" onClick={onFechar}>✕</Button>
        </div>
        {children}
      </div>
    </div>
  );
}

type Marca = { lat: number; lon: number; rotulo: string; titulo: string; base?: boolean };
const CENTRO_PADRAO: [number, number] = [-25.4284, -49.2733];

/** Mapa com marcas numeradas e o traçado da rota; no modo `editavel`, uma marca arrastável (ou clique no mapa) para corrigir o pino. */
function Mapa({ marcas, tracado, editavel, inicial, onPino }: { marcas?: Marca[]; tracado?: [number, number][] | null; editavel?: boolean; inicial?: { lat: number; lon: number } | null; onPino?: (p: { lat: number; lon: number }) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const aoPino = useRef(onPino);
  aoPino.current = onPino;
  useEffect(() => {
    let mapa: import('leaflet').Map | null = null;
    let vivo = true;
    let aoRoda: ((e: WheelEvent) => void) | null = null;
    let elRoda: HTMLDivElement | null = null;
    (async () => {
      const L = (await import('leaflet')).default;
      if (!vivo || !ref.current) return;
      mapa = L.map(ref.current, { scrollWheelZoom: false });
      // Ctrl + roda do mouse (ou pinça do touchpad) dá zoom no mapa em vez de na página; sem Ctrl a página rola normalmente.
      const el = ref.current;
      const m = mapa;
      let acumulado = 0;
      aoRoda = (e: WheelEvent) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        acumulado += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
        if (Math.abs(acumulado) < 50) return;
        const passo = acumulado < 0 ? 1 : -1;
        acumulado = 0;
        m.setZoomAround(m.mouseEventToContainerPoint(e), Math.max(m.getMinZoom(), Math.min(m.getMaxZoom(), m.getZoom() + passo)));
      };
      el.addEventListener('wheel', aoRoda, { passive: false });
      elRoda = el;
      L.tileLayer(process.env.NEXT_PUBLIC_MAPA_TILES ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
      const icone = (r: string, base?: boolean) => L.divIcon({
        className: '', iconSize: [28, 28], iconAnchor: [14, 14],
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:${base ? '#111827' : '#ea580c'};color:#fff;font:700 13px/28px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)">${r}</div>`,
      });
      const pts: [number, number][] = [];
      for (const m of marcas ?? []) { L.marker([m.lat, m.lon], { icon: icone(m.rotulo, m.base), title: m.titulo }).addTo(mapa); pts.push([m.lat, m.lon]); }
      if (tracado?.length) { L.polyline(tracado, { color: '#2563eb', weight: 4, opacity: 0.8 }).addTo(mapa); pts.push(...tracado); }
      else if ((marcas?.length ?? 0) > 1) L.polyline(marcas!.map((m) => [m.lat, m.lon] as [number, number]), { color: '#2563eb', weight: 3, opacity: 0.6, dashArray: '6 6' }).addTo(mapa);
      if (editavel) {
        const ini: [number, number] = inicial ? [inicial.lat, inicial.lon] : CENTRO_PADRAO;
        const pino = L.marker(ini, { draggable: true, icon: icone('•') }).addTo(mapa);
        const soltou = () => { const p = pino.getLatLng(); aoPino.current?.({ lat: p.lat, lon: p.lng }); };
        pino.on('dragend', soltou);
        mapa.on('click', (e) => { pino.setLatLng(e.latlng); soltou(); });
        mapa.setView(ini, inicial ? 17 : 12);
      } else if (pts.length) mapa.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
      else mapa.setView(CENTRO_PADRAO, 11);
    })();
    return () => { vivo = false; if (aoRoda) elRoda?.removeEventListener('wheel', aoRoda); mapa?.remove(); };
  }, [marcas, tracado, editavel, inicial]);
  return <div ref={ref} className="h-72 w-full overflow-hidden rounded-2xl border bg-muted sm:h-80" />;
}

// ------------------------------------------------------------------ sugestão (cartão e aceite)

function CartaoSugestao({ s, onAceitar, onRecusar, ocupado }: { s: Sugestao; onAceitar: () => void; onRecusar: () => void; ocupado?: boolean }) {
  const q = s.novo;
  return (
    <div className="space-y-2 rounded-2xl border bg-background p-3.5">
      <p className="font-medium">
        Passar a {s.mover.nomeTipo.toLowerCase()} de {s.mover.rotulo} ({diaCurto(s.mover.dia)}, {s.mover.periodo ? NOME_PERIODO[s.mover.periodo].toLowerCase() : s.mover.de}) para{' '}
        {diaCurto(q.dia)}, {q.bloco && q.periodo ? NOME_PERIODO[q.periodo].toLowerCase() : `${q.de} às ${q.ate}`}
      </p>
      <p className="text-muted-foreground">
        No mesmo dia da {s.para.nomeTipo.toLowerCase()} de {s.para.rotulo} ({s.para.periodo ? NOME_PERIODO[s.para.periodo].toLowerCase() : `${s.para.de}`}), a {num(s.entreKm)} km de rua uma da outra.
      </p>
      <p>
        <strong>Economia estimada: {num(Math.max(0, s.economia.km))} km e {tempo(Math.max(0, s.economia.min))}</strong>
        {s.economia.reais !== null && <> (cerca de {reais(Math.max(0, s.economia.reais))} de combustível)</>}
        <span className="text-muted-foreground"> · rota inteira dos dois dias: de {num(s.antes.km)} km para {num(s.depois.km)} km</span>
      </p>
      <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
        <span className="rounded-full bg-muted px-2 py-0.5">Tempo estimado, sem trânsito</span>
        {s.aproximada && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-800 dark:text-amber-300">Aproximada: baseada só no CEP</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={ocupado} onClick={onAceitar}>Aceitar</Button>
        <Button size="sm" variant="outline" disabled={ocupado} onClick={onRecusar}>Recusar</Button>
      </div>
    </div>
  );
}

/** Aceitar abre a remarcação já preenchida e revalida (conflito, 2h30, visita antes da instalação). Só grava no clique de Confirmar. */
function ModalAceitar({ s, onFechar, onFeito }: { s: Sugestao; onFechar: () => void; onFeito: () => void }) {
  const [dia, setDia] = useState(s.novo.dia);
  const [hora, setHora] = useState(s.novo.de);
  const [conf, setConf] = useState<RespostaRemarcar | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const corpo = (confirmar: boolean) => ({ tipo: s.mover.tipo, id: s.mover.id, dia, hora: s.novo.bloco ? null : hora, confirmar });

  useEffect(() => {
    let vivo = true;
    setConf(null);
    const t = setTimeout(() => {
      api<RespostaRemarcar>('/api/logistica/remarcar', { method: 'POST', corpo: corpo(false) })
        .then((r) => { if (vivo) { setConf(r); setErro(null); } })
        .catch((e: Error) => { if (vivo) setErro(e.message); });
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dia, hora]);

  async function confirmar() {
    setGravando(true); setErro(null);
    try { await api<RespostaRemarcar>('/api/logistica/remarcar', { method: 'POST', corpo: corpo(true) }); onFeito(); }
    catch (e) { setErro((e as Error).message); }
    setGravando(false);
  }
  return (
    <Janela titulo="Remarcar para agrupar" onFechar={onFechar}>
      <p>{s.mover.nomeTipo} de <strong>{s.mover.rotulo}</strong>, hoje em {diaCurto(s.mover.dia)} {s.mover.periodo ? NOME_PERIODO[s.mover.periodo].toLowerCase() : `às ${s.mover.de}`}.</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">Novo dia<Input type="date" value={dia} onChange={(e) => setDia(e.target.value)} /></label>
        {s.novo.bloco
          ? <div className="flex flex-col gap-1"><span>Período</span><span className="flex h-10 items-center font-medium">{s.novo.periodo ? NOME_PERIODO[s.novo.periodo] : ''}</span></div>
          : <label className="flex flex-col gap-1">Novo horário<Input type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></label>}
      </div>
      {conf?.ok && <p className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-2 py-1 text-emerald-800 dark:text-emerald-300">Conferido: sem conflito, com 2h30 de intervalo e a visita antes da instalação ({conf.novo.de} às {conf.novo.ate}).</p>}
      {conf && !conf.ok && (
        <ul className="space-y-1">{conf.problemas.map((p, i) => <li key={i} className="rounded-lg border border-red-500/60 bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300">{p.texto}</li>)}</ul>
      )}
      {erro && <p className="rounded-lg border border-red-500/50 bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300">{erro}</p>}
      <p className="text-xs text-muted-foreground">Nada é alterado até você clicar em Confirmar. O intervalo de 2h30 continua valendo; o tempo de deslocamento é só informação.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!conf?.ok || gravando} onClick={confirmar}>Confirmar remarcação</Button>
        <Button variant="outline" onClick={onFechar}>Voltar</Button>
      </div>
    </Janela>
  );
}

/** Lista de cartões com Aceitar/Recusar; usada no bloco da semana, no painel do compromisso e no aviso ao salvar. */
function ListaSugestoes({ lista, onMudou }: { lista: Sugestao[]; onMudou: () => void }) {
  const [aceitando, setAceitando] = useState<Sugestao | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function recusar(s: Sugestao) {
    setOcupado(true); setErro(null);
    try { await api('/api/logistica/recusar', { method: 'POST', corpo: { a: { tipo: s.mover.tipo, id: s.mover.id }, b: { tipo: s.para.tipo, id: s.para.id } } }); onMudou(); }
    catch (e) { setErro((e as Error).message); }
    setOcupado(false);
  }
  return (
    <div className="space-y-2">
      {erro && <p className="text-red-600">{erro}</p>}
      {lista.map((s) => <CartaoSugestao key={s.chave} s={s} ocupado={ocupado} onAceitar={() => setAceitando(s)} onRecusar={() => recusar(s)} />)}
      {aceitando && <ModalAceitar s={aceitando} onFechar={() => setAceitando(null)} onFeito={() => { setAceitando(null); onMudou(); }} />}
    </div>
  );
}

// ------------------------------------------------------------------ bloco "Oportunidades de agrupar" (Agenda da semana)

export function OportunidadesAgrupar({ de, ate, recarregar, onMudou, onConfigurar }: { de: string; ate: string; recarregar: number; onMudou: () => void; onConfigurar: () => void }) {
  const [r, setR] = useState<RespostaSugestoes | null>(null);
  const [aberto, setAberto] = useState(true);
  const [buscando, setBuscando] = useState(false);
  const carregar = useCallback(async () => {
    try { setR(await api<RespostaSugestoes>(`/api/logistica/oportunidades?de=${de}&ate=${ate}`)); } catch { setR(null); }
  }, [de, ate]);
  useEffect(() => { void carregar(); }, [carregar, recarregar]);

  // Ação do Presidente: localiza e calcula as distâncias que faltam (um compromisso por vez, respeitando o limite dos provedores).
  async function buscar() {
    setBuscando(true);
    for (const x of (r?.situacao ?? []).filter((c) => c.semLocalizacao).slice(0, 8)) await api(`/api/logistica/sugestoes?tipo=${x.tipo}&id=${x.id}`).catch(() => {});
    if ((r?.pendentes ?? 0) > 0) { const c = r?.situacao?.[0]; if (c) await api(`/api/logistica/sugestoes?tipo=${c.tipo}&id=${c.id}`).catch(() => {}); }
    await carregar();
    setBuscando(false);
  }
  if (!r) return null;
  if (r.semBase) {
    return (
      <p className="rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">
        Logística por proximidade: cadastre o seu endereço de partida para ver sugestões de agrupar compromissos próximos.{' '}
        <button type="button" className="font-medium text-primary underline" onClick={onConfigurar}>Cadastrar a base</button>
      </p>
    );
  }
  const falta = r.pendentes > 0 || r.semLocalizacao > 0;
  if (!r.sugestoes.length && !falta && !r.baseSemLocalizacao) return null;
  return (
    <section aria-label="Oportunidades de agrupar" className="overflow-hidden rounded-3xl border bg-card shadow-[var(--sombra)]">
      <button type="button" aria-expanded={aberto} onClick={() => setAberto(!aberto)} className="flex w-full items-center gap-2 border-b bg-muted/30 px-4 py-2.5 text-left text-sm font-semibold">
        <span className="flex-1">Oportunidades de agrupar</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">{r.sugestoes.length}</span>
        <span aria-hidden>{aberto ? '▾' : '▸'}</span>
      </button>
      {aberto && (
        <div className="space-y-2 p-3 text-sm">
          {r.baseSemLocalizacao && <p className="text-amber-700 dark:text-amber-400">Não foi possível localizar a base no mapa. <button type="button" className="underline" onClick={onConfigurar}>Conferir a base</button></p>}
          <ListaSugestoes lista={r.sugestoes} onMudou={() => { void carregar(); onMudou(); }} />
          {falta && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {r.semLocalizacao > 0 && <span>{r.semLocalizacao} compromisso(s) ainda sem localização.</span>}
              {r.pendentes > 0 && <span>{r.pendentes} par(es) esperando o cálculo das distâncias.</span>}
              <Button size="sm" variant="outline" disabled={buscando} onClick={buscar}>{buscando ? 'Buscando…' : 'Buscar localizações e distâncias'}</Button>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ aviso ao salvar (global) e painel do compromisso

/** Chame depois de criar/editar medição, instalação ou serviço terceirizado: se houver o que agrupar, abre a sugestão. */
export const avisarProximidade = (tipo: TipoCompromisso, id: string) => {
  if (typeof window !== 'undefined' && id) window.dispatchEvent(new CustomEvent('logistica-verificar', { detail: { tipo, id } }));
};

export function SugestoesAoSalvar() {
  const [lista, setLista] = useState<Sugestao[]>([]);
  useEffect(() => {
    const ouvir = (ev: Event) => {
      const { tipo, id } = (ev as CustomEvent<{ tipo: TipoCompromisso; id: string }>).detail;
      // Pode demorar (procura o endereço no provedor); a tela de quem salvou não espera por isto.
      api<RespostaSugestoes>(`/api/logistica/sugestoes?tipo=${tipo}&id=${id}`).then((r) => { if (r.sugestoes.length) setLista(r.sugestoes); }).catch(() => {});
    };
    window.addEventListener('logistica-verificar', ouvir);
    return () => window.removeEventListener('logistica-verificar', ouvir);
  }, []);
  if (!lista.length) return null;
  return (
    <Janela titulo="Dá para agrupar este compromisso" onFechar={() => setLista([])} larga>
      <ListaSugestoes lista={lista} onMudou={() => { setLista([]); window.dispatchEvent(new Event('logistica-mudou')); }} />
    </Janela>
  );
}

type LocalInfo = {
  tipo: TipoCompromisso; id: string; proprio: boolean; texto: string; textoCadastro: string; temEndereco: boolean;
  situacao: 'OK' | 'PENDENTE' | 'SEM_LOCALIZACAO'; origem: 'CEP' | 'ENDERECO' | 'MANUAL' | null; precisao: string; ponto: { lat: number; lon: number } | null; podeAjustarPino: boolean;
  endereco: { cep?: string | null; logradouro?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null };
};
const vazioEnd = { cep: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '' };

/** Endereço do compromisso (herda o do cliente; pode trocar só neste compromisso), precisão do ponto e ajuste do pino. */
export function LocalCompromisso({ tipo, id, onMudou }: { tipo: TipoCompromisso; id: string; onMudou?: () => void }) {
  const [l, setL] = useState<LocalInfo | null>(null);
  const [editando, setEditando] = useState(false);
  const [f, setF] = useState(vazioEnd);
  const [pino, setPino] = useState(false);
  const [novoPino, setNovoPino] = useState<{ lat: number; lon: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(() => api<LocalInfo>(`/api/logistica/local/${tipo}/${id}`).then(setL).catch(() => setL(null)), [tipo, id]);
  useEffect(() => { void carregar(); }, [carregar]);
  if (!l) return null;

  async function enviar(fn: () => Promise<LocalInfo>) {
    setOcupado(true); setErro(null);
    try { setL(await fn()); setEditando(false); setPino(false); onMudou?.(); } catch (e) { setErro((e as Error).message); }
    setOcupado(false);
  }
  const cor = l.situacao === 'OK' ? (l.origem === 'CEP' ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300') : 'bg-muted text-muted-foreground';
  return (
    <div className="space-y-2 rounded-2xl border bg-background p-3.5">
      <p className="text-xs font-semibold uppercase text-muted-foreground">Endereço deste compromisso</p>
      <p>{l.texto || 'Sem endereço cadastrado'} <span className="text-xs text-muted-foreground">({l.proprio ? 'próprio deste compromisso' : 'do cadastro'})</span></p>
      <p className={cn('inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold', cor)}>{l.precisao}</p>
      {erro && <p className="text-red-600">{erro}</p>}
      {editando ? (
        <form className="grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); void enviar(() => api<LocalInfo>(`/api/logistica/local/${tipo}/${id}`, { method: 'PUT', corpo: { endereco: f } })); }}>
          <label className="flex flex-col gap-1">CEP<Input value={f.cep} inputMode="numeric" maxLength={9} onChange={(e) => setF({ ...f, cep: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Número<Input value={f.numero} maxLength={20} onChange={(e) => setF({ ...f, numero: e.target.value })} /></label>
          <label className="col-span-2 flex flex-col gap-1">Rua<Input value={f.logradouro} maxLength={160} onChange={(e) => setF({ ...f, logradouro: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Bairro<Input value={f.bairro} maxLength={100} onChange={(e) => setF({ ...f, bairro: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Cidade<Input value={f.cidade} maxLength={100} onChange={(e) => setF({ ...f, cidade: e.target.value })} /></label>
          <label className="flex flex-col gap-1">UF<Input value={f.uf} maxLength={2} onChange={(e) => setF({ ...f, uf: e.target.value.toUpperCase() })} /></label>
          <p className="col-span-2 text-xs text-muted-foreground">Vale só para este compromisso; o cadastro do cliente não muda. Ao trocar o endereço, o pino é calculado de novo.</p>
          <div className="col-span-2 flex gap-2"><Button size="sm" disabled={ocupado}>Salvar endereço</Button><Button size="sm" type="button" variant="outline" onClick={() => setEditando(false)}>Cancelar</Button></div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => { setF({ ...vazioEnd, ...Object.fromEntries(Object.entries(l.endereco).map(([k, v]) => [k, v ?? ''])) }); setEditando(true); }}>Trocar o endereço só neste compromisso</Button>
          {l.proprio && <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => enviar(() => api<LocalInfo>(`/api/logistica/local/${tipo}/${id}`, { method: 'PUT', corpo: { endereco: null } }))}>Voltar ao endereço do cadastro</Button>}
          {l.podeAjustarPino && <Button size="sm" variant="outline" onClick={() => { setNovoPino(l.ponto); setPino(true); }}>Ajustar pino no mapa</Button>}
        </div>
      )}
      {pino && (
        <Janela titulo="Ajustar o pino no mapa" onFechar={() => setPino(false)}>
          <Mapa editavel inicial={l.ponto} onPino={setNovoPino} />
          <p className="text-xs text-muted-foreground">Arraste o pino ou toque no mapa. O ajuste manual manda sobre o automático e não é sobrescrito.</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!novoPino || ocupado} onClick={() => enviar(() => api<LocalInfo>(`/api/logistica/local/${tipo}/${id}/pino`, { method: 'PUT', corpo: { pino: novoPino } }))}>Salvar pino</Button>
            {l.origem === 'MANUAL' && <Button variant="outline" disabled={ocupado} onClick={() => enviar(() => api<LocalInfo>(`/api/logistica/local/${tipo}/${id}/pino`, { method: 'PUT', corpo: { pino: null } }))}>Voltar ao automático</Button>}
          </div>
        </Janela>
      )}
    </div>
  );
}

/** Sugestões de agrupar para UM compromisso (ao abrir o registro). Só o Presidente. */
export function SugestoesDoCompromisso({ tipo, id }: { tipo: TipoCompromisso; id: string }) {
  const [r, setR] = useState<RespostaSugestoes | null | 'erro'>(null);
  const carregar = useCallback(() => api<RespostaSugestoes>(`/api/logistica/sugestoes?tipo=${tipo}&id=${id}`).then(setR).catch(() => setR('erro')), [tipo, id]);
  useEffect(() => { void carregar(); }, [carregar]);
  if (!r || r === 'erro' || r.semBase || tipo === 'REUNIAO') return null;
  if (!r.sugestoes.length) return <p className="text-xs text-muted-foreground">Nenhum compromisso próximo que valha agrupar com este.</p>;
  return <div className="space-y-2"><p className="text-xs font-semibold uppercase text-muted-foreground">Sugestão de agrupar</p><ListaSugestoes lista={r.sugestoes} onMudou={() => { void carregar(); window.dispatchEvent(new Event('logistica-mudou')); }} /></div>;
}

// ------------------------------------------------------------------ mapa do dia

type Parada = {
  tipo: TipoCompromisso; id: string; nomeTipo: string; rotulo: string; endereco: string; de: string; ate: string; bloco: boolean; lat: number | null; lon: number | null;
  origem: string | null; aproximada: boolean; semLocalizacao: boolean; trechoKm: number | null; trechoMin: number | null;
};
type Rota = {
  dia: string; base: { lat: number; lon: number; endereco: string } | null; semBase: boolean; baseSemLocalizacao: boolean; paradas: Parada[];
  volta: { km: number; min: number } | null; total: { km: number; min: number; reais: number | null } | null; tracado: [number, number][] | null;
  combustivel: { consumoKmL: number; preco: number; atualizadoEm: string | null } | null;
};

export function MapaDoDia({ dia, onFechar }: { dia: string; onFechar: () => void }) {
  const [r, setR] = useState<Rota | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => { api<Rota>(`/api/logistica/rota?dia=${dia}`).then(setR).catch((e: Error) => setErro(e.message)); }, [dia]);
  const marcas: Marca[] = r ? [
    ...(r.base ? [{ lat: r.base.lat, lon: r.base.lon, rotulo: 'B', titulo: 'Base (saída e volta)', base: true }] : []),
    ...r.paradas.filter((p) => p.lat !== null).map((p, i) => ({ lat: p.lat!, lon: p.lon!, rotulo: String(i + 1), titulo: `${p.de} ${p.rotulo}` })),
  ] : [];
  return (
    <Janela titulo={`Mapa do dia · ${diaCurto(dia)}`} onFechar={onFechar} larga>
      {erro && <p className="text-red-600">{erro}</p>}
      {!r && !erro && <p className="text-muted-foreground">Montando a rota…</p>}
      {r && (
        <>
          {r.semBase && <p className="rounded-lg border border-amber-500/60 bg-amber-500/10 px-2 py-1">Cadastre a base (ponto de partida) em Logística para ver a rota completa.</p>}
          {r.baseSemLocalizacao && <p className="rounded-lg border border-amber-500/60 bg-amber-500/10 px-2 py-1">Não foi possível localizar a base no mapa. Confira o endereço em Logística.</p>}
          <Mapa marcas={marcas} tracado={r.tracado} />
          {!r.paradas.length && <p className="text-muted-foreground">Nenhuma instalação, visita ou serviço seu neste dia.</p>}
          <ol className="space-y-2">
            {r.base && r.paradas.length > 0 && <li className="flex gap-2"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gray-900 text-xs font-bold text-white">B</span><span>Saída da base</span></li>}
            {r.paradas.map((p, i) => (
              <li key={`${p.tipo}${p.id}`} className="space-y-0.5">
                {p.trechoMin !== null && <p className="pl-8 text-xs text-muted-foreground">↓ {num(p.trechoKm ?? 0)} km · cerca de {tempo(p.trechoMin)} <em>(estimado, sem trânsito)</em></p>}
                <div className="flex gap-2">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-orange-600 text-xs font-bold text-white">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{p.bloco ? `${p.de}–${p.ate}` : p.de} · {p.nomeTipo}: {p.rotulo}</span>
                    <span className="block text-xs text-muted-foreground">{p.endereco || 'Sem endereço'}</span>
                    {p.semLocalizacao && <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">Sem localização: fora da rota</span>}
                    {p.aproximada && <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">Aproximada (CEP)</span>}
                  </span>
                </div>
              </li>
            ))}
            {r.volta && <li className="space-y-0.5"><p className="pl-8 text-xs text-muted-foreground">↓ {num(r.volta.km)} km · cerca de {tempo(r.volta.min)} <em>(estimado)</em></p><div className="flex gap-2"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gray-900 text-xs font-bold text-white">B</span><span>Volta à base</span></div></li>}
          </ol>
          {r.total && (
            <p className="rounded-lg border bg-muted/40 px-3 py-2">
              <strong>Total do dia: {num(r.total.km)} km e cerca de {tempo(r.total.min)} de deslocamento</strong> (estimado)
              {r.total.reais !== null && r.combustivel && <> · combustível ≈ {reais(r.total.reais)} (consumo {num(r.combustivel.consumoKmL)} km/l, preço do litro {reais(r.combustivel.preco)}{r.combustivel.atualizadoEm ? `, atualizado em ${new Date(`${r.combustivel.atualizadoEm}T12:00:00`).toLocaleDateString('pt-BR')}` : ''})</>}
            </p>
          )}
          <p className="text-xs text-muted-foreground">O tempo vem do cálculo de rotas sem trânsito e serve só de informação: o intervalo de 2h30 entre compromissos continua sendo a regra.</p>
        </>
      )}
    </Janela>
  );
}

// ------------------------------------------------------------------ configurações da logística (base, raio, combustível)

type ConfigInfo = {
  base: { cep: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; lat: number | null; lon: number | null; origem: string | null; status: string } | null;
  raioKm: number; economiaMinKm: number; economiaMinMin: number; consumoKmL: number | null; precoCombustivel: number | null; precoAtualizadoEm: string | null;
};
const numBR = (s: string) => Number(s.trim().replace(',', '.'));

export function ConfigLogistica({ onFechar, onMudou }: { onFechar: () => void; onMudou: () => void }) {
  const [c, setC] = useState<ConfigInfo | null>(null);
  const [base, setBase] = useState(vazioEnd);
  const [raio, setRaio] = useState('15');
  const [minKm, setMinKm] = useState('10');
  const [minMin, setMinMin] = useState('30');
  const [consumo, setConsumo] = useState('');
  const [preco, setPreco] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [pino, setPino] = useState(false);
  const [novoPino, setNovoPino] = useState<{ lat: number; lon: number } | null>(null);
  const aplicar = (x: ConfigInfo) => {
    setC(x);
    setBase({ ...vazioEnd, ...Object.fromEntries(Object.entries(x.base ?? {}).filter(([k]) => k in vazioEnd).map(([k, v]) => [k, v ?? ''])) });
    setRaio(String(x.raioKm).replace('.', ',')); setMinKm(String(x.economiaMinKm).replace('.', ',')); setMinMin(String(x.economiaMinMin));
    setConsumo(x.consumoKmL ? String(x.consumoKmL).replace('.', ',') : ''); setPreco(x.precoCombustivel ? String(x.precoCombustivel).replace('.', ',') : '');
  };
  useEffect(() => { api<ConfigInfo>('/api/logistica/config').then(aplicar).catch((e: Error) => setErro(e.message)); }, []);

  async function salvar() {
    setSalvando(true); setErro(null); setMsg(null);
    try {
      const temBase = Object.values(base).some((v) => v.trim());
      const corpo = {
        ...(temBase ? { base } : {}), raioKm: numBR(raio), economiaMinKm: numBR(minKm), economiaMinMin: Math.round(numBR(minMin)),
        consumoKmL: consumo.trim() ? numBR(consumo) : null, precoCombustivel: preco.trim() ? numBR(preco) : null,
      };
      if ([corpo.raioKm, corpo.economiaMinKm, corpo.economiaMinMin].some((n) => !Number.isFinite(n))) throw new Error('Confira o raio e a economia mínima.');
      if ((corpo.consumoKmL !== null && !Number.isFinite(corpo.consumoKmL)) || (corpo.precoCombustivel !== null && !Number.isFinite(corpo.precoCombustivel))) throw new Error('Confira o consumo e o preço do combustível.');
      aplicar(await api<ConfigInfo>('/api/logistica/config', { method: 'PUT', corpo }));
      setMsg('Configurações salvas.'); onMudou();
    } catch (e) { setErro((e as Error).message); }
    setSalvando(false);
  }
  const situacao = !c?.base ? 'Base ainda não cadastrada.'
    : c.base.status === 'OK' ? (c.base.origem === 'MANUAL' ? 'Base localizada (pino ajustado à mão).' : c.base.origem === 'CEP' ? 'Base localizada pelo CEP (aproximada). Se quiser, ajuste o pino no mapa.' : 'Base localizada pelo endereço.')
      : c.base.status === 'SEM_LOCALIZACAO' ? 'Não foi possível localizar a base: confira o endereço ou ajuste o pino no mapa.' : 'Base ainda não localizada (o provedor pode estar fora do ar; tentaremos de novo ao salvar).';
  return (
    <Janela titulo="Logística por proximidade" onFechar={onFechar} larga>
      {!c && !erro && <p className="text-muted-foreground">Carregando…</p>}
      {c && (
        <div className="space-y-4">
          <section className="space-y-2">
            <h4 className="font-semibold">Base (ponto de partida e de volta da rota)</h4>
            <p className="text-xs text-muted-foreground">É o seu endereço de partida. Só o Presidente vê a base e a rota do dia; Funcionário e Atendente não. Aos serviços de mapa vai só rua, número, bairro, cidade e CEP.</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">CEP<Input value={base.cep} inputMode="numeric" maxLength={9} onChange={(e) => setBase({ ...base, cep: e.target.value })} /></label>
              <label className="flex flex-col gap-1">Número<Input value={base.numero} maxLength={20} onChange={(e) => setBase({ ...base, numero: e.target.value })} /></label>
              <label className="col-span-2 flex flex-col gap-1">Rua<Input value={base.logradouro} maxLength={160} onChange={(e) => setBase({ ...base, logradouro: e.target.value })} /></label>
              <label className="flex flex-col gap-1">Bairro<Input value={base.bairro} maxLength={100} onChange={(e) => setBase({ ...base, bairro: e.target.value })} /></label>
              <label className="flex flex-col gap-1">Cidade<Input value={base.cidade} maxLength={100} onChange={(e) => setBase({ ...base, cidade: e.target.value })} /></label>
              <label className="flex flex-col gap-1">UF<Input value={base.uf} maxLength={2} onChange={(e) => setBase({ ...base, uf: e.target.value.toUpperCase() })} /></label>
            </div>
            <p className="text-xs">{situacao}</p>
            {c.base && <Button size="sm" variant="outline" onClick={() => { setNovoPino(c.base?.lat !== null && c.base?.lat !== undefined && c.base.lon !== null ? { lat: c.base.lat, lon: c.base.lon } : null); setPino(true); }}>Ajustar pino da base no mapa</Button>}
          </section>
          <section className="space-y-2">
            <h4 className="font-semibold">Quando sugerir</h4>
            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-1">Raio (km por rua)<Input value={raio} inputMode="decimal" onChange={(e) => setRaio(e.target.value)} /></label>
              <label className="flex flex-col gap-1">Economia mínima (km)<Input value={minKm} inputMode="decimal" onChange={(e) => setMinKm(e.target.value)} /></label>
              <label className="flex flex-col gap-1">ou (minutos)<Input value={minMin} inputMode="numeric" onChange={(e) => setMinMin(e.target.value)} /></label>
            </div>
            <p className="text-xs text-muted-foreground">Só avisa se a economia na rota inteira dos dois dias chegar a pelo menos um desses mínimos.</p>
          </section>
          <section className="space-y-2">
            <h4 className="font-semibold">Combustível (opcional)</h4>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">Consumo do carro (km por litro)<Input value={consumo} inputMode="decimal" placeholder="Ex.: 10" onChange={(e) => setConsumo(e.target.value)} /></label>
              <label className="flex flex-col gap-1">Preço do litro (R$)<Input value={preco} inputMode="decimal" placeholder="Ex.: 6,00" onChange={(e) => setPreco(e.target.value)} /></label>
            </div>
            <p className="text-xs text-muted-foreground">
              {c.consumoKmL && c.precoCombustivel
                ? `Preço atualizado em ${c.precoAtualizadoEm ? new Date(`${c.precoAtualizadoEm}T12:00:00`).toLocaleDateString('pt-BR') : '—'}. Atualize sempre que o preço mudar: a data é a do dia em que você salva.`
                : 'Sem consumo e preço o sistema mostra só km e minutos; nenhum valor em R$ é inventado.'}
            </p>
          </section>
          {erro && <p className="rounded-lg border border-red-500/50 bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300">{erro}</p>}
          {msg && <p className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-2 py-1 text-emerald-800 dark:text-emerald-300">{msg}</p>}
          <div className="flex gap-2"><Button disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar'}</Button><Button variant="outline" onClick={onFechar}>Fechar</Button></div>
        </div>
      )}
      {erro && !c && <p className="text-red-600">{erro}</p>}
      {pino && (
        <Janela titulo="Ajustar o pino da base" onFechar={() => setPino(false)}>
          <Mapa editavel inicial={novoPino} onPino={setNovoPino} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={!novoPino} onClick={async () => { try { aplicar(await api<ConfigInfo>('/api/logistica/config/pino', { method: 'PUT', corpo: { pino: novoPino } })); setPino(false); onMudou(); } catch (e) { setErro((e as Error).message); } }}>Salvar pino</Button>
            <Button variant="outline" onClick={async () => { try { aplicar(await api<ConfigInfo>('/api/logistica/config/pino', { method: 'PUT', corpo: { pino: null } })); setPino(false); onMudou(); } catch (e) { setErro((e as Error).message); } }}>Voltar ao automático</Button>
          </div>
        </Janela>
      )}
    </Janela>
  );
}
