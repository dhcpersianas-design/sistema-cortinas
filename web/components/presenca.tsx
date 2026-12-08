'use client';
import { useEffect } from 'react';

/** Avisa o servidor, a cada 2 minutos, que a pessoa está com o sistema aberto (bolinha verde na Equipe). Não mostra nada. */
export function Presenca() {
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        fetch('/api/auth/ping', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
      }
    };
    ping();
    const t = setInterval(ping, 120_000);
    document.addEventListener('visibilitychange', ping);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', ping); };
  }, []);
  return null;
}
