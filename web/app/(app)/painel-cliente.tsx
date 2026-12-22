'use client';
import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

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
