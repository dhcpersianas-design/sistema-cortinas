import { exigirUsuario } from '@/lib/sessao';
import { MensagensRapidas } from './mensagens';

export default async function PaginaMensagensRapidas() {
  const u = await exigirUsuario();
  return <MensagensRapidas usuarioId={u.id} />;
}
