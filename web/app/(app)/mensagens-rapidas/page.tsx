import { exigirUsuario } from '@/lib/sessao';
import { MensagensRapidas } from './mensagens';

export default async function PaginaMensagensRapidas() {
  const u = await exigirUsuario('orcamentos.proprios');
  return <MensagensRapidas usuarioId={u.id} />;
}
