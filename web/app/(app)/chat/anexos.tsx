'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileText, Pause, Play, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Arquivos e áudios do chat (Gabriel, 11/12/2026): PDF, JPG e PNG, e mensagem de voz gravada no aparelho.
 * O servidor confere o tipo pelo conteúdo; aqui só se avisa cedo (tipo e tamanho) para a pessoa não esperar à toa.
 */
export type ArquivoMsg = { id: string; nome: string; tipo: string; categoria: 'imagem' | 'pdf' | 'audio'; tamanho: number; duracaoMs: number | null };

export const MAX_IMAGEM = 10 * 1024 * 1024;
export const MAX_PDF = 15 * 1024 * 1024;
export const ACEITA = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

export function tamanhoLegivel(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
export function duracaoLegivel(ms: number | null | undefined) {
  const s = Math.max(0, Math.round((ms ?? 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Confere o arquivo escolhido (tipo e tamanho). Devolve a mensagem de erro ou null. */
export function validarArquivo(f: File): string | null {
  const nome = f.name.toLowerCase();
  const ehPdf = f.type === 'application/pdf' || nome.endsWith('.pdf');
  const ehImg = f.type === 'image/jpeg' || f.type === 'image/png' || /\.(jpe?g|png)$/.test(nome);
  if (!ehPdf && !ehImg) return 'Só é possível enviar PDF, JPG ou PNG.';
  if (f.size === 0) return 'O arquivo está vazio.';
  if (ehPdf && f.size > MAX_PDF) return `PDF grande demais (máximo ${MAX_PDF / 1024 / 1024} MB).`;
  if (ehImg && f.size > MAX_IMAGEM) return `Imagem grande demais (máximo ${MAX_IMAGEM / 1024 / 1024} MB).`;
  return null;
}

/** Envia o arquivo "cru" (com barra de progresso) e devolve o rascunho; a mensagem sai depois com o arquivoId. */
export function enviarArquivo(conversa: string, corpo: Blob, opcoes: { nome?: string; audio?: boolean; duracaoMs?: number; onProgresso?: (p: number) => void }): { promessa: Promise<ArquivoMsg>; cancelar: () => void } {
  const x = new XMLHttpRequest();
  const q = new URLSearchParams({ conversa });
  if (opcoes.nome) q.set('nome', opcoes.nome);
  if (opcoes.audio) { q.set('audio', '1'); q.set('duracao', String(Math.round(opcoes.duracaoMs ?? 0))); }
  const promessa = new Promise<ArquivoMsg>((ok, erro) => {
    x.open('POST', `/api/chat/arquivos?${q}`);
    x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) opcoes.onProgresso?.(e.loaded / e.total); };
    x.onload = () => {
      let r: { arquivo?: ArquivoMsg; erro?: string } = {};
      try { r = JSON.parse(x.responseText); } catch { /* resposta vazia */ }
      if (x.status >= 200 && x.status < 300 && r.arquivo) ok(r.arquivo);
      else erro(new Error(r.erro ?? (x.status === 413 ? 'Arquivo grande demais.' : `Erro ${x.status}`)));
    };
    x.onerror = () => erro(new Error('Sem conexão. Verifique a internet e tente de novo.'));
    x.onabort = () => erro(new Error('Envio cancelado.'));
    x.send(corpo);
  });
  return { promessa, cancelar: () => x.abort() };
}

/** Cartão do PDF: ícone, nome e tamanho; abre numa aba e tem botão de baixar. */
export function CartaoPdf({ a }: { a: ArquivoMsg }) {
  return (
    <div className="mt-1 flex w-64 max-w-full items-center gap-2.5 rounded-xl bg-background/60 p-2">
      <a href={`/api/chat/arquivos/${a.id}`} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2.5" aria-label={`Abrir ${a.nome}`}>
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-red-500 text-white"><FileText className="size-5" aria-hidden /></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{a.nome}</span>
          <span className="block text-xs text-muted-foreground">PDF · {tamanhoLegivel(a.tamanho)}</span>
        </span>
      </a>
      <a href={`/api/chat/arquivos/${a.id}?baixar=1`} download={a.nome} aria-label={`Baixar ${a.nome}`} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-muted">
        <Download className="size-4" aria-hidden />
      </a>
    </div>
  );
}

/** Imagem com pré-visualização; toque abre em tela cheia. */
export function ImagemMsg({ a }: { a: ArquivoMsg }) {
  const [aberta, setAberta] = useState(false);
  useEffect(() => {
    if (!aberta) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberta(false); };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [aberta]);
  return (
    <>
      <button type="button" onClick={() => setAberta(true)} className="mt-1 block max-w-full overflow-hidden rounded-xl" aria-label={`Ver ${a.nome} em tela cheia`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/chat/arquivos/${a.id}`} alt={a.nome} loading="lazy" className="max-h-64 w-auto max-w-full rounded-xl object-cover" />
      </button>
      {aberta && (
        <div data-sl="fundo" role="dialog" aria-label={a.nome} className="fixed inset-0 z-[70] flex flex-col bg-black/90" onClick={() => setAberta(false)}>
          <div className="flex items-center gap-2 p-3 text-white" onClick={(e) => e.stopPropagation()}>
            <p className="min-w-0 flex-1 truncate text-sm">{a.nome} · {tamanhoLegivel(a.tamanho)}</p>
            <a href={`/api/chat/arquivos/${a.id}?baixar=1`} download={a.nome} className="inline-flex size-10 items-center justify-center rounded-full hover:bg-white/15" aria-label="Baixar"><Download className="size-5" aria-hidden /></a>
            <button type="button" onClick={() => setAberta(false)} className="inline-flex size-10 items-center justify-center rounded-full hover:bg-white/15" aria-label="Fechar"><X className="size-5" aria-hidden /></button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/chat/arquivos/${a.id}`} alt={a.nome} className="max-h-full max-w-full object-contain" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      )}
    </>
  );
}

/** Player de mensagem de voz: tocar/pausar, barra de progresso (arrastar para avançar) e duração. */
export function PlayerAudio({ a }: { a: ArquivoMsg }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [tocando, setTocando] = useState(false);
  const [atual, setAtual] = useState(0);
  const [erro, setErro] = useState(false);
  const total = a.duracaoMs ?? 0;
  const alternar = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => setErro(true)); else el.pause();
  }, []);
  const pct = total > 0 ? Math.min(100, (atual / total) * 100) : 0;
  return (
    <div className="mt-1 flex w-60 max-w-full items-center gap-2.5 py-0.5">
      <audio
        ref={audio} src={`/api/chat/arquivos/${a.id}`} preload="none"
        onPlay={() => setTocando(true)} onPause={() => setTocando(false)} onEnded={() => { setTocando(false); setAtual(0); }}
        onTimeUpdate={(e) => setAtual(e.currentTarget.currentTime * 1000)} onError={() => setErro(true)}
      />
      <button type="button" onClick={alternar} aria-label={tocando ? 'Pausar áudio' : 'Tocar áudio'}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        {tocando ? <Pause className="size-5" aria-hidden /> : <Play className="size-5 translate-x-px" aria-hidden />}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range" min={0} max={1000} value={Math.round(pct * 10)} aria-label="Posição do áudio"
          onChange={(e) => { const el = audio.current; if (el && total > 0) { el.currentTime = (Number(e.target.value) / 1000) * (total / 1000); setAtual(el.currentTime * 1000); } }}
          className="h-5 w-full cursor-pointer" style={{ accentColor: 'var(--primary)' }}
        />
        <p className={cn('text-[11px] tabular-nums text-muted-foreground', erro && 'text-destructive')}>
          {erro ? 'Não foi possível tocar' : `${duracaoLegivel(tocando || atual > 0 ? atual : total)} / ${duracaoLegivel(total)}`}
        </p>
      </div>
    </div>
  );
}

export function ArquivoDaMensagem({ a }: { a: ArquivoMsg }) {
  return a.categoria === 'imagem' ? <ImagemMsg a={a} /> : a.categoria === 'pdf' ? <CartaoPdf a={a} /> : <PlayerAudio a={a} />;
}

/** Gravação de voz com o microfone do aparelho (MediaRecorder). Pede permissão só ao tocar no microfone. */
export function useGravador() {
  const [gravando, setGravando] = useState(false);
  const [ms, setMs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const fluxo = useRef<MediaStream | null>(null);
  const partes = useRef<Blob[]>([]);
  const inicio = useRef(0);
  const relogio = useRef<ReturnType<typeof setInterval> | null>(null);
  const aoTerminar = useRef<((r: { blob: Blob; ms: number } | null) => void) | null>(null);

  const soltar = useCallback(() => {
    if (relogio.current) clearInterval(relogio.current);
    relogio.current = null;
    fluxo.current?.getTracks().forEach((t) => t.stop());
    fluxo.current = null; rec.current = null; setGravando(false); setMs(0);
  }, []);

  const iniciar = useCallback(async (): Promise<string | null> => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return 'Gravação de áudio não está disponível neste navegador (precisa de conexão segura https).';
    }
    let f: MediaStream;
    try { f = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) {
      const nome = (e as DOMException).name;
      return nome === 'NotAllowedError' ? 'Permita o uso do microfone no navegador para gravar áudio.' : nome === 'NotFoundError' ? 'Nenhum microfone encontrado neste aparelho.' : 'Não foi possível abrir o microfone.';
    }
    const formato = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(f, formato ? { mimeType: formato } : undefined);
    fluxo.current = f; rec.current = r; partes.current = [];
    r.ondataavailable = (e) => { if (e.data.size) partes.current.push(e.data); };
    r.onstop = () => {
      const duracao = Date.now() - inicio.current;
      const blob = new Blob(partes.current, { type: r.mimeType || 'audio/webm' });
      const cb = aoTerminar.current; aoTerminar.current = null;
      soltar();
      cb?.(blob.size > 0 && duracao >= 500 ? { blob, ms: duracao } : null);
    };
    inicio.current = Date.now(); setMs(0); setGravando(true);
    r.start(250);
    relogio.current = setInterval(() => {
      const t = Date.now() - inicio.current;
      setMs(t);
      if (t >= 10 * 60 * 1000 && rec.current?.state === 'recording') rec.current.stop(); // limite de 10 min
    }, 200);
    return null;
  }, [soltar]);

  /** Para e entrega o áudio (ou null se ficou curto demais). */
  const parar = useCallback((): Promise<{ blob: Blob; ms: number } | null> => new Promise((ok) => {
    if (!rec.current || rec.current.state === 'inactive') return ok(null);
    aoTerminar.current = ok; rec.current.stop();
  }), []);
  const cancelar = useCallback(() => {
    aoTerminar.current = () => {};
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop(); else soltar();
  }, [soltar]);
  useEffect(() => () => { aoTerminar.current = () => {}; if (rec.current && rec.current.state !== 'inactive') rec.current.stop(); fluxo.current?.getTracks().forEach((t) => t.stop()); if (relogio.current) clearInterval(relogio.current); }, []);

  return { gravando, ms, iniciar, parar, cancelar };
}
