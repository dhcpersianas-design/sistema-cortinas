import { apiServidor, exigirUsuario } from '@/lib/sessao';
import { Atalhos } from './atalhos';

export default async function PaginaAtalhos() {
  const u = await exigirUsuario();
  const { dados } = await apiServidor<{ teclas: Record<string, string> }>('/api/atalhos');
  return <Atalhos trocadas={dados?.teclas ?? {}} permissoes={u.permissoes} podeEditar={u.permissoes.includes('parametros.editar')} />;
}
