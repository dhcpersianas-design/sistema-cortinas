import { exigirUsuario } from '@/lib/sessao';
import { Pacotes } from './pacotes';

export default async function PaginaPacotes() {
  const u = await exigirUsuario('social.ver');
  return <Pacotes podePublicar={u.permissoes.includes('social.publicar')} />;
}
