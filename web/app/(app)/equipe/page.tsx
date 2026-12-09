import { apiServidor, empresaAtual, exigirUsuario } from '@/lib/sessao';
import { Equipe, type Membro } from './equipe';

export default async function PaginaEquipe() {
  const eu = await exigirUsuario('usuarios.gerenciar');
  const { dados } = await apiServidor<{ usuarios: Membro[] }>('/api/usuarios');
  const { empresa, empresas } = await empresaAtual();
  return <Equipe souAdmin={eu.permissoes.includes('gerente.permissoes')} inicial={dados?.usuarios ?? []} meuId={eu.id} empresas={empresas} empresaAtualId={empresa?.id ?? ''} />;
}
