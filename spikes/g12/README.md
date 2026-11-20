# Static replay spike (throwaway, gate G12)

Evidence for PLAN.md section 13.6 (`export --replay`) and P13-0. Not product code.

Question: can the G11 replay store answer the backend walk from **files on a static host below a sub-path**, where
query strings don't select files, in Chromium, WebKit and Firefox, including the first visit and a cold deep link?

```
node spikes/g12/build.ts 14 dispatch    # G11 store (spikes/g11/rec-v14) → .cache/g12/dispatch/demo/14/
node spikes/g12/build.ts 14 sw          # same store, answered by a Service Worker
node spikes/g12/build.ts 14 hybrid      # the worker when allowed, the dispatcher otherwise
node spikes/g12/probe.ts dispatch       # one Chromium visit + screenshot (.cache/g12/probe-dispatch.png)
node spikes/g12/check.ts 14 [--browsers chromium,webkit,firefox] [--modes dispatch,sw] [--servers node,python]
                            [--embeds top,cross,same] [--block-sw]   # → .cache/g12/results-v14*.json + shots
python3 spikes/g12/compare.py 14        # Chromium module iframe vs the G11 recording of the real backend (Pillow)
```

The G11 instance's `public/` (`.cache/g11/v<major>/public`) must exist: the build copies its `_assets`,
`_assets_install`, `fileadmin` and `typo3temp` (symlinks resolved, static hosts don't follow them).

## Variants

- **dispatch**: a stub `index.html` for every recorded document path (and as `404.html`). It computes the key from
  `location` (method + path below the prefix + sorted query without `token`/`deeplink`, PHP semantics: a repeated
  parameter keeps its last value), loads the stored body and `document.write`s it. A `fetch` shim answers AJAX from the
  same index. A module URL opened outside the backend frame goes to the frame first (deep link), as core does.
- **sw**: a Service Worker at `<base>sw.js` (scope `<base>`, no `Service-Worker-Allowed` header needed) answers every
  request below `<base><major>/typo3`. Every entry stub registers, waits for `controller`, reloads (max. 3 tries, then
  a visible "this browser blocks the demo" page).
- **hybrid**: the worker; when registration fails or never settles (3 s), the dispatcher answers for the rest of the
  tab.
- `client/replay.js` holds the key and lookup code once; `key.ts` runs the same file in Node for the build, so build
  and browser can't disagree on keys.

## Matrix

3 browsers × modes × 2 servers (`static-server.ts`, `python3 -m http.server`) × 3 embeddings: `top` (own window),
`same` (iframe in a homepage on the demo's origin, `embed.html`), `cross` (iframe in a homepage on another origin).
Per run: first visit, page module, list module (`id=192`), file list, cold deep link to the page module `id=7`, and up
to 4 page tree clicks each with the page and the list module. A step counts as clean when the module iframe shows what
was asked for (path and `id`) with no page error, no failed request and no request the store can't answer. Requests
missing from the store are counted separately as recording gaps.

## Results (2026-11-20)

Steps without a host error (page error or failed request the store *can* answer), per browser × server; the only other
failures on 14 are 2 icon requests missing from the G11 recording (`actions-selection`, `apps-pagetree-page-default`),
for P13a's recorder:

| | top | same origin | cross origin |
|---|---|---|---|
| **14** dispatch | 9/9 all browsers | 9/9 all browsers | Chromium/Firefox 9/9, WebKit 6/9 (`SecurityError`) |
| **14** sw | 9/9 all browsers | 8–9/9 (WebKit, Firefox: one step) | 7–8/9 |
| **14** hybrid, worker allowed / blocked | 8–9/9 / 9/9 | 8–9/9 / 9/9 | — |
| **13** dispatch | 9/9 all browsers | 9/9 all browsers | **0/7**: core reads `top.TYPO3` |
| **13** sw | 8–9/9 | 8/9 WebKit and Firefox | 0/7 |
| **13** hybrid, worker blocked | 9/9 (WebKit once 5/9, see below) | 9/9 (WebKit once 7/9) | 0/7 |

- Both hosts behave the same: nothing depends on a server feature.
- **Cross origin is out**: 13 reads `top.TYPO3`, which a cross-origin parent can't offer. Maik's decision: the homepage
  embeds the demo on the same origin. `embed.html` forwards the homepage's `window.TYPO3` to the demo iframe; with it
  13 runs in an iframe.
- **Pixels**: Chromium module iframes vs the real backend recorded by G11: 14: 96/96 within 1 %; 13: 68/80, all 12
  outliers in cross-origin runs (excluded above).
- WebKit, 13, hybrid without a worker: one full-matrix run showed 4 page tree clicks staying on `id=192` (5/9); the
  same combinations alone, repeated twice (WebKit × dispatch and hybrid without a worker × both servers × top and same
  origin: 16 runs, 144 steps), were all clean. Timing under load in the long matrix, not a dispatch defect.

## Verdict

**Dispatcher.** It is the only variant with no host error in any browser, server or major on the two embeddings that
count (top, same origin); the worker loses one step per run in same-origin WebKit and Firefox. It needs no worker lifecycle (registration, `controller` wait,
reload, versioned caches), works in private windows and with workers disabled, and its first load is one document
write. The worker adds nothing the walk needs; hybrid adds both code paths. Known dispatcher work for P13d: form
submits (writes answer "not saved" anyway, 13.6) and the label module files the import map points to.
