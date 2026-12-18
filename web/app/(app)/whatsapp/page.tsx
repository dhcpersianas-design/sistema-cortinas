import { exigirUsuario } from '@/lib/sessao';
import { AtendimentoIa } from './atendimento';

export default async function PaginaAtendimentoIa() {
  await exigirUsuario('gerente.permissoes');
  return <AtendimentoIa />;
}
