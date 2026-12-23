'use client';
import { useEffect } from 'react';
import { baixarPacote as pacoteClientes } from '@/lib/clientes-offline';
import { baixarPacote as pacoteOrcamentos, carregarCatalogo, carregarModelosCortina, carregarModelosPersiana, carregarRegraCartao } from '@/lib/orcamentos-offline';
import { carregarPacote as pacoteMedicoes } from '@/lib/medicoes-offline';
import { baixarPacotePedidos } from '@/lib/pedidos-offline';
import { carregarInstalacoes } from '@/lib/instalacoes-offline';
import { guardarBaseDoPdf } from '@/lib/pdf-offline';

/**
 * Prepara o aparelho para trabalhar sem internet (Gabriel, 23/12/2026): ao abrir o sistema com rede (e quando a rede volta),
 * baixa clientes, orçamentos, catálogo, modelos, regra do cartão, agenda, instalações e pedidos (só consulta), e pede ao service worker para guardar
 * as telas principais. Não mostra nada na tela e ignora qualquer falha (a pessoa pode estar sem permissão ou sem sinal).
 * Segue as permissões da conta: o que a rota recusa simplesmente não é baixado.
 */
export function PreparaOffline() {
  useEffect(() => {
    let rodando = false;
    async function preparar() {
      if (rodando || !navigator.onLine) return;
      rodando = true;
      try {
        const passos: Array<() => Promise<unknown>> = [
          () => pacoteClientes(), () => pacoteOrcamentos(), () => carregarCatalogo(), () => carregarModelosCortina(), () => carregarModelosPersiana(),
          () => carregarRegraCartao(), () => pacoteMedicoes(), () => carregarInstalacoes(), () => baixarPacotePedidos(), () => guardarBaseDoPdf(), () => fetch('/api/catalogo/produtos?consulta=1', { credentials: 'same-origin' }), () => fetch('/api/mensagens-rapidas', { credentials: 'same-origin' }),
        ];
        // Um de cada vez: não disputa a rede com a tela que a pessoa está usando.
        for (const p of passos) { try { await p(); } catch { /* sem permissão ou sem sinal: segue */ } }
        const sw = await navigator.serviceWorker?.ready.catch(() => null);
        sw?.active?.postMessage({ tipo: 'preparar' });
      } finally { rodando = false; }
    }
    const t = window.setTimeout(preparar, 2500);
    window.addEventListener('online', preparar);
    return () => { window.clearTimeout(t); window.removeEventListener('online', preparar); };
  }, []);
  return null;
}
