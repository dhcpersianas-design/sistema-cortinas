import type { MetadataRoute } from 'next';

// PWA: permite instalar no celular do vendedor e abrir sem internet na obra.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'DHC Persianas & Cortinas',
    short_name: 'DHC',
    lang: 'pt-BR',
    start_url: '/',
    display: 'standalone',
    background_color: '#f4efe6',
    theme_color: '#3b342d',
    icons: [{ src: '/icone.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
