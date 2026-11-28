import { Suspense } from 'react';
import { exigirUsuario } from '@/lib/sessao';
import { Combustivel } from './combustivel';

/** Custo de combustível por cliente: interno, só para quem tem acesso total. */
export default async function PaginaCombustivel() {
  await exigirUsuario('financeiro.gerenciar');
  return <Suspense><Combustivel /></Suspense>;
}
