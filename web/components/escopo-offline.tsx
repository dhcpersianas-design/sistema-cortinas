'use client';
import { useEffect } from 'react';
import { definirEscopoOffline } from '@/lib/escopo-offline';

/** Define de quem são os dados do aparelho (banco local e cache do service worker). Renderizado antes de qualquer tela que leia dados offline. */
export function EscopoOffline({ escopo }: { escopo: string | null }) {
  definirEscopoOffline(escopo); // na renderização: precisa valer antes dos efeitos das telas filhas
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const avisar = () => navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ tipo: 'escopo', escopo })).catch(() => {});
    avisar();
    navigator.serviceWorker.addEventListener('controllerchange', avisar);
    return () => navigator.serviceWorker.removeEventListener('controllerchange', avisar);
  }, [escopo]);
  return null;
}
