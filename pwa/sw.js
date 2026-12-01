/* Service worker do app (gerado no build por vite.config.ts — não editar o dist/sw.js).
 * - Páginas: rede primeiro (sempre a versão mais nova), cache se estiver offline.
 * - Arquivos do build (/assets/*, com hash no nome): cache primeiro — nunca mudam.
 * - Fontes e ícones de CDN: cache, atualizado em segundo plano.
 * - Firestore e demais APIs: nunca passam pelo cache (dados sempre ao vivo).
 * Cada deploy gera uma versão nova; o cache da versão anterior é apagado ao ativar.
 */
const VERSION = '__VERSION__';
const CACHE = `snpp-${VERSION}`;
const PRECACHE = __PRECACHE__;
// ignoreVary: muitos servidores respondem com "Vary: Origin/Accept-Encoding", e os carregamentos
// dinâmicos de tela mandam cabeçalhos diferentes do pré-cache — sem isso o cache nunca era encontrado.
const MATCH_OPTS = { ignoreVary: true };
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('snpp-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const putInCache = async (request, response) => {
  if (response && (response.ok || response.type === 'opaque')) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
};

const networkFirstPage = async request => {
  try {
    const response = await fetch(request);
    await putInCache('/index.html', response.clone());
    return response;
  } catch {
    return (await caches.match('/index.html', MATCH_OPTS)) || Response.error();
  }
};

const cacheFirst = async request => (await caches.match(request, MATCH_OPTS)) || putInCache(request, await fetch(request));

const staleWhileRevalidate = async request => {
  const cached = await caches.match(request, MATCH_OPTS);
  const network = fetch(request)
    .then(response => putInCache(request, response))
    .catch(() => undefined);
  return cached || (await network) || Response.error();
};

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') return event.respondWith(networkFirstPage(request));
    if (url.pathname.startsWith('/assets/')) return event.respondWith(cacheFirst(request));
    if (url.pathname === '/sw.js') return;
    return event.respondWith(staleWhileRevalidate(request));
  }

  if (CDN_HOSTS.includes(url.hostname)) return event.respondWith(staleWhileRevalidate(request));
  // Qualquer outra origem (Firestore etc.) segue direto para a rede.
});
