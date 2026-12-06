import { Logo } from '@/components/logo';
import type { EmpresaAtual } from '@/lib/sessao-tipos';

/**
 * Marca da empresa em uso no topo: a logo do sistema (versões clara/escura) quando é a que veio com ele,
 * a imagem enviada pela empresa, ou só o nome quando ainda não tem logo.
 */
export function MarcaEmpresa({ empresa }: { empresa: EmpresaAtual }) {
  if (empresa.logoOrigem === 'SISTEMA') return <Logo className="h-full" />;
  if (empresa.temLogo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={`/api/empresa/logo?v=${encodeURIComponent(empresa.logoVersao ?? '')}`} alt={empresa.nome}
        className="h-full w-auto max-w-48 rounded-md bg-white object-contain px-1.5 py-0.5" />
    );
  }
  return <span className="min-w-0 max-w-48 truncate text-base font-bold tracking-tight">{empresa.nome}</span>;
}
