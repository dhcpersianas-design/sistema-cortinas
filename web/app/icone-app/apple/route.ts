// Ícone do iPhone/iPad ("Adicionar à Tela de Início"): o personalizado, se houver; senão o padrão.
export const dynamic = 'force-dynamic';
const API_URL = process.env.API_URL ?? 'http://localhost:3333';

export async function GET(req: Request) {
  try {
    const r = await fetch(`${API_URL}/api/app-icone/192`, { cache: 'no-store' });
    if (r.ok) return new Response(await r.arrayBuffer(), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=300' } });
  } catch { /* usa o padrão */ }
  return Response.redirect(new URL('/icone.svg', req.url), 302);
}
