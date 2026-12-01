import { exigirUsuario } from '@/lib/sessao';
import { ModelosPersiana } from './modelos';

export default async function PaginaModelosPersiana() {
  await exigirUsuario('catalogo.editar');
  return <ModelosPersiana />;
}
