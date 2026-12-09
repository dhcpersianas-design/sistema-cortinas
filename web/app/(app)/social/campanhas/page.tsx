import { exigirUsuario } from '@/lib/sessao';
import { Campanhas } from './campanhas';

export default async function PaginaCampanhas() {
  const u = await exigirUsuario('social.ver');
  return <Campanhas podeEditar={u.permissoes.includes('social.editar')} />;
}
