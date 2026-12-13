// PWA: permite instalar no celular e no computador e abrir sem internet na obra.
// Ícone por empresa (Empresas > Ícone do app): o layout manda ?e=<empresa>&v=<versão> depois do login; sem isso, ícone padrão (DEV).
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const e = q.get('e') ?? '';
  const v = Number(q.get('v') ?? 0);
  const icons = /^[0-9a-f-]{36}$/i.test(e) && v > 0
    ? [
        { src: `/api/app-icone/${e}/192?v=${v}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `/api/app-icone/${e}/512?v=${v}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ]
    : [{ src: '/icone.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }];
  return Response.json({
    name: 'Sistema de Gestão', short_name: 'Sistema', lang: 'pt-BR', start_url: '/', display: 'standalone',
    background_color: '#f4efe6', theme_color: '#3b342d', icons,
  }, { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' } });
}
