# Core module replay spike (throwaway, gate G11)

Evidence for PLAN.md section 9 (G11) and section 13. Not product code.

Question: can every TYPO3 core backend module run from recorded responses alone (no PHP, no database), with the
real core JavaScript, so a static demo can show the whole backend?

```
node spikes/g11/boot.ts 14           # instance with 32 sysexts incl. styleguide (Docker), left running; state-v14.json (0600)
node spikes/g11/record.ts 14         # walk the real backend, store every completed response → rec-v14/
docker stop probe-g11-14             # the replay runs with no server at all
node spikes/g11/replay.ts 14         # same walk from the store only; unknown requests fail → out-v14/verdict.json
python3 spikes/g11/diff.py 14        # module-iframe pixel difference per step, real vs replay (Pillow)
node spikes/g11/boot.ts 14 serve     # restart the stopped instance; `… stop` removes it
```

Run long walks under `caffeinate -i`: a sleeping Mac pauses Docker and Chromium.

## Method

- **Walk plan** (`visit.ts`): every navigable module of the recorded module menu (entries with a `link`; groups have
  none), opened through `TYPO3.ModuleMenu.App.showModule()`; page modules × 7 pages (styleguide frontend demo root, its
  first five subpages, `elements basic`), resolved per major through identifiers and aliases (`records` @14 with alias
  `web_list`, `web_list` @13); up to 3 read-only same-origin in-module links per module (1 per matrix entry), each
  probe started from the module; 4 page tree clicks each with the page module and the list module.
- **Every step asserts it opened** what it asked for (module iframe path and `id`; a tree click must load the `id` of
  the clicked node, and a click that throws fails the step). A step that starts on an error page reloads the backend
  first: Chromium loads from an error frame without the replay routes. Unsaved-changes dialogs are
  discarded; v14 sudo mode is passed with the admin password while recording. A step that doesn't open gets one frame
  reload and retry (`retries.json`), because core's module router stopped reacting mid-walk once on 13.
- **Store, not HAR** (`store.ts`): every completed response of the context, with its request body
  (`postDataBuffer()`; Playwright's HAR left multipart bodies empty). Key = method + URL + hash of the body without the
  random multipart boundary. Last completed response wins (the state after sudo mode); cancelled requests and
  ReferrerEnforcer `referrer-refresh` pages are never stored (a reload without referrer once replaced the frame
  document with one and broke the whole replay). `sys_log` is emptied before recording (the toolbar counts it).
- **Replay** routes every request to the instance's host from the store; a request without an entry fails like a
  missing file and is logged as a miss.
- **Verdict**: only steps that opened in the real backend count. A step is clean when it opens, adds no console error
  and no failed or aborted request over the real backend, and shows no more spinners. Nothing is filtered afterwards.
  `diff.py` compares the module iframe only (pixels whose grayscale difference is > 24, viewport 1400×900, animations
  disabled).

## Result (TYPO3 13.4.40 and 14.3.12, 2026-11-19)

| | 13 | 14 |
|---|---|---|
| Navigable modules (32 sysexts incl. styleguide, + fixture; 13 + `viewpage`) | 51 | 56 |
| Steps walked | 178 | 253 |
| Steps that don't open in the real backend either (excluded) | 5 | 10 |
| **Screens clean** (modules + page matrix) | **77/77** | **80/80** |
| **In-module links clean** | **88/88** | **155/155** |
| **Page tree clicks clean** | **8/8** | **8/8** |
| Valid steps within 1 % pixel difference | all | all |
| Store misses during replay | 0 | 8 |
| Stored responses (incl. assets) | 1 031; 30 MB raw, 4.3 MB gz | 788; 44 MB raw, 5.3 MB gz |

What fails or is excluded:

- **Excluded steps**: the Install Tool modules (Maintenance, Settings, Upgrade, Environment) leave the backend URL
  space; `form_editor` redirects to another route; Reports and a few user-settings and report links don't end where
  they were sent. They are listed in `verdict.json` → `notOpenedReal`, not counted. All of them are above 1 %
  in the pixel diff, so the diff and the open-assertion agree.
- **Store misses (14)**: the excluded Reports status screen and one icon request (`ajax/icons`, `actions-selection`)
  that no counted step depends on.
- **Clipboard** (`clipboard/process?action=getClipboardData`): matches exactly once the multipart boundary is out of
  the key; no body-insensitive fallback was needed.
- **Lazy imports** aren't in a walk recording; the product serves complete synced `Resources/Public` trees instead of
  recorded assets.

## Earlier numbers were wrong

The first run (HAR replay) reported 85/86 and 89/90 clean screens. Two independent reviews (Claude, Codex) showed why
that overstated the result: menu groups were counted as screens, the v13 list × page matrix used the v14 identifier
and never opened, an `ERR_ABORTED` filter hid clipboard POSTs that never got an answer, and the HAR deduplication kept
an aborted response. This version fixes all four and asserts every step instead.

A Codex review of the second run found that a tree click passed whenever the frame showed any `id`, so a click that
did nothing still counted. The check now compares the clicked node's `id`. Re-running turned up two harness gaps that
the old numbers hid: link probes matched docs.typo3.org (`/c/typo3/…`), and a probe that ended on an error page made
the next steps load without the replay routes. With both fixed, every valid step is clean on both majors.

## What this does not prove

The spike replays the original URLs (host, tokens, `/_assets/<hash>/`). The product has to normalize them into the
playground's URL space (`/_t3/<major>/public/<ext>/`, synthetic tokens) and answer them from files on a static host that
ignores query strings. That is gate G12 (PLAN.md section 13).
