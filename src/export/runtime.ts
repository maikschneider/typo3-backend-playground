/**
 * `_playground/runtime.js` of an exported site (PLAN.md 11.4, 11.5): a classic script, first in every `<head>`, so
 * it runs before any module script. It answers AJAX requests in the browser, sends a module page opened as the
 * top window to the frame (like `BackendModuleValidator`), opens a frame deep link and starts the presenter.
 * Data comes from the script tag: `data-base`, `data-major`, and `data-module` on module pages. `data-replay`
 * (`frame` or `document`, `tbp export --replay`): every request below `<base><major>/` goes to the replay layer
 * (recording first, mocks for the prototype), and forms that would post somewhere say "Not saved in this demo".
 */
export const runtimeScript = `(() => {
  const { base, major, module, replay } = document.currentScript.dataset;
  const lib = (file) => base + '_playground/lib/' + file;

  // Outside the backend frame (the top window, or a homepage's iframe in embed.html): like the replay stub
  const framed = () => {
    try {
      for (let win = window; win !== win.parent; win = win.parent) {
        if (win.parent.document.querySelector('typo3-backend-module-router')) return true;
      }
    } catch {
      // a cross-origin ancestor: not the backend frame
    }
    return false;
  };
  if (module && !framed()) {
    const params = new URLSearchParams(location.search);
    params.delete('token');
    const target = new URLSearchParams({ redirect: module });
    if (params.size > 0) target.set('redirectParams', params.toString());
    location.replace(base + major + '/typo3/main/?' + target);
  }

  const site = () => ({ base, major: Number(major), networkFetch });
  const ajaxPrefix = base + major + '/typo3/ajax/';
  const replayPrefix = base + major + '/';
  const files = /^(?:_assets|_assets_install|_replay)\\//;
  const replayed = (url) =>
    replay !== undefined && url.pathname.startsWith(replayPrefix) && !files.test(url.pathname.slice(replayPrefix.length));
  const networkFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin) return networkFetch(input, init);
    if (replayed(url)) {
      return import(lib('client/replay-layer.js')).then((layer) => layer.answer(new Request(input, init), site()));
    }
    if (!url.pathname.startsWith(ajaxPrefix)) return networkFetch(input, init);
    return import(lib('client/mock-layer.js')).then((layer) => layer.answer(new Request(input, init), site()));
  };

  if (replay !== undefined) {
    // A static host can't take a post: a form that would send one (FormEngine's save, a search with POST) stays put
    // The submitter's formmethod wins over the form's method
    const posts = (form, submitter) =>
      ((submitter && submitter.getAttribute('formmethod')) || form.getAttribute('method') || 'get').toLowerCase() ===
      'post';
    const refuse = (form) => {
      // the same line as a refused fetch: check.ts counts it as a miss
      console.warn('[tbp replay] not saved: POST ' + new URL(form.action || location.href, location.href).pathname);
      return import(lib('client/replay-layer.js')).then((layer) =>
        layer.notify('Not saved in this demo', 'This is a recorded TYPO3 backend: changes are not saved.'),
      );
    };
    document.addEventListener(
      'submit',
      (event) => {
        if (!posts(event.target, event.submitter)) return;
        event.preventDefault();
        refuse(event.target);
      },
      true,
    );
    const submit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      if (posts(this)) return refuse(this);
      return submit.call(this);
    };
  }

  if (module || replay === 'document') return;
  // The frame: open the module of a deep link before core's router renders (its script is async)
  const query = new URLSearchParams(location.search);
  const redirect = query.get('redirect');
  if (redirect) {
    const observer = new MutationObserver(() => {
      const router = document.querySelector('typo3-backend-module-router');
      const menu = document.querySelector('[data-modules-information]');
      if (!router || !menu) return;
      observer.disconnect();
      const modules = JSON.parse(menu.getAttribute('data-modules-information'));
      const entry = modules[redirect] || Object.values(modules).find((item) => item.aliases.includes(redirect));
      if (!entry || !entry.link) return;
      const params = new URLSearchParams(query.get('redirectParams') || '');
      params.delete('token');
      router.setAttribute('module', entry.name);
      router.setAttribute('endpoint', entry.link + (params.size > 0 ? (entry.link.includes('?') ? '&' : '?') + params : ''));
    });
    observer.observe(document, { childList: true, subtree: true });
  }
  document.addEventListener('DOMContentLoaded', () => {
    import(lib('client/presenter.js')).then((presenter) =>
      presenter.start({ base, major: Number(major), search: query.toString() }),
    );
  });
})();
`;
