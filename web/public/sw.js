// Service worker da fundação offline (ver docs/offline.md).
// - Arquivos estáticos do Next (_next/static): cache primeiro (têm hash no nome).
// - Páginas: rede primeiro; sem rede, a última versão guardada; senão /offline.
// - GET /api/catalogo/*: rede primeiro com cópia em cache, para calcular na obra.
// - GET /api/mensagens-rapidas: rede primeiro com cópia em cache, para responder o cliente sem internet.
// - Clientes, orçamentos, instalações (aceite na obra) e medições (vãos e fotos): o app guarda no IndexedDB (lib/clientes-offline.ts e
//   lib/orcamentos-offline.ts), não aqui.
// - Demais chamadas à API (login, gravações) nunca são cacheadas; gravações
//   offline vão para a fila local (IndexedDB) do app, não para o SW.
const VERSAO = 'v9';
const ESTATICO = `estatico-${VERSAO}`;
const PAGINAS = `paginas-${VERSAO}`;
const DADOS = `dados-${VERSAO}`;

self.addEventListener('install', (e) => {
  // /clientes, /catalogo, /orcamentos, /agenda e /mensagens-rapidas já ficam guardados na instalação, para abrir na obra sem ter visitado antes.
  e.waitUntil(caches.open(PAGINAS).then((c) => c.addAll(['/offline']).then(() => Promise.all(TELAS_OFFLINE.map((t) => c.add(t).catch(() => {}))))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  const atuais = [ESTATICO, PAGINAS, DADOS];
  e.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((k) => !atuais.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Telas que leem os dados no próprio aparelho (IndexedDB): qualquer ?c=... abre
// com a mesma página guardada, mesmo que aquele endereço nunca tenha sido aberto.
const TELAS_OFFLINE = ['/clientes', '/catalogo', '/orcamentos', '/agenda', '/mensagens-rapidas'];

async function redePrimeiro(req, nomeCache, reserva) {
  const cache = await caches.open(nomeCache);
  try {
    const r = await fetch(req);
    if (r.ok) cache.put(req, r.clone());
    return r;
  } catch {
    const ignoreSearch = TELAS_OFFLINE.includes(new URL(req.url).pathname);
    return (await cache.match(req, { ignoreSearch })) ?? (reserva ? cache.match(reserva) : Response.error());
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/_next/static/') || url.pathname === '/icone.svg' || url.pathname.startsWith('/logo-dhc')) {
    e.respondWith(caches.open(ESTATICO).then(async (c) => (await c.match(req)) ?? fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  // Importação de preços (só ADMIN, com custos): nunca guardar em cache.
  if (url.pathname.startsWith('/api/catalogo/importac')) return;
  if (url.pathname.startsWith('/api/catalogo/') || url.pathname === '/api/mensagens-rapidas') {
    e.respondWith(redePrimeiro(req, DADOS));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(redePrimeiro(req, PAGINAS, '/offline'));
  }
});

// Avisos da Agenda no celular (0.0.120): o servidor manda { title, body, url, tag }; ao tocar, abre (ou foca) a Agenda.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Agenda', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Agenda', {
    body: d.body || '', tag: d.tag || undefined, icon: '/icone.svg', badge: '/icone.svg', data: { url: d.url || '/agenda' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/agenda';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((lista) => {
    for (const c of lista) { if ('focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
