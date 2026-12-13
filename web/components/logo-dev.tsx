import { cn } from '@/lib/utils';

/**
 * Logo da DESENVOLVEDORA do sistema (provisória, referência "DEV"). Aparece só nas telas antes do login e nunca mostra
 * nome de loja (Gabriel, 13/12/2026). Para trocar pela logo oficial: substitua web/public/logo-dev.svg e logo-dev.png.
 * Usa as cores do tema (texto claro/escuro), então vale nos dois temas.
 */
export function LogoDev({ className }: { className?: string }) {
  return (
    <span className={cn('inline-block', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-dev.svg" alt="Desenvolvedora do sistema" width={309} height={111} className="logo-clara h-full w-auto" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-dev-escuro.svg" alt="Desenvolvedora do sistema" width={309} height={111} className="logo-escura h-full w-auto" />
    </span>
  );
}
