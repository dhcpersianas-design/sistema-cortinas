'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { MessagesSquare, X } from 'lucide-react';
import { api } from '@/lib/cliente';
import { chatEstado, definirNaoLidas, EV_ABRIR } from '@/lib/chat-aviso';
import type { Conversas, EventoChat } from '@/app/(app)/chat/pecas';

/**
 * Aviso na tela de mensagem nova do chat interno, em qualquer tela do sistema (Gabriel, 09/12/2026).
 * Mostra quem mandou (negrito), a conversa e o começo do texto; clicar abre a conversa certa.
 * Não aparece para mensagem própria nem para a conversa que já está aberta e visível.
 * Mensagens da mesma conversa se juntam num aviso só ("3 mensagens novas"). Some sozinho em 8 s.
 * O servidor só entrega eventos de conversas que o perfil pode ver; o texto vem da mesma rota do chat.
 *
 * O balão flutuante do chat (botão redondo + janelinha) foi retirado da tela (Gabriel, 22/12/2026): o chat segue
 * inteiro no menu lateral (Chat), que mostra o número de não lidas. Aqui ficam o aviso de mensagem nova e o contador.
 */
type Aviso = { conversa: string; nome: string; autor: string; texto: string; qtd: number; mencao: boolean; chave: number };
type Msg = { id: string; conversa: string; autor: string; texto: string; minha: boolean; anexo: boolean; arquivo?: { categoria: 'imagem' | 'pdf' | 'audio'; nome: string } | null; mencionaMim: boolean };

const DURACAO = 8000;
const curto = (t: string) => (t.length > 90 ? `${t.slice(0, 90)}…` : t);

export function AvisoChat() {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const ouvintes = useRef(new Set<(e: EventoChat) => void>());
  const router = useRouter();
  const caminho = usePathname();
  const caminhoRef = useRef(caminho);
  caminhoRef.current = caminho;
  const nomes = useRef(new Map<string, string>());
  const contador = useRef(0);
  const temporizadores = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const atualizarLista = useCallback(async () => {
    try {
      const d = await api<Conversas>('/api/chat/conversas');
      for (const c of [...d.canais, ...d.pessoas]) nomes.current.set(c.id, c.nome);
      definirNaoLidas([...d.canais, ...d.pessoas].reduce((s, i) => s + i.naoLidas, 0));
    } catch { /* sem internet: mantém */ }
  }, []);

  const dispensar = useCallback((conversa: string) => {
    const t = temporizadores.current.get(conversa);
    if (t) clearTimeout(t);
    temporizadores.current.delete(conversa);
    setAvisos((a) => a.filter((x) => x.conversa !== conversa));
  }, []);

  const mostrar = useCallback((m: Msg) => {
    const texto = m.texto.trim() ? curto(m.texto.trim()) : m.arquivo ? (m.arquivo.categoria === 'audio' ? '🎤 Mensagem de voz' : m.arquivo.categoria === 'pdf' ? `📄 ${m.arquivo.nome}` : '📷 Foto') : m.anexo ? '📷 Foto' : '';
    setAvisos((atual) => {
      const antigo = atual.find((x) => x.conversa === m.conversa);
      const novo: Aviso = {
        conversa: m.conversa, nome: nomes.current.get(m.conversa) ?? 'Chat', autor: m.autor, texto,
        qtd: (antigo?.qtd ?? 0) + 1, mencao: (antigo?.mencao ?? false) || m.mencionaMim, chave: ++contador.current,
      };
      return [...atual.filter((x) => x.conversa !== m.conversa), novo].slice(-3);
    });
    const velho = temporizadores.current.get(m.conversa);
    if (velho) clearTimeout(velho);
    temporizadores.current.set(m.conversa, setTimeout(() => dispensar(m.conversa), DURACAO));
  }, [dispensar]);

  useEffect(() => {
    let es: EventSource | null = null;
    let fim = false;
    let tentativa: ReturnType<typeof setTimeout> | undefined;
    void atualizarLista();
    function conectar() {
      es = new EventSource('/api/chat/eventos');
      es.onopen = () => { void atualizarLista(); ouvintes.current.forEach((f) => f({ tipo: 'alcancar' })); };
      es.addEventListener('atualizada', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as { conversa: string; id: string };
        ouvintes.current.forEach((f) => f({ tipo: 'atualizada', conversa: d.conversa, id: d.id }));
      });
      es.addEventListener('digitando', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as { conversa: string; usuarioId: string; nome: string };
        (ouvintes.current as Set<(e: unknown) => void>).forEach((f) => f({ tipo: 'digitando', ...d }));
      });
      es.onerror = () => { if (es?.readyState === EventSource.CLOSED && !fim) tentativa = setTimeout(conectar, 5000); };
      es.addEventListener('msg', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as { conversa: string; id: string };
        ouvintes.current.forEach((f) => f({ tipo: 'msg', conversa: d.conversa, id: d.id }));
        void (async () => {
          try {
            const { mensagem } = await api<{ mensagem: Msg }>(`/api/chat/mensagem/${d.id}`);
            if (mensagem.minha) return;
            if (!nomes.current.has(mensagem.conversa)) await atualizarLista();
            const naTelaCheia = caminhoRef.current.startsWith('/chat') && chatEstado.ativa === mensagem.conversa;
            if (naTelaCheia && document.visibilityState === 'visible') { void atualizarLista(); return; }
            mostrar(mensagem);
            void atualizarLista();
          } catch { /* mensagem sem acesso ou sem internet: sem aviso */ }
        })();
      });
    }
    conectar();
    const lista = setInterval(() => { if (document.visibilityState === 'visible') void atualizarLista(); }, 30_000);
    const aoVoltar = () => { if (document.visibilityState === 'visible') void atualizarLista(); };
    document.addEventListener('visibilitychange', aoVoltar);
    const timers = temporizadores.current;
    return () => { fim = true; es?.close(); clearTimeout(tentativa); clearInterval(lista); document.removeEventListener('visibilitychange', aoVoltar); timers.forEach(clearTimeout); timers.clear(); };
  }, [atualizarLista, mostrar]);

  // O chat avisa quando algo foi lido, para o contador acompanhar.
  useEffect(() => {
    const ouvir = () => { void atualizarLista(); };
    window.addEventListener('chat-lidas', ouvir);
    return () => window.removeEventListener('chat-lidas', ouvir);
  }, [atualizarLista]);

  function abrir(conversa: string) {
    dispensar(conversa);
    if (caminhoRef.current.startsWith('/chat')) window.dispatchEvent(new CustomEvent(EV_ABRIR, { detail: conversa }));
    else router.push(`/chat?abrir=${encodeURIComponent(conversa)}`);
  }

  return <>{renderAvisos()}</>;

  function renderAvisos() {
  if (!avisos.length) return null;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-3 top-16 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4 sm:w-80">
      {avisos.map((a) => (
        <div key={a.conversa} data-sl="dir" className="pointer-events-auto relative w-full overflow-hidden rounded-xl border bg-card text-card-foreground shadow-lg">
          <button type="button" onClick={() => abrir(a.conversa)} className="flex w-full items-start gap-3 p-3 pr-10 text-left hover:bg-accent/60" aria-label={`Abrir conversa ${a.nome}`}>
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-[color:var(--marca-1)]"><MessagesSquare className="size-5" aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-muted-foreground">{a.nome}{a.mencao ? ' · te chamou (@)' : ''}</span>
              <span className="block truncate text-sm"><b>{a.autor}</b></span>
              <span className="block break-words text-sm text-muted-foreground">{a.qtd > 1 ? `${a.qtd} mensagens novas. Última: ` : ''}{a.texto}</span>
            </span>
          </button>
          <button type="button" onClick={() => dispensar(a.conversa)} aria-label="Fechar aviso" className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"><X className="size-4" aria-hidden /></button>
        </div>
      ))}
    </div>
  );
  }
}
