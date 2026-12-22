'use client';
import { useEffect, useRef, useState } from 'react';
import { ehClicavel } from '@/lib/desviar';

/**
 * Devolve [ref, sobre]. `sobre` é true quando algum ponto do elemento está em cima de um botão/link/campo da tela
 * (fora dele mesmo). O chamador deixa o elemento transparente e sem captar o toque nesse caso.
 */
export function useDesviar<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [sobre, setSobre] = useState(false);
  useEffect(() => {
    let t: number | undefined;
    const medir = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) { setSobre(false); return; }
      const pontos: [number, number][] = [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]];
      const cobre = pontos.some(([x, y]) => {
        const abaixo = document.elementsFromPoint(r.left + r.width * x, r.top + r.height * y)
          .find((n) => !el.contains(n) && n !== document.documentElement && n !== document.body);
        return ehClicavel(abaixo);
      });
      setSobre(cobre);
    };
    const agendar = () => { window.clearTimeout(t); t = window.setTimeout(medir, 120); };
    agendar();
    window.addEventListener('scroll', agendar, { capture: true, passive: true });
    window.addEventListener('resize', agendar);
    const obs = new MutationObserver(agendar);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => { window.clearTimeout(t); window.removeEventListener('scroll', agendar, true); window.removeEventListener('resize', agendar); obs.disconnect(); };
  }, []);
  return [ref, sobre] as const;
}
