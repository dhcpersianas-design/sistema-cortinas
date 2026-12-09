'use client';
import { useEffect, useState } from 'react';

/**
 * Ponte entre o chat e o aviso na tela (Gabriel, 09/12/2026).
 * - `chatEstado.ativa`: conversa aberta e visível agora (o aviso não aparece para ela).
 * - não lidas: total mostrado no card "Chat interno" do menu.
 */
export const chatEstado: { ativa: string | null; naoLidas: number } = { ativa: null, naoLidas: 0 };
const EV_LIDAS = 'chat-nao-lidas';
export const EV_ABRIR = 'chat-abrir';

export function definirNaoLidas(n: number) {
  chatEstado.naoLidas = n;
  window.dispatchEvent(new CustomEvent(EV_LIDAS, { detail: n }));
}

export function useNaoLidasChat(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(chatEstado.naoLidas);
    const ouvir = (e: Event) => setN((e as CustomEvent<number>).detail);
    window.addEventListener(EV_LIDAS, ouvir);
    return () => window.removeEventListener(EV_LIDAS, ouvir);
  }, []);
  return n;
}
