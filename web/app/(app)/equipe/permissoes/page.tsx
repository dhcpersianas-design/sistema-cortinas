import Link from 'next/link';
import { apiServidor, exigirUsuario } from '@/lib/sessao';
import { PermissoesGerente, type Tela } from './permissoes';

export default async function PaginaPermissoesGerente() {
  await exigirUsuario('gerente.permissoes'); // só o Administrador
  const { dados } = await apiServidor<Tela>('/api/permissoes-gerente');
  return (
    <div className="flex flex-col gap-4">
      <Link href="/equipe" className="text-sm text-muted-foreground hover:underline">← Equipe</Link>
      <PermissoesGerente inicial={dados ?? { grupos: [] }} />
    </div>
  );
}
