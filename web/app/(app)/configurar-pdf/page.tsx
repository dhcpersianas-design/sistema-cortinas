import { exigirUsuario } from '@/lib/sessao';
import { ConfigPdf } from './config-pdf';

export default async function PaginaConfigurarPdf() {
  await exigirUsuario('parametros.editar');
  return <ConfigPdf />;
}
