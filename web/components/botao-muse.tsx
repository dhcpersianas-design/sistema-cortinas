import { Sparkles } from 'lucide-react';
import { URL_MUSE_PADRAO } from '@/lib/muse';
import type { EmpresaAtual } from '@/lib/sessao-tipos';

/**
 * Botão redondo fixo no canto inferior direito, logo acima do balão do chat, que abre a Muse em nova aba.
 * Só o Presidente vê (o layout decide). A foto do agente é da empresa; sem foto, mostra o ícone padrão.
 */
export function BotaoMuse({ empresa }: { empresa: EmpresaAtual }) {
  const href = empresa.museUrl || URL_MUSE_PADRAO;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Abrir a Muse em nova aba"
      title="Abrir a Muse"
      // 1rem (margem) + 3.5rem (balão do chat) + 0.75rem de respiro acima do balão.
      style={{ bottom: 'calc(5.25rem + var(--barra-inferior) + var(--barra-extra, 0px) + env(safe-area-inset-bottom))', right: 'calc(1rem + env(safe-area-inset-right))' }}
      className="fixed z-40 flex size-12 items-center justify-center overflow-hidden rounded-full border-2 border-card bg-primary text-primary-foreground shadow-xl transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 print:hidden"
    >
      {empresa.temMuseFoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/empresa/muse-foto?v=${encodeURIComponent(empresa.museFotoVersao ?? '')}`} alt="" className="size-full object-cover" />
      ) : (
        <Sparkles className="size-5" aria-hidden />
      )}
    </a>
  );
}
