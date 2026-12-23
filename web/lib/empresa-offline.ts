import { sufixoEscopo } from '@/lib/escopo-offline';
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

/** Descarta as cópias (clientes, catálogo, agenda...) deste aparelho. O que foi feito sem internet e não enviou fica. */
async function descartarCopias(): Promise<void> {
  await substituirTudo('clientes', []);
  await substituirTudo('instalacoes', []);
  await substituirTudo('medicoes', []);
  await substituirTudo('pedidos', []);
  await substituirTudo('historicos', []);
  // Orçamentos ainda não enviados ficam (são trabalho do vendedor); o resto é cópia.
  for (const o of await todos<{ id: string; pendente?: boolean }>('orcamentos')) if (!o.pendente) await apagar('orcamentos', o.id);
  const recusados = await ler<string[]>('meta', 'recusados');
  await substituirTudo('meta', []);
  if (recusados) await gravar('meta', recusados, 'recusados');
  if (typeof caches !== 'undefined') {
    // Só as cópias DESTA conta (a Presencial tem as dela; o Presidente no mesmo tablet mantém as dele).
    const suf = sufixoEscopo();
    const daConta = (k: string) => (suf ? k.endsWith(suf) : !k.includes('-presencial-'));
    for (const k of await caches.keys()) if (k.startsWith('dados-') && daConta(k)) await caches.delete(k);
    // Páginas guardadas (nome e menu da pessoa anterior): apaga todas, menos a tela /offline (reserva sem dados de ninguém).
    for (const k of await caches.keys()) {
      if (!k.startsWith('paginas-') || !daConta(k)) continue;
      const c = await caches.open(k);
      for (const req of await c.keys()) if (new URL(req.url).pathname !== '/offline') await c.delete(req);
    }
  }
}

/**
 * Guarda a empresa e o usuário do aparelho; se mudou (troca de empresa, ou outra pessoa entrou neste aparelho),
 * limpa as cópias da outra empresa/pessoa, para ninguém ver clientes, preços e custos que não são seus.
 */
export async function ajustarParaEmpresa(lojaId: string, usuarioId?: string): Promise<boolean> {
  const antes = await ler<string>('meta', 'empresaId');
  const usuarioAntes = await ler<string>('meta', 'usuarioId');
  const mudou = antes !== lojaId || (usuarioId !== undefined && usuarioAntes !== undefined && usuarioAntes !== usuarioId);
  if (!mudou) {
    if (usuarioId !== undefined && usuarioAntes === undefined) await gravar('meta', usuarioId, 'usuarioId');
    return false;
  }
  if (antes !== undefined) await descartarCopias();
  await gravar('meta', lojaId, 'empresaId');
  if (usuarioId !== undefined) await gravar('meta', usuarioId, 'usuarioId');
  return antes !== undefined;
}

/**
 * Ao sair: NÃO apaga nada (Gabriel, 23/12/2026). Os dados continuam no aparelho para o uso sem internet; o isolamento entre contas
 * é feito no login (outra pessoa/empresa descarta a cópia em ajustarParaEmpresa) e, na conta Presencial, pelo espaço próprio do aparelho.
 */
export async function limparAoSair(): Promise<void> {
  /* intencionalmente vazio */
}
