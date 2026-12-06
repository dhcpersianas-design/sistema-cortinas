import { apagar, gravar, ler, substituirTudo, todos } from '@/lib/offline-db';
import { contarPendentes as pendentesClientes } from '@/lib/clientes-offline';
import { contarPendentes as pendentesOrcamentos } from '@/lib/orcamentos-offline';
import { contarPendentes as pendentesMedicoes } from '@/lib/medicoes-offline';
import { contarAceitesPendentes } from '@/lib/instalacoes-offline';

/**
 * Cada empresa tem os seus clientes, orçamentos, catálogo e agenda. O aparelho guarda uma cópia para
 * funcionar sem internet; ao trocar de empresa essa cópia é descartada e baixada de novo, para nunca
 * mostrar dado de uma empresa dentro da outra.
 */

/** Quantas coisas feitas sem internet ainda não foram enviadas (não podem se perder na troca). */
export async function pendenciasNoAparelho(): Promise<number> {
  const n = await Promise.all([pendentesClientes(), pendentesOrcamentos(), pendentesMedicoes(), contarAceitesPendentes()].map((p) => p.catch(() => 0)));
  return n.reduce((a, b) => a + b, 0);
}

/** Guarda a empresa do aparelho; se mudou (troca de empresa ou de login), limpa as cópias da outra. */
export async function ajustarParaEmpresa(lojaId: string): Promise<boolean> {
  const antes = await ler<string>('meta', 'empresaId');
  if (antes === lojaId) return false;
  if (antes !== undefined) {
    await substituirTudo('clientes', []);
    await substituirTudo('instalacoes', []);
    await substituirTudo('medicoes', []);
    // Orçamentos ainda não enviados ficam (são trabalho do vendedor); o resto é cópia da outra empresa.
    for (const o of await todos<{ id: string; pendente?: boolean }>('orcamentos')) if (!o.pendente) await apagar('orcamentos', o.id);
    const recusados = await ler<string[]>('meta', 'recusados');
    await substituirTudo('meta', []);
    if (recusados) await gravar('meta', recusados, 'recusados');
    if (typeof caches !== 'undefined') {
      for (const k of await caches.keys()) if (k.startsWith('dados-')) await caches.delete(k);
    }
  }
  await gravar('meta', lojaId, 'empresaId');
  return antes !== undefined;
}
