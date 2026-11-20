// G12 spike: first script in every recorded HTML document.
// - dispatch: answer backend fetches from the store (a static host can't select files by query string).
// - a module document opened outside the backend frame goes to the frame with a deep link (BackendModuleValidator).
// - the frame opens the deep-linked module before core's router renders.
(() => {
  const { base, major, mode } = document.currentScript.dataset;
  const prefix = `${base}${major}/typo3`;

  // hybrid: a page the worker doesn't control (the dispatcher wrote it) needs the fetch shim too
  const dispatcher = mode === 'dispatch' || (mode === 'hybrid' && !navigator.serviceWorker?.controller);
  if (dispatcher && !window.__g12Fetch) {
    const network = window.fetch.bind(window);
    window.__g12Fetch = true;
    window.fetch = (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== location.origin || !G12Replay.scopeOf(url.pathname, base)) return network(input, init);
      return G12Replay.answer(request.method, request.url, base).then(
        (response) => response ?? G12Replay.missing(request.method, request.url),
      );
    };
  }

  if (mode !== 'dispatch' && navigator.serviceWorker?.controller) sessionStorage.removeItem('g12-sw-tries');

  if (G12Replay.isModuleDocument(location.pathname, base)) {
    // Fallback only: the worker (top level) and the stub redirect before the document loads
    if (!G12Replay.framed(window)) location.replace(G12Replay.frameUrl(location.href, base));
    return;
  }
  const isFrame = location.pathname.replace(/\/$/, '') === `${prefix}/main`;

  const deeplink = isFrame ? new URLSearchParams(location.search).get('deeplink') : null;
  if (!deeplink) return;
  const target = new URL(deeplink, location.href);
  const observer = new MutationObserver(() => {
    const router = document.querySelector('typo3-backend-module-router');
    const menu = document.querySelector('[data-modules-information]');
    if (!router || !menu) return;
    observer.disconnect();
    const modules = JSON.parse(menu.getAttribute('data-modules-information'));
    const entry = Object.values(modules).find(
      (item) => item.link && new URL(item.link, location.href).pathname.replace(/\/$/, '') === target.pathname,
    );
    if (!entry) return console.warn(`[g12] deep link without module: ${deeplink}`);
    router.setAttribute('module', entry.name);
    router.setAttribute('endpoint', target.pathname + target.search);
  });
  observer.observe(document, { childList: true, subtree: true });
})();
