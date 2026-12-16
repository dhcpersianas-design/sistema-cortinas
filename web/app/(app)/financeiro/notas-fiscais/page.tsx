import { exigirUsuario } from '@/lib/sessao';
import { NotasImportadas } from '../../pedidos/notas-importadas';

export default async function PaginaNotasFiscais() {
  await exigirUsuario('financeiro.gerenciar');
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">Notas fiscais</h1>
      <NotasImportadas mostrarBusca />
    </div>
  );
}
