import { exigirUsuario } from '@/lib/sessao';
import { Estoque } from './estoque';

export default async function PaginaEstoque() {
  await exigirUsuario('compras.gerenciar');
  return <Estoque />;
}
