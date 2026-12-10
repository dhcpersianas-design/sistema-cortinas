'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { MessagesSquare, WifiOff } from 'lucide-react';
import { useNaoLidasChat } from '@/lib/chat-aviso';

/** Alerta de mensagens novas do chat (o contador já é mantido pelo chat em qualquer tela). */
export function AlertaChat() {
  const n = useNaoLidasChat();
  if (n <= 0) return null;
  return (
    <Link href="/chat" className="flex min-h-11 items-center gap-3 rounded-xl border border-[color:var(--marca-1)]/35 bg-[color:var(--marca-1)]/10 px-4 py-2.5 text-sm">
      <MessagesSquare className="size-4 shrink-0" aria-hidden />
      <span>{n === 1 ? '1 mensagem nova no chat' : `${n} mensagens novas no chat`}</span>
      <span className="ml-auto whitespace-nowrap font-semibold text-muted-foreground">Abrir ›</span>
    </Link>
  );
}

/** Número de não lidas (usado no atalho Chat e no 4º número do painel do Funcionário). */
export function NaoLidasChat({ vazio = '' }: { vazio?: string }) {
  const n = useNaoLidasChat();
  return <>{n > 0 ? n : vazio}</>;
}

/** Aviso quando o aparelho está sem internet: os números do painel vêm do servidor. */
export function AvisoSemConexao() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const atualizar = () => setOffline(!navigator.onLine);
    atualizar();
    window.addEventListener('online', atualizar);
    window.addEventListener('offline', atualizar);
    return () => { window.removeEventListener('online', atualizar); window.removeEventListener('offline', atualizar); };
  }, []);
  if (!offline) return null;
  return (
    <div className="mb-4 flex min-h-11 items-center gap-3 rounded-xl border bg-muted px-4 py-2.5 text-sm" role="status">
      <WifiOff className="size-4 shrink-0" aria-hidden />
      <span>Sem conexão: os números do painel podem estar desatualizados. Orçamentos, clientes e agenda seguem funcionando.</span>
    </div>
  );
}
