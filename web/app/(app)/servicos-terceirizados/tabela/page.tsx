import { exigirUsuario } from '@/lib/sessao';
import { TabelaInstalacao } from './tabela';

export default async function PaginaTabelaInstalacao() {
  await exigirUsuario('terceirizados.gerenciar');
  return <TabelaInstalacao />;
}
