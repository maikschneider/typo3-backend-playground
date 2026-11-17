/**
 * `_playground/runtime.js` of an exported site (PLAN.md 11.4, 11.5): a classic script, first in every `<head>`, so
 * it runs before any module script. It answers AJAX requests in the browser, sends a module page opened as the
 * top window to the frame (like `BackendModuleValidator`), opens a frame deep link and starts the presenter.
 * Data comes from the script tag: `data-base`, `data-major`, and `data-module` on module pages.
 */
export const runtimeScript = `(() => {
  const { base, major, module } = document.currentScript.dataset;
  const lib = (file) => base + '_playground/lib/' + file;

  if (module && window.top === window) {
    const params = new URLSearchParams(location.search);
    params.delete('token');
    const target = new URLSearchParams({ redirect: module });
    if (params.size > 0) target.set('redirectParams', params.toString());
    location.replace(base + major + '/typo3/main/?' + target);
  }

  const ajaxPrefix = base + major + '/typo3/ajax/';
  const networkFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(ajaxPrefix)) return networkFetch(input, init);
    return import(lib('client/mock-layer.js')).then((layer) =>
      layer.answer(new Request(input, init), { base, major: Number(major), networkFetch }),
    );
  };

  if (module) return;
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
      router.setAttribute('endpoint', entry.link + (params.size > 0 ? '&' + params : ''));
    });
    observer.observe(document, { childList: true, subtree: true });
  }
  document.addEventListener('DOMContentLoaded', () => {
    import(lib('client/presenter.js')).then((presenter) => presenter.start({ base, major: Number(major) }));
  });
})();
`;
