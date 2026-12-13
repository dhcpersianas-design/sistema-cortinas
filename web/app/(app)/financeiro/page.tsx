import { exigirUsuario } from '@/lib/sessao';
import { Financeiro } from './financeiro';

export default async function PaginaFinanceiro() {
  const u = await exigirUsuario('financeiro.gerenciar');
  return <Financeiro podeConfigurar={u.permissoes.includes('financeiro.configurar')} />;
}
