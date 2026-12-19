'use client';
import { Globe } from 'lucide-react';
import { usePathname } from 'next/navigation';

/**
 * Botão redondo fixo no canto inferior esquerdo que abre o site da empresa em uso, em nova aba.
 * Fica abaixo das janelas (z-40) e some na impressão. O aviso verde ocupa o canto direito.
 */
export function BotaoSite({ site }: { site: string | null }) {
  // No Atendimento IA (WhatsApp), este botão cobria a primeira mensagem no celular (correção do Gabriel, 19/12/2026).
  const naTelaCheia = usePathname().startsWith('/whatsapp');
  // O site é da empresa em uso (cadastro da empresa); sem site cadastrado, o botão não aparece.
  if (!site || naTelaCheia) return null;
  const href = /^https?:\/\//i.test(site) ? site : `https://${site}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Abrir o site da empresa em nova aba"
      title="Site da empresa"
      style={{ bottom: 'calc(1rem + var(--barra-inferior) + var(--barra-extra, 0px) + env(safe-area-inset-bottom))', left: 'calc(1rem + var(--menu-lateral) + env(safe-area-inset-left))' }}
      className="fixed z-40 flex size-10 items-center justify-center gap-2 rounded-full border bg-card/80 opacity-80 sm:opacity-100 sm:size-12 text-card-foreground shadow-lg backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden sm:w-auto sm:px-4"
    >
      <Globe className="size-5" aria-hidden />
      <span className="hidden text-sm font-medium sm:inline">Site</span>
    </a>
  );
}
