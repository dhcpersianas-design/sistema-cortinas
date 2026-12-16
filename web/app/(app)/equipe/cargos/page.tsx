import { apiServidor, exigirUsuario } from '@/lib/sessao';
import { PermissoesCargo, type Tela } from './cargos';

/** Permissões do Atendente - Nível 1 nesta empresa (Gabriel, 16/12/2026). Só o Presidente. */
export default async function PaginaPermissoesCargo() {
  await exigirUsuario('usuarios.gerenciar');
  const { dados } = await apiServidor<Tela>('/api/permissoes-cargo/ATENDENTE');
  if (!dados) return <p className="text-sm text-destructive">Não foi possível carregar as permissões.</p>;
  return <PermissoesCargo inicial={dados} />;
}
