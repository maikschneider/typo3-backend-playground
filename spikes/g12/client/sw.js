// G12 spike: Service Worker at `<base>sw.js`, scope `<base>`. Answers every request below `<base><major>/typo3`
// from the store (navigations of the frame and the module iframe included); everything else goes to the network.
const base = new URL(self.registration.scope).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !G12Replay.scopeOf(url.pathname, base)) return;
  const { method } = event.request;
  // A module URL opened outside the backend goes to the frame before anything loads (BackendModuleValidator):
  // as the top window, or in an iframe of a foreign page (the homepage; inside the backend the referrer is ours)
  const foreign = !event.request.referrer || new URL(event.request.referrer).origin !== self.location.origin;
  if (
    event.request.mode === 'navigate' &&
    (event.request.destination === 'document' || foreign) &&
    G12Replay.isModuleDocument(url.pathname, base)
  ) {
    event.respondWith(Response.redirect(new URL(G12Replay.frameUrl(url.href, base), url).href, 302));
    return;
  }
  // Not in the store: a real file may still exist below the prefix (hybrid's label modules); only then answer the miss
  event.respondWith(
    G12Replay.answer(method, event.request.url, base).then(async (response) => {
      if (response) return response;
      if (method === 'GET') {
        const file = await fetch(event.request).catch(() => null);
        if (file?.ok) return file;
      }
      return G12Replay.missing(method, event.request.url);
    }),
  );
});
