import { redirect } from 'next/navigation';
import { exigirUsuario } from '@/lib/sessao';

// Ver. 0.0.79: as instalações agora fazem parte da Agenda única. Endereços antigos continuam funcionando:
// /instalacoes -> /agenda e /instalacoes?p=<pedido> (aceite na obra) -> /agenda?i=<pedido>.
export default async function PaginaInstalacoes({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  await exigirUsuario('pedidos.proprios');
  const { p } = await searchParams;
  redirect(p ? `/agenda?i=${encodeURIComponent(p)}` : '/agenda');
}
