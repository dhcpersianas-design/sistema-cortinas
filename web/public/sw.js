// Service worker da fundação offline (ver docs/offline.md).
// - Arquivos estáticos do Next (_next/static): cache primeiro (têm hash no nome).
// - Páginas: rede primeiro; sem rede, a última versão guardada; senão /offline.
// - GET /api/catalogo/*: rede primeiro com cópia em cache, para calcular na obra.
// - GET /api/mensagens-rapidas: rede primeiro com cópia em cache, para responder o cliente sem internet.
// - Clientes, orçamentos, instalações (aceite na obra) e medições (vãos e fotos): o app guarda no IndexedDB (lib/clientes-offline.ts e
//   lib/orcamentos-offline.ts), não aqui.
// - Demais chamadas à API (login, gravações) nunca são cacheadas; gravações
//   offline vão para a fila local (IndexedDB) do app, não para o SW.
const VERSAO = 'v13';
const ESTATICO = `estatico-${VERSAO}`;
const PAGINAS = `paginas-${VERSAO}`;
const DADOS = `dados-${VERSAO}`;
// Escopo (23/12/2026, cargo Presencial): a conta Presencial usa cópias de páginas e de catálogo SÓ DELA (nome do cache + escopo), para nunca ler
// o que outra conta (ex.: o Presidente, com custos) deixou no tablet. O app avisa o escopo a cada tela. A limpeza de cópias ao sair é a de sempre (lib/empresa-offline.ts).
const ESCOPO = 'escopo-v1';
let escopoMem;
async function escopoAtual() {
  if (escopoMem !== undefined) return escopoMem;
  try { const r = await (await caches.open(ESCOPO)).match('/__escopo'); escopoMem = r ? await r.text() : ''; } catch { escopoMem = ''; }
  return escopoMem;
}
const nomeEscopo = async (base) => { const e = await escopoAtual(); return e ? `${base}-${e}` : base; };
self.addEventListener('message', (ev) => {
  const d = ev.data;
  // Pedido do app logado e com rede: guarda as telas principais DESTA conta para abrir sem internet (0.0.182).
  if (d && d.tipo === 'preparar') {
    ev.waitUntil((async () => {
      const cache = await caches.open(await nomeEscopo(PAGINAS));
      const estatico = await caches.open(ESTATICO);
      for (const t of TELAS_OFFLINE) {
        try {
          const r = await fetch(t, { credentials: 'same-origin' });
          if (!r.ok || r.redirected) continue;
          // Arquivos (JS/CSS) que a tela usa: guarda também, senão a tela abre sem rede mas não funciona.
          const html = await r.clone().text();
          const arqs = [...new Set(html.match(/\/_next\/static\/[^"'\\\s)]+\.(?:js|css)/g) ?? [])];
          for (const a of arqs) { if (!(await estatico.match(a))) { try { const x = await fetch(a); if (x.ok) await estatico.put(a, x); } catch { /* segue */ } } }
          await cache.put(t, r);
        } catch { /* sem rede */ }
      }
    })());
    return;
  }
  if (!d || d.tipo !== 'escopo') return;
  escopoMem = typeof d.escopo === 'string' ? d.escopo : '';
  ev.waitUntil(caches.open(ESCOPO).then((c) => c.put('/__escopo', new Response(escopoMem))).catch(() => {}));
});

self.addEventListener('install', (e) => {
  // / (início), /clientes, /catalogo, /orcamentos, /agenda, /mensagens-rapidas e /pedidos já ficam guardados na instalação, para abrir na obra sem ter visitado antes.
  // '/' (início, também o endereço de abertura do app instalado) só entra se a resposta NÃO for redirecionamento: sem login ela vira /login
  // e guardar isso no lugar do início faria o app abrir no login sem rede (0.0.184).
  const guardar = (c, t) => fetch(t, { credentials: 'same-origin' }).then((r) => (r.ok && !r.redirected ? c.put(t, r) : null)).catch(() => {});
  e.waitUntil(caches.open(PAGINAS).then((c) => c.addAll(['/offline']).then(() => Promise.all(TELAS_OFFLINE.map((t) => guardar(c, t))))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  const atuais = [ESTATICO, PAGINAS, DADOS, ESCOPO];
  const doEscopo = (k) => k.startsWith(`${PAGINAS}-`) || k.startsWith(`${DADOS}-`);
  e.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((k) => !atuais.includes(k) && !doEscopo(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Telas que leem os dados no próprio aparelho (IndexedDB): qualquer ?c=... abre
// com a mesma página guardada, mesmo que aquele endereço nunca tenha sido aberto.
const TELAS_OFFLINE = ['/', '/clientes', '/catalogo', '/orcamentos', '/agenda', '/mensagens-rapidas', '/pedidos'];

async function redePrimeiro(req, nomeCache, reserva) {
  const cache = await caches.open(nomeCache);
  try {
    const r = await fetch(req);
    if (r.ok) cache.put(req, r.clone());
    return r;
  } catch {
    const ignoreSearch = TELAS_OFFLINE.includes(new URL(req.url).pathname);
    return (await cache.match(req, { ignoreSearch })) ?? (reserva ? (await caches.open(PAGINAS)).match(reserva) : Response.error());
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/_next/static/') || url.pathname === '/icone.svg' || url.pathname.startsWith('/fontes/') || url.pathname.startsWith('/logo-dhc')) {
    e.respondWith(caches.open(ESTATICO).then(async (c) => (await c.match(req)) ?? fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  // Importação de preços (só ADMIN, com custos): nunca guardar em cache.
  if (url.pathname.startsWith('/api/catalogo/importac')) return;
  if (url.pathname.startsWith('/api/catalogo/') || url.pathname === '/api/mensagens-rapidas') {
    e.respondWith(nomeEscopo(DADOS).then((n) => redePrimeiro(req, n)));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(nomeEscopo(PAGINAS).then((n) => redePrimeiro(req, n, '/offline')));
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
