"use client";

import { useEffect } from 'react';

/**
 * Gerente Geral não envia nada pelo WhatsApp (Gabriel, 09/12/2026). Esconde todo botão/link de WhatsApp e barra qualquer abertura de
 * wa.me / whatsapp.com. A API também recusa (permissão whatsapp.enviar); isto só evita botão que não funciona.
 */
const ZAP = /(^|\/\/)(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|whatsapp:)/i;

export function SemWhatsapp() {
  useEffect(() => {
    const estilo = document.createElement('style');
    estilo.textContent = 'a[href*="wa.me"], a[href*="whatsapp.com"], a[href^="whatsapp:"] { display: none !important; }';
    document.head.appendChild(estilo);
    const clique = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a');
      if (a && ZAP.test(a.getAttribute('href') ?? '')) { e.preventDefault(); e.stopPropagation(); }
    };
    document.addEventListener('click', clique, true);
    const abrir = window.open.bind(window);
    window.open = ((url?: string | URL, ...r: unknown[]) => (ZAP.test(String(url ?? '')) ? null : abrir(url, ...(r as [string?, string?]))) ) as typeof window.open;
    return () => { document.removeEventListener('click', clique, true); estilo.remove(); window.open = abrir; };
  }, []);
  return null;
}
