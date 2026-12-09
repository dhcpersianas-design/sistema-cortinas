import { redirect } from 'next/navigation';

/** Tela desativada (Gabriel, 09/12/2026): o Gerente Geral foi aposentado. O componente permissoes.tsx fica só como histórico. */
export default function PaginaPermissoesGerente() {
  redirect('/equipe');
}
