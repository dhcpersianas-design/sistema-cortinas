import { apiServidor, exigirUsuario } from '@/lib/sessao';
import { Logs, type RespostaLogs } from './logs';

export default async function PaginaLogs() {
  await exigirUsuario('logs.ver');
  const { dados } = await apiServidor<RespostaLogs>('/api/logs');
  return <Logs inicial={dados ?? { registros: [], total: 0, pagina: 1, porPagina: 50, dias: 30, tipos: [], usuarios: [], podeExportar: false }} />;
}
