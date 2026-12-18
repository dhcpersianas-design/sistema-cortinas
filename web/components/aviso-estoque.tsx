'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/cliente';

type Linha = { sku: string; nome: string; unidade: string; local: string; precisa: string; saldo: string; falta?: string };

/**
 * Estoque de insumos (0.0.135): aviso, SEM bloquear a venda, quando o saldo de deslizante/entretela/garra/terminal não cobre o orçamento ou
 * o pedido. Fica em silêncio quando está tudo coberto, sem internet ou sem permissão.
 */
export function AvisoEstoque({ url, chave }: { url: string; chave?: string | number | null }) {
  const [linhas, setLinhas] = useState<Linha[]>([]);
  useEffect(() => {
    let vivo = true;
    api<{ aviso: Linha[] }>(url).then((r) => { if (vivo) setLinhas(r.aviso); }).catch(() => { if (vivo) setLinhas([]); });
    return () => { vivo = false; };
  }, [url, chave]);
  if (linhas.length === 0) return null;
  const n = (v: string) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  return (
    <div role="status" className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
      <p className="font-medium">Estoque de insumos não cobre este pedido (a venda segue normal):</p>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {linhas.map((l) => (
          <li key={l.sku}>{l.nome}: precisa de {n(l.precisa)} {l.unidade}, saldo {n(l.saldo)} {l.unidade}{l.local === 'COSTUREIRA' ? ' (com a costureira)' : l.local === 'CASA' ? ' (em casa)' : ''}.</li>
        ))}
      </ul>
    </div>
  );
}
