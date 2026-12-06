'use client';
import { useState } from 'react';
import { Building2 } from 'lucide-react';
import { api } from '@/lib/cliente';
import { pendenciasNoAparelho } from '@/lib/empresa-offline';
import type { EmpresaResumo } from '@/lib/sessao-tipos';

/**
 * Seletor de empresa no topo (só o administrador). Trocar é raro: o sistema recarrega tudo na empresa escolhida.
 * Não deixa trocar se este aparelho tem coisa feita sem internet que ainda não foi enviada.
 */
export function SeletorEmpresa({ atualId, empresas }: { atualId: string; empresas: EmpresaResumo[] }) {
  const [erro, setErro] = useState<string | null>(null);
  const [trocando, setTrocando] = useState(false);
  if (empresas.length < 2) return null;

  async function trocar(id: string) {
    if (id === atualId) return;
    setErro(null); setTrocando(true);
    try {
      const n = await pendenciasNoAparelho();
      if (n > 0) throw new Error(`Há ${n} item(ns) feito(s) sem internet que ainda não foram enviados. Conecte-se, deixe enviar e troque de empresa depois.`);
      await api('/api/auth/empresa', { method: 'POST', corpo: { lojaId: id } });
      window.location.assign('/');
    } catch (e) {
      setErro((e as Error).message);
      setTrocando(false);
    }
  }

  return (
    <div className="relative min-w-0 max-sm:flex-1">
      <label className="flex h-10 min-w-0 items-center gap-1.5 rounded-full border bg-card px-2.5 text-sm font-medium">
        <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="sr-only">Empresa em uso</span>
        <select
          value={atualId} disabled={trocando} onChange={(e) => trocar(e.target.value)}
          className="h-full w-full min-w-0 flex-1 cursor-pointer truncate bg-transparent text-sm focus:outline-none sm:max-w-56"
        >
          {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
        </select>
      </label>
      {erro && (
        <p role="alert" className="absolute right-0 top-full z-50 mt-2 w-72 rounded-lg border border-destructive/40 bg-card p-3 text-xs text-destructive shadow-marca">{erro}</p>
      )}
    </div>
  );
}
