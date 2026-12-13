'use client';
import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound } from 'lucide-react';
import { api } from '@/lib/cliente';

/**
 * Senha provisória de 6 dígitos (só o Presidente vê), no painel inicial logo abaixo da versão (Gabriel, 13/12/2026).
 * Muda a cada 5 minutos, como o aplicativo autenticador; o contador mostra quanto falta. Copiar para enviar a quem precisar.
 */
export function CodigoProvisorio() {
  const [codigo, setCodigo] = useState<string | null>(null);
  const [resta, setResta] = useState(0);
  const [periodo, setPeriodo] = useState(300);
  const [copiado, setCopiado] = useState(false);
  const [erro, setErro] = useState(false);

  const buscar = useCallback(async () => {
    try {
      const r = await api<{ codigo: string; restanteSeg: number; periodoSeg: number }>('/api/auditoria/codigo');
      setCodigo(r.codigo); setResta(r.restanteSeg); setPeriodo(r.periodoSeg); setErro(false);
    } catch { setErro(true); }
  }, []);

  useEffect(() => { void buscar(); }, [buscar]);
  useEffect(() => {
    const t = setInterval(() => {
      setResta((r) => {
        if (r <= 1) { void buscar(); return 0; }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [buscar]);

  async function copiar() {
    if (!codigo) return;
    try { await navigator.clipboard.writeText(codigo); } catch { /* sem permissão de área de transferência */ }
    setCopiado(true); setTimeout(() => setCopiado(false), 1800);
  }

  if (erro && !codigo) return null;
  const mm = String(Math.floor(resta / 60)).padStart(2, '0'), ss = String(resta % 60).padStart(2, '0');
  const pct = Math.max(0, Math.min(100, (resta / periodo) * 100));
  return (
    <div className="mt-3 w-full max-w-md rounded-2xl border bg-card p-4" aria-label="Senha provisória">
      <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <KeyRound className="size-4" aria-hidden /> Senha provisória (Modo Auditoria e modelos)
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-5xl font-bold tracking-[0.2em] sm:text-6xl" aria-live="off">{codigo ?? '······'}</span>
        <button type="button" onClick={copiar} aria-label="Copiar senha provisória"
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-xl border px-3 text-sm font-semibold">
          <Copy className="size-4" aria-hidden />{copiado ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-3 text-sm text-muted-foreground">
        <span className="tabular-nums">Troca em {mm}:{ss}</span>
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary transition-all" style={{ width: `${pct}%` }} /></span>
      </div>
    </div>
  );
}
