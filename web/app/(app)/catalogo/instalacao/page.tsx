import { exigirUsuario } from '@/lib/sessao';
import { RegrasInstalacao } from './regras';

export default async function PaginaRegrasInstalacao() {
  await exigirUsuario('precos.editar');
  return <RegrasInstalacao />;
}
