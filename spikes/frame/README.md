# Frame spike (throwaway, gate G8)

Evidence for PLAN.md section 4. Not product code.

`server.mjs` is the research spike server plus a `/mock/<name>` route. It reads core checkouts from `~/research/t915/{t13,t14}`.

```
cd spikes/frame && node server.mjs   # http://127.0.0.1:8775
# open /spike/frame.html?v=t13 and /spike/frame.html?v=t14
```

Result (13.4.39 + 14.3.11, Chromium, 1400×800): the hand-written scaffold with core JS (module menu, module router, iframe module, v13 navigation switcher / v14 content navigation) works live. Clicking menu entries switches the iframe, the page tree renders from `mock/*.json`, and a MultiStepWizard opened inside the iframe renders in the top frame with the progress tracker. Zero `error`, `unhandledrejection` or `console.error` entries in either frame.
