'use client';
import { useEffect } from 'react';
import { definirEscopoOffline } from '@/lib/escopo-offline';

/** Avisa o service worker de quem são os dados, na hora (usado no login e no sair, antes da primeira tela da conta nova). */
export function escopoDaConta(u: { id: string; perfil: string } | null): string | null {
  return u && u.perfil === 'PRESENCIAL' ? `presencial-${u.id}` : null;
}
export async function avisarEscopoSW(escopo: string | null): Promise<void> {
  try {
    if (!('serviceWorker' in navigator)) return;
    const r = await Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((ok) => setTimeout(() => ok(undefined), 1500))]);
    r?.active?.postMessage({ tipo: 'escopo', escopo });
    await new Promise((ok) => setTimeout(ok, 50)); // dá tempo de o service worker gravar antes da primeira tela da conta nova
  } catch { /* sem service worker: nada a avisar */ }
}

/** Define de quem são os dados do aparelho (banco local e cache do service worker). Renderizado antes de qualquer tela que leia dados offline. */
export function EscopoOffline({ escopo }: { escopo: string | null }) {
  definirEscopoOffline(escopo); // na renderização: precisa valer antes dos efeitos das telas filhas
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const avisar = () => { void avisarEscopoSW(escopo); };
    avisar();
    navigator.serviceWorker.addEventListener('controllerchange', avisar);
    return () => navigator.serviceWorker.removeEventListener('controllerchange', avisar);
  }, [escopo]);
  return null;
}
