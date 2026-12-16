import { exigirUsuario } from '@/lib/sessao';
import { Duplicatas } from './duplicatas';

export default async function PaginaDuplicatas() {
  await exigirUsuario('terceirizados.gerenciar');
  return <Duplicatas />;
}
