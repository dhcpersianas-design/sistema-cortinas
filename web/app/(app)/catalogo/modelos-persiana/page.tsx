import { exigirUsuario } from '@/lib/sessao';
import { ModelosPersiana } from './modelos';

export default async function PaginaModelosPersiana() {
  const u = await exigirUsuario('modelos.criar');
  return <ModelosPersiana aprovador={u.permissoes.includes('catalogo.editar')} />;
}
