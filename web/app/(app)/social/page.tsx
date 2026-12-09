import { exigirUsuario } from '@/lib/sessao';
import { Calendario } from './calendario';

export default async function PaginaSocial() {
  const u = await exigirUsuario('social.ver');
  return <Calendario podeEditar={u.permissoes.includes('social.editar')} podePublicar={u.permissoes.includes('social.publicar')} />;
}
