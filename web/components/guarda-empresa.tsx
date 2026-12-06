'use client';
import { useEffect } from 'react';
import { ajustarParaEmpresa } from '@/lib/empresa-offline';

/** Troca de empresa (ou de login): descarta a cópia offline da outra empresa. Não mostra nada na tela. */
export function GuardaEmpresa({ lojaId }: { lojaId: string }) {
  useEffect(() => { ajustarParaEmpresa(lojaId).catch(() => {}); }, [lojaId]);
  return null;
}
