import { LogoDev } from '@/components/logo-dev';

/** Moldura das telas fora do sistema (login, nova senha, sem conexão): logo da DESENVOLVEDORA (neutra, sem nome de loja) e cartão central. */
export function TelaMarca({ titulo, subtitulo, children }: { titulo: string; subtitulo?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh items-center justify-center bg-[radial-gradient(60rem_30rem_at_50%_-10%,color-mix(in_srgb,var(--primary)_8%,transparent),transparent)] px-4 py-[max(2rem,env(safe-area-inset-top))]">
      <div className="entrar w-full max-w-md">
        <div className="mb-8 flex justify-center"><LogoDev className="h-16 sm:h-20" /></div>
        <div className="overflow-hidden rounded-3xl border bg-card shadow-marca">
          <div className="faixa-marca h-1" aria-hidden />
          <div className="p-6 sm:p-8">
            <h1 className="text-2xl font-semibold tracking-tight">{titulo}</h1>
            {subtitulo && <p className="mt-1 text-sm text-muted-foreground">{subtitulo}</p>}
            {children && <div className="mt-6">{children}</div>}
          </div>
        </div>
      </div>
    </main>
  );
}
