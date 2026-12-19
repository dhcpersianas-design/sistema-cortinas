'use client';
import { useEffect } from 'react';

/**
 * Animações padrão do sistema (Gabriel, 19/12/2026). Um só lugar para todas as telas:
 * - Entrada: elementos com data-sl="fundo|modal|folha|esq|dir|menu" entram por CSS (globals.css).
 * - Saída: quando o React remove um desses elementos, uma cópia inerte (sem cliques, sem foco) toca a saída
 *   pelo mesmo lado e se apaga sozinha; a tela real já está livre, então nada trava nem deixa camada fantasma.
 * - Botões: o "toque" é CSS (globals.css); aqui só o freio de clique duplo em botões de enviar formulário.
 * Quem pede menos movimento no aparelho (prefers-reduced-motion) não vê nada disso.
 */
const DURACAO_SAIDA_MS = 220;
const FIXOS = new Set(['fundo', 'modal', 'folha', 'esq']);

export function AnimacoesGlobais() {
  useEffect(() => {
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)');

    const observador = new MutationObserver((mudancas) => {
      if (reduzir.matches) return;
      for (const m of mudancas) {
        m.removedNodes.forEach((no) => {
          if (!(no instanceof HTMLElement)) return;
          if (no.classList.contains('sl-saindo')) return;
          const marcado = no.dataset.sl ? no : no.querySelector<HTMLElement>('[data-sl]');
          if (!marcado) return;
          try {
            const copia = no.cloneNode(true) as HTMLElement;
            copia.classList.add('sl-saindo');
            copia.setAttribute('aria-hidden', 'true');
            copia.setAttribute('inert', '');
            copia.querySelectorAll('[autofocus]').forEach((e) => e.removeAttribute('autofocus'));
            // Camadas fixas saem no corpo da página; as demais (menus, avisos) voltam ao lugar onde estavam.
            const fixo = no.classList.contains('fixed') || (no.dataset.sl ? FIXOS.has(no.dataset.sl) : false);
            const destino = fixo || !m.target.isConnected ? document.body : (m.target as HTMLElement);
            destino.appendChild(copia);
            window.setTimeout(() => copia.remove(), DURACAO_SAIDA_MS + 60);
          } catch {
            /* sem animação de saída: a tela real já está certa */
          }
        });
      }
    });
    observador.observe(document.body, { childList: true, subtree: true });

    // Botão de enviar formulário não aceita clique duplo (a 1ª ação segue na hora; só repetições coladas são ignoradas).
    const ultimo = new WeakMap<HTMLElement, number>();
    const aoClicar = (e: MouseEvent) => {
      const b = (e.target as HTMLElement | null)?.closest?.('button');
      if (!b || b.type !== 'submit' || b.disabled) return;
      const agora = Date.now();
      if (agora - (ultimo.get(b) ?? 0) < 700) { e.preventDefault(); e.stopPropagation(); return; }
      ultimo.set(b, agora);
    };
    document.addEventListener('click', aoClicar, true);

    return () => { observador.disconnect(); document.removeEventListener('click', aoClicar, true); };
  }, []);
  return null;
}
