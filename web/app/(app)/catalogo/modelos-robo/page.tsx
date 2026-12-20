import { exigirUsuario } from '@/lib/sessao';
import { ModelosRobo } from './modelos';

export default async function PaginaModelosRobo() {
  await exigirUsuario('catalogo.editar');
  return <ModelosRobo />;
}
