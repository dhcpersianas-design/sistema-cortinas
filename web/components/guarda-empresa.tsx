'use client';
import { useEffect } from 'react';
import { ajustarParaEmpresa } from '@/lib/empresa-offline';

/** Troca de empresa (ou de login): descarta a cópia offline da outra empresa. Não mostra nada na tela. */
export function GuardaEmpresa({ lojaId, usuarioId }: { lojaId: string; usuarioId: string }) {
  useEffect(() => { ajustarParaEmpresa(lojaId, usuarioId).catch(() => {}); }, [lojaId, usuarioId]);
  return null;
}
