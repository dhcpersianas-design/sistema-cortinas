import { exigirUsuario } from '@/lib/sessao';
import { TabelaInstalacao } from './tabela';

export default async function PaginaTabelaInstalacao() {
  await exigirUsuario('financeiro.gerenciar');
  return <TabelaInstalacao />;
}
