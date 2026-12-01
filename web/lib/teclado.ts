'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

/**
 * Uso pelo teclado nas listas (Gabriel, 01/12/2026): digitar na busca, escolher com ↑/↓ e
 * Enter, sem precisar do mouse.
 */

/** Computador com mouse (não celular/tablet): só nele o cursor vai sozinho para a busca. */
export function temMouse(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/** Põe o cursor no campo só no computador; no iPhone o teclado abriria cobrindo a lista. */
export function focarNoComputador(el: HTMLElement | null | undefined) {
  if (el && temMouse()) el.focus({ preventScroll: true });
}

/** Próxima linha destacada. -1 = nenhuma. A lista não dá a volta (para no fim e no começo). */
export function proximoIndice(atual: number, total: number, tecla: string): number {
  if (total <= 0) return -1;
  if (tecla === 'ArrowDown') return atual < 0 ? 0 : Math.min(total - 1, atual + 1);
  if (tecla === 'ArrowUp') return atual <= 0 ? 0 : Math.min(total - 1, atual - 1);
  if (tecla === 'Home') return 0;
  if (tecla === 'End') return total - 1;
  return Math.min(atual, total - 1);
}

const SELETOR_ITEM = '[data-teclado-item]';

/**
 * Navegação por setas numa lista. Marque cada linha com `data-teclado-item` dentro do
 * elemento de `listaRef`; ponha `onKeyDown` no campo de busca. Enter "clica" a linha
 * destacada (ou o elemento `data-teclado-abrir` dentro dela).
 *
 * - `chave`: quando muda (ex.: o texto buscado), o destaque volta ao início.
 * - `destacarPrimeiro`: já destaca a 1ª linha (Enter escolhe o 1º resultado da busca).
 */
export function useListaTeclado({ chave, destacarPrimeiro = false, onVoltar }: {
  chave?: unknown; destacarPrimeiro?: boolean; onVoltar?: () => void;
} = {}) {
  const listaRef = useRef<HTMLDivElement | null>(null);
  const [ativo, setAtivo] = useState(destacarPrimeiro ? 0 : -1);
  const rolar = useRef(false);

  const itens = useCallback(() => Array.from(listaRef.current?.querySelectorAll<HTMLElement>(SELETOR_ITEM) ?? []), []);

  useEffect(() => { setAtivo(destacarPrimeiro ? 0 : -1); }, [chave, destacarPrimeiro]);

  // Marca a linha destacada a cada desenho (a lista pode mudar sem a chave mudar).
  useLayoutEffect(() => {
    const todos = itens();
    const i = todos.length ? Math.min(ativo, todos.length - 1) : -1;
    todos.forEach((el, n) => {
      if (n === i) el.setAttribute('data-teclado-ativo', '');
      else el.removeAttribute('data-teclado-ativo');
    });
    if (rolar.current && i >= 0) {
      rolar.current = false;
      todos[i]!.scrollIntoView?.({ block: 'nearest' });
    }
  });

  const onKeyDown = useCallback((ev: KeyboardEvent<HTMLElement>) => {
    if (ev.nativeEvent.isComposing) return;
    const todos = itens();
    if (['ArrowDown', 'ArrowUp'].includes(ev.key) || ((ev.key === 'Home' || ev.key === 'End') && ev.ctrlKey)) {
      if (!todos.length) return;
      ev.preventDefault();
      rolar.current = true;
      setAtivo((a) => proximoIndice(Math.min(a, todos.length - 1), todos.length, ev.key));
      return;
    }
    if (ev.key === 'Enter') {
      const i = Math.min(ativo, todos.length - 1);
      const el = i >= 0 ? todos[i] : undefined;
      if (!el) return;
      ev.preventDefault(); // não envia o formulário em volta
      const alvo = el.querySelector<HTMLElement>('[data-teclado-abrir]') ?? el;
      alvo.click();
      return;
    }
    if (onVoltar && (ev.key === 'Backspace' || ev.key === 'ArrowLeft') && (ev.currentTarget as HTMLInputElement).value === '') {
      ev.preventDefault();
      onVoltar();
    }
  }, [ativo, itens, onVoltar]);

  return { listaRef, onKeyDown, ativo, setAtivo };
}

/**
 * Atalho para telas com campo de busca + lista: ↑/↓ e Enter na busca, o 1º resultado já
 * destacado quando há texto, e o cursor na busca ao abrir a tela (só no computador).
 */
export function useBuscaComLista(texto: string, { focar = true }: { focar?: boolean } = {}) {
  const { listaRef, onKeyDown } = useListaTeclado({ chave: texto, destacarPrimeiro: texto.trim() !== '' });
  return { listaRef, propsBusca: { onKeyDown, ref: focar ? focarNoComputador : undefined, autoComplete: 'off' } };
}
