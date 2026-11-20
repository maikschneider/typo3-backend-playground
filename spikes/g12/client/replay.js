// G12 spike: request key + store lookup, shared by stub.js, boot.js, sw.js (concatenated in front) and build.ts (vm).
(function (global) {
  const dropped = new Set(['token', 'deeplink']);

  /** Method, path without `<prefix>` and trailing slash, sorted query without tokens. Same in build and browser. */
  function keyOf(method, pathname, search, prefix) {
    let path = prefix && pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    // PHP semantics: a repeated parameter keeps its last value (`id=0&id=192` is `id=192`)
    const last = new Map();
    for (const [name, value] of new URLSearchParams(search)) if (!dropped.has(name)) last.set(name, value);
    const params = [...last];
    params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const query = new URLSearchParams(params).toString();
    return `${method} ${path}${query ? `?${query}` : ''}`;
  }

  /** `<base><major>/typo3…` → { major, prefix } or null. */
  function scopeOf(pathname, base) {
    const match = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(1[34])/(typo3(?:/|$).*)`).exec(pathname);
    return match ? { major: match[1], prefix: `${base}${match[1]}` } : null;
  }

  const indexes = new Map();
  function indexFor(base, major) {
    if (!indexes.has(major)) {
      indexes.set(
        major,
        fetch(`${base}${major}/_replay/index.json`).then((response) => {
          if (!response.ok) throw new Error(`replay index ${response.status}`);
          return response.json();
        }),
      );
    }
    return indexes.get(major);
  }

  /** A stored answer for (method, url), or null when the store has none (the caller answers "not in this demo"). */
  async function answer(method, href, base) {
    const url = new URL(href);
    const scope = scopeOf(url.pathname, base);
    if (!scope) return null;
    // Core's CSP violation reporter: nothing to report in a static demo
    if (method === 'POST' && /\/ajax\/security\/csp\/control$/.test(url.pathname)) return new Response(null, { status: 204 });
    const index = await indexFor(base, scope.major);
    const key = keyOf(method, url.pathname, url.search, scope.prefix);
    const entry = index[key];
    if (!entry) {
      console.warn(`[g12] miss ${key}`);
      return null;
    }
    const [file, status, type, location] = entry;
    if (location) return Response.redirect(new URL(location, url).href, [301, 302, 303, 307, 308].includes(status) ? status : 302);
    const body = file ? await fetch(`${base}${scope.major}/_replay/${file}`).then((response) => response.arrayBuffer()) : null;
    return new Response(body, { status, headers: { 'content-type': type } });
  }

  function missing(method, href) {
    const html = `<!doctype html><meta charset="utf-8"><title>Not in this demo</title><body style="font:14px system-ui;padding:2rem"><h1>Not in this demo</h1><p>${method} ${href.replace(/[<>&]/g, '')} wasn't recorded.</p>`;
    return new Response(html, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  /** A module document (not the frame, not login): it belongs into the backend frame. */
  function isModuleDocument(pathname, base) {
    const scope = scopeOf(pathname, base);
    if (!scope) return false;
    const path = pathname.replace(/\/$/, '').slice(scope.prefix.length);
    return path !== '/typo3' && path !== '/typo3/main' && path !== '/typo3/login';
  }

  /** Inside the backend frame when a same-origin ancestor holds core's module router. */
  function framed(win) {
    try {
      for (; win !== win.parent; win = win.parent) {
        if (win.parent.document.querySelector('typo3-backend-module-router')) return true;
      }
    } catch {
      // cross-origin ancestor (the embedding homepage): stop looking
    }
    return false;
  }

  /** `<prefix>/typo3/main?deeplink=…` for a module URL opened outside the frame (BackendModuleValidator). */
  function frameUrl(href, base) {
    const url = new URL(href);
    const scope = scopeOf(url.pathname, base);
    return `${scope.prefix}/typo3/main?deeplink=${encodeURIComponent(url.pathname.replace(/\/$/, '') + url.search)}`;
  }

  global.G12Replay = { keyOf, scopeOf, answer, missing, isModuleDocument, framed, frameUrl };
})(typeof self !== 'undefined' ? self : globalThis);
