'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Banknote, Bot, CalendarDays, Camera, CheckCircle2, EyeOff, FileText, Hash, Landmark, Megaphone, MessageCircle, ShoppingCart, Star, Tag, Users, Wrench, MessageSquareReply, Mic, Paperclip, Pin, PinOff, Send, Smile, Trash2, X } from 'lucide-react';
import { api } from '@/lib/cliente';
import { NOMES_PERFIL, type Perfil } from '@/lib/perfis';
import { cn } from '@/lib/utils';
import { avisar } from '@/components/aviso-flutuante';
import { Avatar } from './avatar';
import { ACEITA, ArquivoDaMensagem, duracaoLegivel, enviarArquivo, tamanhoLegivel, useGravador, validarArquivo, type ArquivoMsg } from './anexos';

/**
 * Peças do chat interno usadas na tela cheia (/chat), nos painéis do Administrador e no balão flutuante
 * (Gabriel, 09/12/2026). Mensagem = nome em negrito, texto abaixo e hora:minuto. Nunca aparece o login.
 */
export type Resumo = {
  naoLidas: number; mencoes: number; ultimaId: number; ultima: { autor: string; texto: string; em: string } | null;
  fixadaEm: string | null; oculta: boolean;
};
export type Canal = Resumo & { tipo: 'canal'; id: string; nome: string; descricao: string; icone: string; podePostar: boolean };
export type Pessoa = Resumo & {
  tipo: 'pessoa'; id: string; usuarioId: string; nome: string; cargo: string | null; perfil: Perfil; online: boolean; fotoV: number | null; podePostar: boolean;
};
export type Conversas = { eu: { id: string; nome: string; perfil: Perfil; fotoV: number | null }; canais: Canal[]; pessoas: Pessoa[] };
export type Msg = {
  id: string; conversa: string; autorId: string; autor: string; perfil: Perfil; texto: string; em: string; minha: boolean;
  respostaA: { id: string; autor: string; texto: string; apagada?: boolean } | null; respostas: number; mencionaMim: boolean; anexo: boolean; arquivo: ArquivoMsg | null;
  resolvida: { em: string; por: string } | null; apagada: { em: string; por: string } | null;
  /** Aviso automático do sistema (remetente "Sistema") e etiqueta colorida do setor (ex.: FINANCEIRO). */
  sistema: boolean; etiqueta: { setor: string; nome: string; cor: string } | null;
};
export type Item = Canal | Pessoa;
export type EventoChat = { tipo: 'msg' | 'atualizada'; conversa: string; id: string } | { tipo: 'alcancar' };

/** Cargo e perfil, sem repetir quando são iguais. */
export const legendaPessoa = (p: Pessoa) => p.usuarioId === '00000000-0000-0000-0000-000000000000' ? 'Avisos automáticos' : (p.cargo && p.cargo.toLowerCase() !== NOMES_PERFIL[p.perfil].toLowerCase() ? `${p.cargo} · ${NOMES_PERFIL[p.perfil]}` : NOMES_PERFIL[p.perfil]);
const FUSO = 'America/Sao_Paulo';
export const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
export const diaChave = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: FUSO });
export function rotuloDia(iso: string) {
  const d = diaChave(iso);
  const hoje = diaChave(new Date().toISOString());
  const ontem = diaChave(new Date(Date.now() - 86_400_000).toISOString());
  return d === hoje ? 'Hoje' : d === ontem ? 'Ontem' : new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: FUSO });
}
export const horaLista = (iso: string) => (diaChave(iso) === diaChave(new Date().toISOString()) ? hora(iso) : new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO }));

/** Lista na ordem que a pessoa espera: fixadas no topo (a mais recente fixada primeiro), depois pela última mensagem; ocultas à parte. */
export function organizar(itens: Item[]) {
  const porNome = (a: Item, b: Item) => a.nome.localeCompare(b.nome, 'pt-BR');
  const recente = (a: Item, b: Item) => (b.ultima?.em ?? '').localeCompare(a.ultima?.em ?? '') || porNome(a, b);
  const visiveis = itens.filter((i) => !i.oculta);
  return {
    fixadas: visiveis.filter((i) => i.fixadaEm).sort((a, b) => b.fixadaEm!.localeCompare(a.fixadaEm!)),
    recentes: visiveis.filter((i) => !i.fixadaEm).sort(recente),
    ocultas: itens.filter((i) => i.oculta).sort(porNome),
  };
}

export async function mudarPreferencia(conversa: string, mudanca: { fixada?: boolean; oculta?: boolean }) {
  await api('/api/chat/conversas/preferencia', { method: 'POST', corpo: { conversa, ...mudanca } });
}

const EMOJIS = ['👍', '👏', '😀', '😂', '🙏', '✅', '❤️', '🎉'];

/** Um painel de conversa: mensagens ao vivo + campo de escrever. Usado no modo lado a lado do Administrador e no balão. */
export function Painel({ item, dados, fixado, ouvintes, cabecalho, onFixar, onFechar, onLida, onEnviada, onVerRespostas }: {
  item: Item; dados: Conversas; fixado?: boolean; ouvintes: Set<(e: EventoChat) => void>; cabecalho?: ReactNode;
  onFixar?: () => void; onFechar?: () => void; onLida: (conversa: string) => Promise<void> | void; onEnviada: () => Promise<void> | void; onVerRespostas: (raiz: string) => void;
}) {
  const conversa = item.id;
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [temMais, setTemMais] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [citando, setCitando] = useState<Msg | null>(null);
  const [digitando, setDigitando] = useState<Record<string, { nome: string; ate: number }>>({});
  const msgsRef = useRef<Msg[]>([]);
  const fim = useRef<HTMLDivElement>(null);
  const rolar = useRef(true);
  msgsRef.current = msgs;
  const nomes = useMemo(() => [...dados.pessoas.map((p) => p.nome), dados.eu.nome], [dados]);
  const ehAdmin = dados.eu.perfil === 'ADMIN';

  const juntar = useCallback((novas: Msg[]) => {
    setMsgs((atual) => {
      const mapa = new Map(atual.map((m) => [m.id, m]));
      for (const m of novas) mapa.set(m.id, m);
      return [...mapa.values()].sort((a, b) => Number(a.id) - Number(b.id));
    });
  }, []);

  useEffect(() => {
    let vivo = true;
    setCarregando(true); setErro(null); setMsgs([]); setCitando(null); setDigitando({});
    api<{ mensagens: Msg[]; temMais: boolean }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}`)
      .then((r) => { if (!vivo) return; rolar.current = true; setMsgs(r.mensagens); setTemMais(r.temMais); void onLida(conversa); })
      .catch((e) => { if (vivo) setErro((e as Error).message); })
      .finally(() => { if (vivo) setCarregando(false); });
    const ouvir = (e: EventoChat | { tipo: 'digitando'; conversa: string; usuarioId: string; nome: string }) => {
      if (e.tipo === 'alcancar') {
        const ult = msgsRef.current[msgsRef.current.length - 1];
        void api<{ mensagens: Msg[] }>(`/api/chat/mensagens?conversa=${encodeURIComponent(conversa)}&depois=${ult?.id ?? 0}`)
          .then((r) => { if (vivo && r.mensagens.length) { rolar.current = true; juntar(r.mensagens); } }).catch(() => {});
        return;
      }
      if (e.conversa !== conversa) return;
      if (e.tipo === 'digitando') { setDigitando((x) => ({ ...x, [e.usuarioId]: { nome: e.nome, ate: Date.now() + 4500 } })); return; }
      void api<{ mensagem: Msg }>(`/api/chat/mensagem/${e.id}`).then(({ mensagem }) => {
        if (!vivo) return;
        rolar.current = e.tipo === 'msg'; juntar([mensagem]);
        if (e.tipo === 'msg' && !mensagem.minha && document.visibilityState === 'visible') void onLida(conversa);
      }).catch(() => {});
    };
    ouvintes.add(ouvir as (e: EventoChat) => void);
    const limpa = setInterval(() => setDigitando((x) => {
      const agora = Date.now();
      const vivos = Object.fromEntries(Object.entries(x).filter(([, v]) => v.ate > agora));
      return Object.keys(vivos).length === Object.keys(x).length ? x : vivos;
    }), 1000);
    return () => { vivo = false; ouvintes.delete(ouvir as (e: EventoChat) => void); clearInterval(limpa); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversa]);

  useEffect(() => { if (rolar.current) fim.current?.scrollIntoView({ block: 'end' }); }, [msgs, digitando]);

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
  async function apagar(m: Msg) {
    try {
      const r = await api<{ mensagem: Msg }>(`/api/chat/mensagens/${m.id}`, { method: 'DELETE' });
      rolar.current = false; juntar([r.mensagem]); void onEnviada();
    } catch (e) { avisar((e as Error).message); }
  }
  const quemDigita = Object.values(digitando).map((d) => d.nome);

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col bg-card', fixado && 'ring-1 ring-inset ring-primary/40')}>
      {cabecalho ?? (
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <IconeConversa item={item} tamanho={32} />
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{item.nome}</h3>
          {onFixar && (
            <button type="button" onClick={onFixar} aria-pressed={fixado} aria-label={fixado ? `Soltar ${item.nome}` : `Fixar ${item.nome}`} title={fixado ? 'Soltar painel' : 'Fixar painel'}
              className={cn('inline-flex size-9 items-center justify-center rounded-md hover:bg-muted', fixado && 'bg-primary/10 text-primary')}>
              {fixado ? <Pin className="size-4" aria-hidden /> : <PinOff className="size-4" aria-hidden />}
            </button>
          )}
          {onFechar && (
            <button type="button" onClick={onFechar} aria-label={`Fechar ${item.nome}`} title="Fechar painel" className="inline-flex size-9 items-center justify-center rounded-md hover:bg-muted">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </header>
      )}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-muted/30 px-3 py-2">
        {temMais && <button type="button" onClick={() => void maisAntigas()} className="mx-auto mb-3 block rounded-full border bg-card px-4 py-1.5 text-xs text-muted-foreground hover:bg-muted">Ver mensagens anteriores</button>}
        {carregando && <p className="py-6 text-center text-sm text-muted-foreground">Carregando…</p>}
        {erro && <p className="py-6 text-center text-sm text-destructive">{erro}</p>}
        {!carregando && !erro && msgs.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma mensagem ainda. Comece a conversa!</p>}
        {msgs.map((m, idx) => (
          <div key={m.id}>
            {(idx === 0 || diaChave(msgs[idx - 1]!.em) !== diaChave(m.em)) && (
              <p className="my-3 text-center"><span className="rounded-full bg-card px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm">{rotuloDia(m.em)}</span></p>
            )}
            <Mensagem m={m} nomes={nomes} fotoV={m.minha ? dados.eu.fotoV : dados.pessoas.find((p) => p.usuarioId === m.autorId)?.fotoV ?? null}
              podeResponder={item.podePostar} podeApagar={m.minha || ehAdmin}
              onResponder={() => setCitando(m)} onVerRespostas={() => onVerRespostas(m.respostaA?.id ?? m.id)}
              onResolver={() => void alternarResolvida(m)} onApagar={() => void apagar(m)}
              onIrPara={(id) => document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })} />
          </div>
        ))}
        {quemDigita.length > 0 && <Digitando nomes={quemDigita} />}
        <div ref={fim} />
      </div>
      {item.podePostar
        ? <Escrever conversa={conversa} pessoas={dados.pessoas}
            respostaA={citando ? (citando.respostaA?.id ?? citando.id) : undefined} citando={citando ? { autor: citando.autor, texto: citando.texto } : undefined}
            onCancelarCitacao={() => setCitando(null)}
            onEnviada={(m) => { rolar.current = true; juntar([m]); setCitando(null); void onEnviada(); }} />
        : <p className="border-t px-3 py-2 text-center text-xs text-muted-foreground">Só o Administrador posta neste canal.</p>}
    </div>
  );
}

export function Digitando({ nomes }: { nomes: string[] }) {
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs italic text-muted-foreground">
      <span className="inline-flex gap-0.5" aria-hidden><i className="size-1 animate-bounce rounded-full bg-muted-foreground" /><i className="size-1 animate-bounce rounded-full bg-muted-foreground [animation-delay:120ms]" /><i className="size-1 animate-bounce rounded-full bg-muted-foreground [animation-delay:240ms]" /></span>
      {nomes.join(', ')} {nomes.length > 1 ? 'estão digitando…' : 'está digitando…'}
    </p>
  );
}

/** Ícones que o Presidente pode escolher para um canal (mesmas chaves de api/src/chat/canais.ts). */
export const ICONES_CANAL: { chave: string; nome: string; Icone: typeof Hash }[] = [
  { chave: 'pessoas', nome: 'Pessoas', Icone: Users },
  { chave: 'megafone', nome: 'Aviso', Icone: Megaphone },
  { chave: 'etiqueta', nome: 'Etiqueta', Icone: Tag },
  { chave: 'carrinho', nome: 'Carrinho', Icone: ShoppingCart },
  { chave: 'banco', nome: 'Banco', Icone: Landmark },
  { chave: 'dinheiro', nome: 'Dinheiro', Icone: Banknote },
  { chave: 'calendario', nome: 'Calendário', Icone: CalendarDays },
  { chave: 'camera', nome: 'Câmera', Icone: Camera },
  { chave: 'mensagem', nome: 'Mensagem', Icone: MessageCircle },
  { chave: 'estrela', nome: 'Estrela', Icone: Star },
  { chave: 'ferramenta', nome: 'Ferramenta', Icone: Wrench },
  { chave: 'hash', nome: 'Hashtag', Icone: Hash },
];
const iconeDe = (chave: string) => ICONES_CANAL.find((i) => i.chave === chave)?.Icone ?? Hash;

/** Presidente escolhe o ícone do canal (vale para a empresa toda). */
export function SeletorIcone({ canal, onMudou }: { canal: Canal; onMudou: () => void }) {
  const [aberto, setAberto] = useState(false);
  async function escolher(icone?: string) {
    setAberto(false);
    await api('/api/chat/canais/icone', { method: 'POST', corpo: { canal: canal.id, ...(icone ? { icone } : {}) } }).catch(() => {});
    onMudou();
  }
  return (
    <div className="relative ml-auto">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto} className="h-9 rounded-md border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted max-md:min-h-10">Ícone</button>
      {aberto && (
        <div className="absolute right-0 z-30 mt-1 w-60 rounded-lg border bg-card p-2 shadow-lg" role="menu" aria-label="Escolher ícone do canal">
          <div className="grid grid-cols-4 gap-1">
            {ICONES_CANAL.map(({ chave, nome, Icone }) => (
              <button key={chave} type="button" role="menuitem" title={nome} aria-label={nome} onClick={() => void escolher(chave)}
                className={cn('flex h-10 items-center justify-center rounded-md hover:bg-muted', canal.icone === chave && 'bg-primary/15 text-primary')}><Icone className="size-5" aria-hidden /></button>
            ))}
          </div>
          <button type="button" onClick={() => void escolher()} className="mt-2 w-full rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted">Voltar ao ícone padrão</button>
        </div>
      )}
    </div>
  );
}

/** Rosto da pessoa ou ícone do canal. */
export function IconeConversa({ item, tamanho = 40, online = true }: { item: Item; tamanho?: number; online?: boolean }) {
  if (item.tipo === 'pessoa') return <Avatar nome={item.nome} usuarioId={item.usuarioId} fotoV={item.fotoV} online={online ? item.online : undefined} tamanho={tamanho} />;
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary" style={{ width: tamanho, height: tamanho }}>
      {(() => { const Icone = iconeDe(item.icone); return <Icone className="size-1/2" aria-hidden />; })()}
    </span>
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

/** Mensagem em balão: as minhas à direita, as dos colegas à esquerda. Sempre nome em negrito, texto e hora:minuto. */
export function Mensagem({ m, nomes, fotoV, destacada, podeResponder, podeApagar, semAcoes, onResponder, onVerRespostas, onResolver, onApagar, onIrPara }: {
  m: Msg; nomes: string[]; fotoV: number | null; destacada?: boolean; podeResponder: boolean; podeApagar?: boolean; semAcoes?: boolean;
  onResponder: () => void; onVerRespostas?: () => void; onResolver: () => void; onApagar?: () => void; onIrPara: (id: string) => void;
}) {
  const [confirmar, setConfirmar] = useState(false);
  const [acoes, setAcoes] = useState(false); // celular/tablet: toque na mensagem mostra Responder/Resolver/Apagar (no computador aparece ao passar o mouse)
  return (
    <div id={`msg-${m.id}`} className={cn('group flex items-start gap-2', m.minha && 'flex-row-reverse')}>
      {!m.minha && (m.sistema
        ? <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-foreground/70" title="Aviso do sistema"><Bot className="size-4" aria-hidden /></span>
        : <Avatar nome={m.autor} usuarioId={m.autorId} fotoV={fotoV} tamanho={28} />)}
      <div className={cn('relative flex min-w-0 max-w-[85%] flex-col', m.minha ? 'items-end' : 'items-start')}>
        <div onClick={(e) => { if (!(e.target as HTMLElement).closest('a,button,input,audio')) setAcoes((v) => !v); }} className={cn(
          'min-w-0 max-w-full rounded-2xl px-3 py-1.5 shadow-sm transition-colors',
          m.minha ? 'rounded-br-md bg-primary/15' : 'rounded-bl-md border bg-card',
          m.sistema && 'border-l-4 bg-muted/60',
          m.mencionaMim && 'ring-1 ring-primary/50', destacada && 'bg-amber-200/60 dark:bg-amber-400/30',
        )} style={m.sistema && m.etiqueta ? { borderLeftColor: m.etiqueta.cor } : undefined}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <b className="text-sm">{m.autor}</b>
            {m.sistema ? <span className="text-[11px] text-muted-foreground">Aviso automático</span> : <span className="text-[11px] text-muted-foreground">{NOMES_PERFIL[m.perfil]}</span>}
            {m.etiqueta && <span className="rounded px-1.5 py-px text-[10px] font-bold tracking-wide text-white" style={{ backgroundColor: m.etiqueta.cor }}>{m.etiqueta.nome}</span>}
          </p>
          {m.apagada ? (
            <p className="py-0.5 text-sm italic text-muted-foreground">Mensagem apagada por {m.apagada.por}</p>
          ) : (
            <>
              {m.respostaA && !semAcoes && (
                <button type="button" onClick={() => onIrPara(m.respostaA!.id)} className="mt-1 block max-w-full truncate rounded-md border-l-2 border-primary/60 bg-muted/60 px-2 py-1 text-left text-xs text-muted-foreground">
                  <b>{m.respostaA.autor}</b>: {m.respostaA.apagada ? 'Mensagem apagada' : m.respostaA.texto || '📎 Anexo'}
                </button>
              )}
              {m.texto && <p className="mt-0.5 whitespace-pre-wrap break-words text-sm"><TextoComMencoes texto={m.texto} nomes={nomes} /></p>}
              {m.arquivo && <ArquivoDaMensagem a={m.arquivo} />}
              {m.anexo && (
                <a href={`/api/chat/anexos/${m.id}`} target="_blank" rel="noreferrer" className="mt-1 inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/chat/anexos/${m.id}`} alt="Foto anexada" loading="lazy" className="max-h-56 max-w-full rounded-lg border object-cover" />
                </a>
              )}
            </>
          )}
          <p className="mt-0.5 flex items-center justify-end gap-2 text-[11px] text-muted-foreground">
            {m.resolvida && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" aria-hidden />Resolvida por {m.resolvida.por}</span>}
            <time dateTime={m.em} title={new Date(m.em).toLocaleString('pt-BR', { timeZone: FUSO })}>{hora(m.em)}</time>
          </p>
        </div>
        {!semAcoes && !m.apagada && (
          <div className={cn('mt-0.5 flex flex-wrap items-center gap-0.5 text-xs text-muted-foreground md:absolute md:-top-4 md:right-2 md:z-10 md:mt-0 md:flex-nowrap md:rounded-md md:border md:bg-card md:opacity-0 md:shadow-sm md:transition-opacity md:group-hover:opacity-100 md:group-focus-within:opacity-100', !acoes && !confirmar && 'max-md:hidden', acoes && 'md:opacity-100')}>
            {podeResponder && !m.sistema && <button type="button" onClick={onResponder} className="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted"><MessageSquareReply className="size-3.5" aria-hidden />Responder</button>}
            <button type="button" onClick={onResolver} className="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted"><CheckCircle2 className="size-3.5" aria-hidden />{m.resolvida ? 'Reabrir' : 'Resolver'}</button>
            {podeApagar && onApagar && !confirmar && (
              <button type="button" onClick={() => setConfirmar(true)} className="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted hover:text-destructive"><Trash2 className="size-3.5" aria-hidden />Apagar</button>
            )}
            {podeApagar && onApagar && confirmar && (
              <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-1 text-destructive">
                Apagar para todos?
                <button type="button" onClick={() => { setConfirmar(false); onApagar(); }} className="h-8 rounded-md px-2 font-semibold hover:bg-destructive/20">Sim</button>
                <button type="button" onClick={() => setConfirmar(false)} className="h-8 rounded-md px-2 hover:bg-destructive/20">Não</button>
              </span>
            )}
          </div>
        )}
        {!semAcoes && m.respostas > 0 && onVerRespostas && <button type="button" onClick={onVerRespostas} className="text-xs font-medium text-primary hover:underline">{m.respostas} {m.respostas === 1 ? 'resposta' : 'respostas'} · ver conversa</button>}
      </div>
    </div>
  );
}

export function Escrever({ conversa, pessoas, respostaA, citando, placeholder, onCancelarCitacao, onEnviada }: {
  conversa: string; pessoas: Pessoa[]; respostaA?: string; citando?: { autor: string; texto: string }; placeholder?: string;
  onCancelarCitacao?: () => void; onEnviada: (m: Msg) => void;
}) {
  const [texto, setTexto] = useState('');
  const [anexo, setAnexo] = useState<{ arquivo: File; previa: string | null } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [progresso, setProgresso] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [emojis, setEmojis] = useState(false);
  const ultimoAviso = useRef(0);
  const campo = useRef<HTMLTextAreaElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const cancelarEnvio = useRef<(() => void) | null>(null);
  const gravador = useGravador();
  const sugestao = /(?:^|\s)@([\p{L}]*)$/u.exec(texto);
  const opcoes = sugestao ? pessoas.filter((p) => p.nome.toLowerCase().startsWith(sugestao[1]!.toLowerCase())).slice(0, 5) : [];
  const temConteudo = !!texto.trim() || !!anexo;

  useEffect(() => { if (citando) campo.current?.focus(); }, [citando]);
  // Mostra a miniatura da imagem escolhida; solta a memória ao trocar.
  useEffect(() => () => { if (anexo?.previa) URL.revokeObjectURL(anexo.previa); }, [anexo]);
  // Campo cresce com o texto (como no Telegram), até 6 linhas.
  useEffect(() => {
    const c = campo.current;
    if (c) { c.style.height = 'auto'; c.style.height = `${Math.min(c.scrollHeight, 144)}px`; }
  }, [texto]);

  function mudou(v: string) {
    setTexto(v); setErro(null);
    if (v.trim() && Date.now() - ultimoAviso.current > 3000) {
      ultimoAviso.current = Date.now();
      void api('/api/chat/digitando', { method: 'POST', corpo: { conversa } }).catch(() => {});
    }
  }
  function escolher(f: File | undefined) {
    if (arquivo.current) arquivo.current.value = '';
    if (!f) return;
    const problema = validarArquivo(f);
    if (problema) { setErro(problema); return; }
    setErro(null);
    setAnexo({ arquivo: f, previa: f.type.startsWith('image/') ? URL.createObjectURL(f) : null });
  }
  async function postar(arquivoId: string | undefined, textoMsg: string) {
    const r = await api<{ mensagem: Msg }>('/api/chat/mensagens', { method: 'POST', corpo: { conversa, texto: textoMsg, respostaA, arquivoId } });
    onEnviada(r.mensagem);
  }
  async function enviar() {
    if (!temConteudo || enviando) return;
    setEnviando(true); setErro(null);
    try {
      let arquivoId: string | undefined;
      if (anexo) {
        setProgresso(0);
        const up = enviarArquivo(conversa, anexo.arquivo, { nome: anexo.arquivo.name, onProgresso: setProgresso });
        cancelarEnvio.current = up.cancelar;
        arquivoId = (await up.promessa).id;
      }
      await postar(arquivoId, texto);
      setTexto(''); setAnexo(null); setEmojis(false);
    } catch (e) { setErro((e as Error).message); } finally { setEnviando(false); setProgresso(null); cancelarEnvio.current = null; campo.current?.focus(); }
  }
  async function comecarGravar() {
    setErro(null);
    const problema = await gravador.iniciar();
    if (problema) setErro(problema);
  }
  async function enviarAudio() {
    const r = await gravador.parar();
    if (!r) { setErro('Áudio muito curto. Segure um pouco mais para gravar.'); return; }
    setEnviando(true); setErro(null); setProgresso(0);
    try {
      const up = enviarArquivo(conversa, r.blob, { audio: true, duracaoMs: r.ms, onProgresso: setProgresso });
      cancelarEnvio.current = up.cancelar;
      await postar((await up.promessa).id, '');
    } catch (e) { setErro((e as Error).message); } finally { setEnviando(false); setProgresso(null); cancelarEnvio.current = null; }
  }
  return (
    <div className="relative border-t bg-card px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:px-3">
      {opcoes.length > 0 && (
        <ul className="absolute bottom-full left-3 z-20 mb-1 w-64 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-lg border bg-card shadow-lg">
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
      {citando && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-primary bg-muted/60 px-2 py-1.5 text-xs">
          <span className="min-w-0 flex-1 truncate text-muted-foreground">Respondendo a <b>{citando.autor}</b>: {citando.texto || '📎 Anexo'}</span>
          <button type="button" onClick={onCancelarCitacao} aria-label="Cancelar resposta" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-muted"><X className="size-4" aria-hidden /></button>
        </div>
      )}
      {erro && <p className="mb-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{erro}</p>}
      {anexo && !gravador.gravando && (
        <div className="mb-2 flex items-center gap-2.5 rounded-xl border bg-muted/40 p-2">
          {anexo.previa ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={anexo.previa} alt="Pré-visualização" className="size-14 shrink-0 rounded-lg border object-cover" />
          ) : (
            <span className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-red-500 text-white"><FileText className="size-6" aria-hidden /></span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{anexo.arquivo.name}</span>
            <span className="block text-xs text-muted-foreground">
              {progresso !== null ? `Enviando… ${Math.round(progresso * 100)}%` : `${anexo.arquivo.type === 'application/pdf' || /\.pdf$/i.test(anexo.arquivo.name) ? 'PDF' : 'Imagem'} · ${tamanhoLegivel(anexo.arquivo.size)}`}
            </span>
            {progresso !== null && <span className="mt-1 block h-1 overflow-hidden rounded-full bg-border"><span className="block h-full bg-primary transition-all" style={{ width: `${progresso * 100}%` }} /></span>}
          </span>
          <button type="button" onClick={() => { if (enviando) cancelarEnvio.current?.(); else setAnexo(null); }} aria-label={enviando ? 'Cancelar envio' : 'Tirar anexo'} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-muted"><X className="size-4" aria-hidden /></button>
        </div>
      )}
      {emojis && !gravador.gravando && (
        <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Emojis">
          {EMOJIS.map((e) => (
            <button key={e} type="button" onClick={() => { setTexto((t) => t + e); campo.current?.focus(); }} className="inline-flex size-10 items-center justify-center rounded-md text-lg hover:bg-muted">{e}</button>
          ))}
        </div>
      )}
      {gravador.gravando ? (
        <div className="flex items-center gap-2" role="group" aria-label="Gravando áudio">
          <button type="button" onClick={gravador.cancelar} aria-label="Cancelar gravação" title="Cancelar gravação" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-destructive hover:bg-destructive/10">
            <Trash2 className="size-5" aria-hidden />
          </button>
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm" aria-live="polite">
            <span className="size-3 shrink-0 animate-pulse rounded-full bg-destructive" aria-hidden />
            <span className="tabular-nums font-medium">{duracaoLegivel(gravador.ms)}</span>
            <span className="truncate text-muted-foreground">Gravando…</span>
          </p>
          <button type="button" onClick={() => void enviarAudio()} aria-label="Enviar áudio" title="Enviar áudio" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Send className="size-5" aria-hidden />
          </button>
        </div>
      ) : (
        <div className="flex items-end gap-1">
          <input ref={arquivo} type="file" accept={ACEITA} className="hidden" onChange={(e) => escolher(e.target.files?.[0])} />
          <button type="button" onClick={() => arquivo.current?.click()} disabled={enviando} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-40" aria-label="Anexar arquivo (PDF, JPG ou PNG)" title="Anexar PDF, JPG ou PNG">
            <Paperclip className="size-5" aria-hidden />
          </button>
          <div className="flex min-w-0 flex-1 items-end rounded-3xl border border-input bg-background">
            <textarea
              ref={campo} value={texto} rows={1} placeholder={placeholder ?? 'Mensagem'} aria-label="Mensagem"
              onChange={(e) => mudou(e.target.value)}
              onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f) { e.preventDefault(); escolher(f); } }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); void enviar(); } }}
              className="max-h-36 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-4 py-2.5 text-base leading-6 outline-none md:text-sm"
            />
            <button type="button" onClick={() => setEmojis(!emojis)} aria-pressed={emojis} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground" aria-label="Emojis">
              <Smile className="size-5" aria-hidden />
            </button>
          </div>
          {temConteudo ? (
            <button type="button" onClick={() => void enviar()} disabled={enviando}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40" aria-label="Enviar">
              <Send className="size-5" aria-hidden />
            </button>
          ) : (
            <button type="button" onClick={() => void comecarGravar()} disabled={enviando}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40" aria-label="Gravar áudio" title="Gravar áudio">
              <Mic className="size-5" aria-hidden />
            </button>
          )}
        </div>
      )}
      {enviando && !anexo && progresso !== null && <p className="mt-1 text-center text-xs text-muted-foreground">Enviando áudio… {Math.round(progresso * 100)}%</p>}
    </div>
  );
}

/** Linha de uma conversa na lista, com o menu "⋯" (fixar no topo / ocultar para mim). */
export function LinhaConversa({ item, marcada, compacta, onAbrir, onMudou }: {
  item: Item; marcada: boolean; compacta?: boolean; onAbrir: () => void; onMudou: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [menu]);
  async function mudar(m: { fixada?: boolean; oculta?: boolean }) {
    setMenu(false);
    try { await mudarPreferencia(item.id, m); onMudou(); avisar(m.fixada === true ? 'Conversa fixada no topo' : m.fixada === false ? 'Conversa solta do topo' : m.oculta ? 'Conversa ocultada (volta quando chegar mensagem)' : 'Conversa de volta à lista'); }
    catch (e) { avisar((e as Error).message); }
  }
  return (
    <div ref={caixa} className={cn('relative flex items-center border-b border-border/50 transition-colors hover:bg-muted/60', marcada && 'bg-accent')}>
      <button type="button" onClick={onAbrir} className={cn('flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-1 text-left', compacta && 'py-2.5 pl-3')}>
        <IconeConversa item={item} tamanho={compacta ? 36 : 40} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn('flex min-w-0 items-center gap-1 text-sm', item.naoLidas > 0 ? 'font-bold' : 'font-medium')}>
              <span className="truncate">{item.nome}</span>{item.fixadaEm && <Pin className="size-3 shrink-0 text-primary" aria-label="Fixada" />}
            </span>
            {item.ultima && <span className="shrink-0 text-[11px] text-muted-foreground">{horaLista(item.ultima.em)}</span>}
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className="truncate text-xs text-muted-foreground">
              {item.ultima ? <><b className="font-medium">{item.ultima.autor}:</b> {item.ultima.texto}</> : item.tipo === 'pessoa' ? legendaPessoa(item) : item.descricao}
            </span>
            {item.naoLidas > 0 && (
              <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold', item.mencoes > 0 ? 'bg-destructive text-white' : 'bg-primary text-primary-foreground')}>
                {item.mencoes > 0 ? '@ ' : ''}{item.naoLidas}
              </span>
            )}
          </span>
        </span>
      </button>
      <button type="button" onClick={() => setMenu(!menu)} aria-label={`Opções de ${item.nome}`} aria-expanded={menu} className="mr-1 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
        <span aria-hidden className="text-lg leading-none">⋯</span>
      </button>
      {menu && (
        <div className="absolute right-2 top-full z-30 w-56 overflow-hidden rounded-lg border bg-card text-sm shadow-lg">
          {!item.oculta && (
            <button type="button" onClick={() => void mudar({ fixada: !item.fixadaEm })} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted">
              {item.fixadaEm ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}{item.fixadaEm ? 'Soltar do topo' : 'Fixar no topo'}
            </button>
          )}
          <button type="button" onClick={() => void mudar({ oculta: !item.oculta })} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted">
            <EyeOff className="size-4" aria-hidden />{item.oculta ? 'Mostrar de novo' : 'Ocultar para mim'}
          </button>
        </div>
      )}
    </div>
  );
}

/** Lista em seções: Fixadas, depois pela última mensagem, e as ocultas recolhidas no fim. */
export function ListaConversas({ itens, marcada, compacta, onAbrir, onMudou, vazio }: {
  itens: Item[]; marcada: (id: string) => boolean; compacta?: boolean; onAbrir: (id: string) => void; onMudou: () => void; vazio?: string;
}) {
  const { fixadas, recentes, ocultas } = useMemo(() => organizar(itens), [itens]);
  const [verOcultas, setVerOcultas] = useState(false);
  const linha = (i: Item) => <LinhaConversa key={i.id} item={i} marcada={marcada(i.id)} compacta={compacta} onAbrir={() => onAbrir(i.id)} onMudou={onMudou} />;
  const titulo = (t: ReactNode) => <p className="bg-muted/50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t}</p>;
  return (
    <>
      {fixadas.length === 0 && recentes.length === 0 && ocultas.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">{vazio ?? 'Nenhuma conversa aqui.'}</p>}
      {fixadas.length > 0 && <>{titulo(<span className="inline-flex items-center gap-1"><Pin className="size-3" aria-hidden />Fixadas</span>)}{fixadas.map(linha)}</>}
      {recentes.length > 0 && <>{fixadas.length > 0 && titulo('Recentes')}{recentes.map(linha)}</>}
      {ocultas.length > 0 && (
        <>
          <button type="button" onClick={() => setVerOcultas(!verOcultas)} aria-expanded={verOcultas} className="flex w-full items-center justify-between bg-muted/50 px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:bg-muted">
            <span>Ocultas ({ocultas.length})</span><span aria-hidden>{verOcultas ? '▲' : '▼'}</span>
          </button>
          {verOcultas && ocultas.map(linha)}
        </>
      )}
    </>
  );
}
