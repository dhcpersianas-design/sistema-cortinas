import type { MetadataRoute } from 'next';

// PWA: permite instalar no celular do vendedor e abrir sem internet na obra.
// O ícone pode ser trocado pelo Presidente (Empresas > Ícone do app); sem troca, vale o padrão (DEV).
export const dynamic = 'force-dynamic';
const API_URL = process.env.API_URL ?? 'http://localhost:3333';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  let versao = 0;
  try {
    const r = await fetch(`${API_URL}/api/app-icone/info`, { cache: 'no-store' });
    if (r.ok) versao = ((await r.json()) as { versao?: number }).versao ?? 0;
  } catch { /* sem API: ícone padrão */ }
  const icons: MetadataRoute.Manifest['icons'] = versao > 0
    ? [
        { src: `/api/app-icone/192?v=${versao}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `/api/app-icone/512?v=${versao}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ]
    : [{ src: '/icone.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }];
  return {
    name: 'Sistema de Gestão',
    short_name: 'Sistema',
    lang: 'pt-BR',
    start_url: '/',
    display: 'standalone',
    background_color: '#f4efe6',
    theme_color: '#3b342d',
    icons,
  };
}
