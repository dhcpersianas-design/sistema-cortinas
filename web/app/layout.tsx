import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { RegistrarSW } from '@/components/registrar-sw';
import { apiServidor } from '@/lib/sessao';

/**
 * Prévia de link (WhatsApp e outros): mostra a logo da DHC em vez de só o endereço do sistema
 * (Gabriel, 27/11/2026). A imagem precisa de endereço completo: vem de SITE_URL (ou do domínio de produção).
 */
const SITE = process.env.SITE_URL ?? 'https://sistema.dhcpersianas.com.br';
export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: 'Sistema de Gestão',
  description: 'Orçamentos, produção e gestão',
  appleWebApp: { capable: true, title: 'Sistema', statusBarStyle: 'default' },
  openGraph: {
    title: 'Sistema de Gestão', description: 'Orçamentos, produção e gestão', siteName: 'Sistema de Gestão',
    type: 'website', locale: 'pt_BR', images: [{ url: '/logo-dev.png', width: 400, height: 120, alt: 'Sistema de Gestão' }],
  },
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4efe6' },
    { media: '(prefers-color-scheme: dark)', color: '#121212' },
  ],
};

// Mesma fonte da proposta em PDF (arquivos locais: não depende de internet no build).
const montserrat = localFont({
  variable: '--fonte-montserrat',
  display: 'swap',
  src: [
    { path: './fontes/Montserrat-Regular.ttf', weight: '400' },
    { path: './fontes/Montserrat-Medium.ttf', weight: '500' },
    { path: './fontes/Montserrat-SemiBold.ttf', weight: '600' },
    { path: './fontes/Montserrat-Bold.ttf', weight: '700' },
  ],
});

/** Aplica o tema antes de desenhar a tela: claro (areia) por padrão; escuro só se escolhido no sol/lua. */
const SCRIPT_TEMA = `(function(){try{document.documentElement.classList.toggle('dark',localStorage.getItem('tema')==='escuro')}catch(e){}})()`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Ícone do app por empresa: depois do login o manifest e o ícone do iPhone/iPad levam o ícone da empresa de quem entrou.
  let icone: { lojaId: string | null; versao: number } = { lojaId: null, versao: 0 };
  try { icone = (await apiServidor<typeof icone>('/api/app-icone/info')).dados ?? icone; } catch { /* sem API: ícone padrão */ }
  const personalizado = !!icone.lojaId && icone.versao > 0;
  return (
    <html lang="pt-BR" className={montserrat.variable} suppressHydrationWarning>
      <head>
        <link rel="manifest" href={personalizado ? `/manifesto?e=${icone.lojaId}&v=${icone.versao}` : '/manifesto'} />
        {personalizado && <link rel="apple-touch-icon" href={`/api/app-icone/${icone.lojaId}/192?v=${icone.versao}`} />}
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_TEMA }} />
      </head>
      <body className="min-h-dvh font-sans antialiased">
        {children}
        <RegistrarSW />
      </body>
    </html>
  );
}
