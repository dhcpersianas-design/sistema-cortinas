import { exigirUsuario } from '@/lib/sessao';
import { ModelosCortina } from './modelos';

export default async function PaginaModelos() {
  const u = await exigirUsuario('modelos.criar');
  return <ModelosCortina aprovador={u.permissoes.includes('catalogo.editar')} />;
}
