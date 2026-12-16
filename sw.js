/* Service worker: guarda o site e todo o texto no aparelho para uso offline.
 * APP_VERSION: aumente quando mudar HTML/CSS/JS.
 * DATA_VERSION: atualizada automaticamente por scripts/csv_para_json.py. */
const APP_VERSION = '12';
const DATA_VERSION = '5539580fa1';
const CACHE = 'smb-' + APP_VERSION + '-' + DATA_VERSION;

const ARQUIVOS = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'manifest.webmanifest',
  'icons/favicon-32.png',
  'icons/logo-96.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'data/livros.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' })));
    // baixa o texto de todos os livros que já têm tradução
    const livros = await (await cache.match('data/livros.json')).json();
    // todos os livros listados (um livro com "traduzido": false fica de fora)
    const dados = livros.filter((l) => l.traduzido !== false).map((l) => 'data/' + l.id + '.json');
    await cache.addAll(dados.map((u) => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const nomes = await caches.keys();
    const antigos = nomes.filter((n) => n.startsWith('smb-') && n !== CACHE);
    await Promise.all(antigos.map((n) => caches.delete(n)));
    await self.clients.claim();
    if (antigos.length) {
      const clientes = await self.clients.matchAll();
      clientes.forEach((c) => c.postMessage({ tipo: 'atualizado' }));
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('index.html').then((r) => r || fetch(req))
    );
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const salvo = await cache.match(req, { ignoreSearch: true });
    if (salvo) return salvo;
    const resp = await fetch(req);
    if (resp.ok) cache.put(req, resp.clone());
    return resp;
  })());
});
