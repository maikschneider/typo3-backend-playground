# Core module replay spike (throwaway, gate G11)

Evidence for PLAN.md section 9 (G11) and section 13. Not product code.

Question: can every TYPO3 core backend module run from recorded responses alone (no PHP, no database), with the
real core JavaScript, so a static demo can show the whole backend?

```
node spikes/g11/boot.ts 14           # instance with 32 sysexts + styleguide (Docker), left running; state-v14.json (0600)
node spikes/g11/record.ts 14         # every module + page matrix + 3 link probes each, real backend → rec-v14/ (HAR + baseline)
node spikes/g11/boot.ts 14 stop      # (or docker stop probe-g11-14): the replay runs with no server at all
node spikes/g11/dedupe.ts 14         # last response per request (the state after sudo mode) → rec-v14/har/
node spikes/g11/replay.ts 14         # same walk against the HAR only; unknown requests abort → out-v14/
node spikes/g11/analyze.ts 14 spikes/g11/rec-v14/har/har.har   # errors/failures the real backend didn't have
python3 spikes/g11/diff.py 14        # pixel difference per screen, real vs replay (Pillow)
```

`record.ts` opens each module of the recorded module menu through `TYPO3.ModuleMenu.App.showModule()`, passes sudo mode
with the admin password when v14 asks, then follows the first three in-module links that don't write (level B
probes). Page modules (`web_layout`, `records`/`web_list`, `web_info_overview`, `web_ts`) are also opened for seven
pages: the styleguide frontend demo root, its first five subpages and `elements basic`. `replay.ts` repeats the walk in
a fresh browser whose only network is `routeFromHAR(notFound: 'abort')`.

## Result (TYPO3 13.4.40 and 14.3.12, 2026-11-18)

| | 13 | 14 |
|---|---|---|
| Modules in the menu (32 sysexts + styleguide + fixture) | 58 | 62 |
| Screens walked (modules + page matrix) | 86 | 90 |
| Clean on replay (no error or failed request the real backend didn't have) | **85/86** | **89/90** |
| Level B link probes clean | **134/137** | **234/238** |
| Screens within 1 % pixel difference of the real backend | **86/86** | **84/90** (rest 1.0–1.3 %) |
| HAR entries → unique requests | 22 907 → 1 105 | 44 341 → 936 |

What fails or differs, all of it known shape:

- **Clipboard** (`clipboard/process?action=getClipboardData`, list and file list, both versions): a POST whose body
  carries the current state, so an exact-body match misses. It is the only cause of the unclean modules and probes on
  14 and of the 1 % screens (the clipboard panel keeps its spinner). Needs body-insensitive matching for read POSTs.
- **Live counters**: the system information badge counts log entries (2 while recording, 4 on replay of a later
  state). Normalize at record time or freeze the instance's log before recording.
- **Sudo mode** (v14 Scheduler, Users, Extension Manager, Settings, Install Tool modules, page module edit links):
  the first answer to a module is the "verify with your password" dialog. A plain HAR replay served it again (first
  entry wins) until `dedupe.ts` kept the last response per request. The recorder must pass sudo mode first; the store
  keeps the state after it.
- **Lazy imports** (13 `styleguide_styles` icons probe: `@codemirror/lang-php.js`): modules imported on demand after
  the walk moved on aren't in the recording. The product serves complete synced `Resources/Public` trees instead of
  recorded assets, which covers them.
- `ERR_ABORTED` on assets that *are* recorded: loads cancelled because the frame navigated on while the (slower) HAR
  replay still served them; `analyze.ts` drops those. Harness artifact, not a replay gap.
- Error counting alone missed the sudo dialog (no console error, the dialog is a valid page). The pixel diff caught
  it, so the product's replay test needs both.

## Size

Unique module documents on 14: 207, **47.6 MB raw, 4.8 MB gzipped** (inline SVG sprites and repeated markup).
Largest: `system/config?tree=tca` 7.4 MB (290 KB gz), `confVars` 0.9 MB, `typoscript/active` 0.9 MB. AJAX answers
are small (117 requests, 0.1 MB). Assets of the 32 sysexts: about 5.5 MB more than the synced `core`, `backend`
and `filelist`. A homepage demo loads only what a visitor opens, so transfer stays at a few hundred KB per screen.

## What this does not prove

The spike replays the *original* URLs (host, tokens, `/_assets/<hash>/`). The product has to normalize them into the
playground's URL space (`/_t3/<major>/public/<ext>/`, no tokens) and answer them from files on a static host that
ignores query strings. That part is gate G12 (PLAN.md section 13).
