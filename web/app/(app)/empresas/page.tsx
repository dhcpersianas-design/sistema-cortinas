import { empresaAtual, exigirUsuario } from '@/lib/sessao';
import { Empresas } from './empresas';

export default async function PaginaEmpresas() {
  await exigirUsuario('usuarios.gerenciar');
  const { empresa, empresas } = await empresaAtual();
  if (!empresa) return null;
  return <Empresas atual={empresa} todas={empresas} />;
}
