'use client';
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { ACOES, acharBotaoSalvar, teclaDoEvento, teclasEfetivas } from '@/lib/atalhos';

/**
 * Atalhos de teclado do sistema (0.0.166). Ctrl+S salva a tela aberta (fixo); Alt+tecla abre a tela configurada em
 * "Atalhos de teclado". Só abre o que a conta já pode acessar. No celular não há teclado físico: nada acontece.
 */
export function AtalhosGlobais({ trocadas, permissoes }: { trocadas: Record<string, string>; permissoes: string[] }) {
  const router = useRouter();
  // Sempre o valor mais recente sem religar o ouvinte.
  const ref = useRef({ trocadas, permissoes, router });
  ref.current = { trocadas, permissoes, router };

  useEffect(() => {
    function aoApertar(ev: KeyboardEvent) {
      if (ev.defaultPrevented || ev.repeat || ev.isComposing) return;
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.code === 'KeyS') {
        ev.preventDefault(); // não abre o "Salvar página" do navegador
        acharBotaoSalvar(document)?.click();
        return;
      }
      const tecla = teclaDoEvento(ev);
      if (!tecla) return;
      const { trocadas: t, permissoes: perm, router: r } = ref.current;
      const efetivas = teclasEfetivas(t);
      const acao = ACOES.find((a) => efetivas[a.id] === tecla && (!a.permissao || perm.includes(a.permissao)));
      if (!acao) return;
      ev.preventDefault();
      r.push(acao.href);
    }
    window.addEventListener('keydown', aoApertar);
    return () => window.removeEventListener('keydown', aoApertar);
  }, []);

  return null;
}
