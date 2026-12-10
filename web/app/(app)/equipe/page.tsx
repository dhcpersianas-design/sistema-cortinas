import { apiServidor, empresaAtual, exigirUsuario } from '@/lib/sessao';
import { Equipe, type Membro } from './equipe';

export default async function PaginaEquipe() {
  const eu = await exigirUsuario('usuarios.gerenciar');
  const { dados } = await apiServidor<{ usuarios: Membro[] }>('/api/usuarios');
  // Manual do robô removido do sistema (Gabriel, 09/12/2026): chamada desativada.
  // const { dados: manual } = await apiServidor<{ versao: string; sistema: string }>('/api/manual-robo/info');
  const { empresa, empresas } = await empresaAtual();
  return <Equipe souAdmin={eu.permissoes.includes('gerente.permissoes')} inicial={dados?.usuarios ?? []} meuId={eu.id} empresas={empresas} empresaAtualId={empresa?.id ?? ''} />;
}
