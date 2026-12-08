import { exigirUsuario } from '@/lib/sessao';
import { ServicosTerceirizados } from './servicos';

export default async function PaginaServicosTerceirizados() {
  await exigirUsuario('financeiro.gerenciar');
  return <ServicosTerceirizados />;
}
