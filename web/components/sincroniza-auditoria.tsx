'use client';
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/cliente';

/**
 * 0.0.118: o menu e as permissões do Funcionário são montados no servidor. Esta peça confere a cada 15 s se o Modo Auditoria
 * foi ligado (pelo Presidente) ou venceu e atualiza a tela sozinha, sem precisar recarregar a página.
 */
export function SincronizaAuditoria({ ativo }: { ativo: boolean }) {
  const router = useRouter();
  const atual = useRef(ativo);
  useEffect(() => { atual.current = ativo; }, [ativo]);
  useEffect(() => {
    const conferir = async () => {
      try {
        const s = await api<{ ativo: boolean }>('/api/auditoria/situacao');
        if (Boolean(s.ativo) !== atual.current) { atual.current = Boolean(s.ativo); router.refresh(); }
      } catch { /* sem conexão: tenta de novo */ }
    };
    const t = setInterval(() => { void conferir(); }, 15_000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
