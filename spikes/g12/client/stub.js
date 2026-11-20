// G12 spike: the file a static host serves at every recorded document path (and as 404.html).
// dispatch: look up the stored document for location (path + query) and write it into this document.
// sw: register the worker, wait until it controls the page, reload (the worker answers from then on).
(() => {
  const { base, mode } = document.currentScript.dataset;
  const fail = (title, text) => {
    document.open();
    document.write(
      `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:14px system-ui;padding:2rem"><h1>${title}</h1><p>${text}</p>`,
    );
    document.close();
  };

  const dispatch = () => {
    if (G12Replay.isModuleDocument(location.pathname, base) && !G12Replay.framed(window)) {
      return location.replace(G12Replay.frameUrl(location.href, base));
    }
    G12Replay.answer('GET', location.href, base).then(async (response) => {
      if (!response) return fail('Not in this demo', `${location.pathname}${location.search} wasn't recorded.`);
      const target = response.headers.get('location');
      if (target) return location.replace(target);
      const html = await response.text();
      document.open();
      document.write(html);
      document.close();
    });
  };
  // hybrid: without a worker (blocked, private mode, failed registration) the dispatcher answers instead, and keeps
  // answering for this tab (no 3 s wait on every navigation)
  const noWorker = (reason) => {
    if (mode !== 'hybrid') return fail('This browser blocks the demo', reason);
    sessionStorage.setItem('g12-no-sw', '1');
    dispatch();
  };
  if (mode === 'hybrid' && sessionStorage.getItem('g12-no-sw')) return dispatch();

  if (mode === 'sw' || mode === 'hybrid') {
    if (!('serviceWorker' in navigator)) return noWorker('Service Workers are not available.');
    const tries = Number(sessionStorage.getItem('g12-sw-tries') ?? '0');
    if (tries > 2) return noWorker('The Service Worker never took control of the page.');
    sessionStorage.setItem('g12-sw-tries', String(tries + 1));
    // A registration that never settles (blocked workers in some browsers) must not leave a blank page
    let settled = false;
    if (mode === 'hybrid') {
      setTimeout(() => {
        if (!settled) noWorker('The Service Worker never answered.');
      }, 3000);
    }
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        settled = true;
        if (navigator.serviceWorker.controller) return location.reload();
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      })
      .catch((error) => {
        settled = true;
        noWorker(`Service Worker registration failed: ${error.message}`);
      });
    return;
  }
  dispatch();
})();
