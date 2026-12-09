import { exigirUsuario } from '@/lib/sessao';
import { Conteudo } from './conteudo';

export default async function PaginaConteudo() {
  const u = await exigirUsuario('social.ver');
  return <Conteudo podeEditar={u.permissoes.includes('social.editar')} podeLimpar={u.permissoes.includes('social.publicar')} />;
}
