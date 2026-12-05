import { Globe } from 'lucide-react';
import { URL_SITE_EMPRESA } from '@/lib/site-empresa';

/**
 * Botão redondo fixo no canto inferior esquerdo que abre o site da empresa em nova aba.
 * Fica abaixo das janelas (z-40) e some na impressão. O aviso verde ocupa o canto direito.
 */
export function BotaoSite() {
  return (
    <a
      href={URL_SITE_EMPRESA}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Abrir o site da empresa em nova aba"
      title="Site da empresa"
      style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))', left: 'calc(1rem + env(safe-area-inset-left))' }}
      className="fixed z-40 flex size-12 items-center justify-center gap-2 rounded-full border bg-card/90 text-card-foreground shadow-lg backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden sm:w-auto sm:px-4"
    >
      <Globe className="size-5" aria-hidden />
      <span className="hidden text-sm font-medium sm:inline">Site</span>
    </a>
  );
}
