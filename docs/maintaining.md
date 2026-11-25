# Maintaining typo3-backend-playground

Everything a maintainer of this repository needs: the toolchain, the TYPO3 sync, the snapshot job and catalog, the port test and publishing. Prototype users only need the [README](../README.md); the source of truth for the design is [PLAN.md](../PLAN.md).

## Development

Requires Node ≥ 22.18. No PHP, Composer or bun needed.

```sh
npm run check      # check:static (typecheck + lint) + unit tests
npm run test:e2e   # recipe click-through and smoke on TYPO3 13 and 14 (needs synced assets + Chromium)
npm run build      # src/ → dist/
```

CI (`.github/workflows/ci.yml`) runs the same npm scripts: `check:static`, `test` (after `sync 13 14`), `smoke` (builds, then runs the built CLI) and `test:recipes:13` / `test:recipes:14` (after `chromium` and `sync <major>`). `nightly-main.yml` builds TYPO3 `main` into the 14 slot (`npm run sync -- 14 --ref main`) and runs smoke and the 14 recipe e2e against it as an early warning; it commits and publishes nothing. It runs only on manual dispatch for now: TYPO3 `main` removed `MultiStepWizard`. The smoke detects that (`manifest.features.multiStepWizard`) and passes, but the wizard recipe e2e stays red until TYPO3 15 support is decided.

`npm run sync <major>…` clones the tag pinned in `typo3-versions.json` sparsely into `.cache/` and builds `dist/typo3/v<major>`, including `THIRD-PARTY-NOTICES.md`; `--ref <tag|branch>` builds another tag or branch into that major's slot without touching the pin, and `--source <checkout>` uses an existing TYPO3 checkout at that ref instead (both: one major per call). The sync fails if a bundled library has a license outside the allow-list in `src/sync/config.ts` (gate G7), and refuses a tag older than `minimumTags` there (13.4.20, 14.0.0) or of another major.

To check an older or newer tag the way the sync bot would build it (gate G2, results in PLAN.md section 9): set the major's pin in `typo3-versions.json` to the tag (uncommitted), then `npm run sync <major>`, `npm run snapshot -- <major> --docker` and `node src/cli/index.ts smoke --typo3 <major>`. The snapshot matters: the frame is recorded per tag, and the recording of one minor doesn't fit another minor's JavaScript (the smoke prints `catalog recorded from …` when they differ). Restore with `git checkout -- typo3-versions.json catalog` and `npm run sync <major>`.

`npm run sync:bot` is what `sync.yml` runs daily: it pins the newest patch tag of every major (or `--tag vX.Y.Z`), syncs, runs smoke, with `--snapshot` records the changed majors into `catalog/` (add `--docker` locally) and, with `--commit`, commits pin and catalog; on a failure it restores both. `npm run sync:bot -- --tag v14.3.10 --dry-run` tests a tag, older ones included, shows the pin diff and restores the pin (`npm run sync 14` rebuilds the pinned assets afterwards). Manual workflow runs are dry runs unless `dry-run` is unchecked on `main`. `sync:bot` never publishes; the gated publish path of `sync.yml` is under "Publishing". Pushing the bot commit to `main` needs `contents: write` for `GITHUB_TOKEN`; if branch protection blocks it, the push step fails.

## Snapshot and catalog

`catalog/` is written by the snapshot job only (PLAN.md 5): `npm run snapshot -- <13|14>` installs the pinned TYPO3 version with styleguide and the contract fixture `snapshot/fixture` (Composer, SQLite, `php -S`), logs in with Playwright, records and normalizes into `catalog/v<major>`. Without PHP on the host add `--docker`: PHP and Composer then run in a throwaway `ddev/ddev-webserver` container (`probe-snapshot-<major>`, removed afterwards). `--verify` compares with the committed catalog instead of writing it. A run takes about 50 s per version with a warm Composer cache; two runs give a byte-identical catalog.

`snapshot/fixture` is a playground project and an installable extension at the same time: its controller adds one docheader button of every supported type, flash messages of every severity and icon samples, and `playground/pages/web_tbpfixture.json` describes the same page. The contract tests (`tests/contract`, part of `npm test`) render the page JSON and compare it with the recording, per TYPO3 version.

`snapshot.yml` runs the job weekly and on PRs that change `snapshot/`, `recipes/` or `src/`, fails on any difference to the committed catalog and uploads the recording as an artifact; a manual run on `main` with `commit` checked commits it as the bot. `sync.yml` records changed majors into the pin commit (`sync:bot --snapshot`), and a release refuses a catalog that wasn't recorded from the pinned versions.

`npm run g10 -- <typo3-checkout>…` evaluates every core `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` of a TYPO3 monorepo checkout with the PHP config evaluator.

## Port test

`npm run port-test -- <13|14>` (add `--docker` without host PHP, `--recipes wizard,module` for a subset) is the automated port of gate G5: it creates every recipe with `tbp new` (extension keys `port_<recipe>`), installs all `packages/<ext>` unchanged into a fresh TYPO3 of the pinned version (the snapshot instance without styleguide, `.cache/port-test/v<major>`, container `probe-port-test-<major>`) and checks per recipe:

1. the installed extension equals `packages/<ext>` byte for byte;
2. the module page body equals the playground render of the same page JSON, normalized like the catalog (G9);
3. the recipe's flow from `tests/e2e/recipes/flows.ts`, the same steps the recipe e2e runs in the playground, passes in the real backend frame with no console error and no failed request.

Screenshots, both normalized bodies on a difference and a browser trace of a failed flow land in `.cache/port-test/v<major>-results/`. A run takes about 45 s per version with a warm Composer cache. `snapshot.yml` runs it for 13 and 14 next to the recording and uploads the results as an artifact. A new recipe needs a flow in `flows.ts`; the port test refuses recipes without one.

`docs/port-trial.md` is the manual counterpart: a fresh agent with nothing but the companion skill ports the recipes.

## Core module replay (phase 13)

Recordings of every core module for a static demo backend (PLAN.md 13). `serve --replay` and `export --replay` answer from them.

```sh
node snapshot/replay/boot.ts 14 --docker   # demo instance (32 sysexts, styleguide trees, the Riverside Cycles site), left running on :18314
node snapshot/replay/run.ts 14 --docker    # walk it, write .cache/replay/rec-v14/ (store, walk.json, shots, report.json)
npm run sync:replay -- 14                  # public assets of every recorded sysext → .cache/replay-public/v14/ (G7 notices, SOURCE.md)
node snapshot/replay/check.ts 14           # replay every step from the store and those assets alone (4 contexts, --shards), compare with the recording
npm run replay:bundle -- 14 --archive .cache/replay-archives  # store + assets → .cache/replay-bundle/v14/, plus replay-v14.tar.gz
node snapshot/replay/check.ts 14 --serve .cache/replay-bundle   # the same steps through tbp serve --replay, below /14/
node snapshot/replay/check.ts 14 --export .cache/replay-bundle  # and through tbp export --replay on a static host, below /demo/14/
node snapshot/replay/links.ts 14           # link closure: backend URLs in stored pages without a recorded answer, per module and route
node snapshot/replay/budget.ts 14          # budget R2: gzip transfer of a cold frame, the largest screen and the whole export
node snapshot/replay/boot.ts 14 stop --docker
```

The curated demo site lives in `snapshot/replay/demo/site.json` (pages with content, TypoScript, redirects, editors) and `demo/images/`; `boot.ts` imports it with `snapshot/replay/demo.php` (DataHandler). Edit the JSON, then boot and record again; `tests/unit/replay-demo.test.ts` checks titles, content types and images before a long run. Page titles are lookup keys (`pageTitles` in `profile.ts`): keep them unique. Record with the Mac awake: `caffeinate -is` (on AC power); a closed lid on battery still sleeps.

To look at it: `tbp serve --replay ~/Sites/typo3-backend-playground/.cache/replay-bundle` in a project, then `/14/typo3/`; static: `tbp export --replay <bundle> --base /demo/ --out site --serve`. `--replay` also takes a `replay-v<major>.tar.gz` or a folder of them (the artifacts of `replay.yml`, downloaded side by side), and refuses a recording of another TYPO3 tag than the installed core. Archives come from elsewhere: links, entries outside `v<major>/store|public` and body names with a path are refused, never relaxed — they would let serve and export read any file of the machine.

In CI, `.github/workflows/replay.yml` runs all of the above per major (`--docker`, ~45 min): weekly, by hand, from `sync.yml` after a pin change, and on PRs touching the replay code. Artifacts: `replay-v<major>` (the archive, 30 days) and `replay-results-v<major>` (reports, shots of the recording and of each replay mode — `check.ts` writes `replay-shots-<store|serve|export>/` and `check-<mode>.json` per mode). The archive artifact is uploaded only when serve and export replayed clean; the export check reads it from the archive folder, as a user would.

- `boot.ts` writes URL, admin password and the walk's page uids to `.cache/replay/state-v<major>.json` (0600) and saves the admin's settings before the first login.
- `run.ts` opens every navigable module, the page modules × the demo pages, in-module links breadth-first to depth 2 over an allow-list of read routes (`snapshot/replay/walk.ts`; view toggles such as `searchBox` or `clipBoard` count as actions), and 4 page tree clicks with the page and list module. Before every step it restores the admin's settings (module state such as sorting or the search box lives there) and checksums the database; a step that wrote fails the run, and the report names the changed rows and columns.
- The store keeps the first answer per key (what a first visit shows). A step that opens again (sudo mode, unsaved-changes dialog) drops its documents, but not its AJAX answers: the backend keeps icons in `localStorage` and never asks again.
- The store is written normalized (`snapshot/replay/normalize.ts`): no origin, instance path `/var/www/html`, tokens `playground`, HMACs and `uniqid()` values as per-value counters, keys computed again. A secret scan (admin password, encryption key, Install Tool hash, session cookies, home paths, password hashes) then deletes the store and fails the run on a hit. `store/manifest.json` holds tag, core commit, profile and a content hash that `check.ts` verifies.
- Every module step starts cold (browser storage cleared, backend reloaded, login kept), so it records and replays the same requests whatever ran before it. Both majors can record at the same time; one recording stays serial (the checksum and the admin's settings are per step). The instance runs under `/var/www/html` inside the container.
- `npm run sync:replay` copies `Resources/Public/` of every sysext the demo instance installs from the TYPO3 checkout at the pin to `.cache/replay-public/v<major>/_assets/<md5('/vendor/<package>/')>/`, the directories core publishes them under, so the recorded documents' URLs resolve without the instance. Gate G7 runs over all of them first: GPL-2.0-or-later is allowed there (a replay export is a GPL work like TYPO3), CKEditor 5's `SEE LICENSE IN LICENSE.md` counts as GPL-2.0-or-later only while npm still states exactly that (`licenseOverrides`). `check.ts` refuses assets of another tag than the store.
- `serve --replay <bundle>` answers everything below `/<major>/` in this order: the project's own modules and AJAX routes, the recording (its root-relative URLs moved below `/<major>/`), the playground's icons, then "Not saved in this demo" (501) for a write and "not in this demo" (404, a module page for documents) for anything else. The recorded frame gets the project's modules in its menu and its JavaScript modules in its import map; the recording's site name becomes the project's in every answer. `/<major>/typo3/main?redirect=…` opens the recorded frame at that module (core or prototype); a module URL opened in the address bar goes there too. A root-relative URL a recorded page builds itself (the page preview's frontend link) is answered for the major in its referrer.
- `report.json` lists steps that didn't open (core redirects some modules, such as the form editor without a form), answers with status >= 400 (stored as the backend sent them) and drifted keys (a GET answered differently during the walk, CSP nonces aside).
- `export --replay <bundle>` writes the recording as static files below `<base><major>/`: the synced `_assets/` (the Install Tool's `_assets_install/` URLs point there, same files), `_replay/index.json` (request key → body file, status, type, redirect) with the bodies (URLs below the prefix, the project's site name), a label module file per recorded `~labels/` domain with an import map entry, and `_replay/modules.json` for deep links. A static host can't choose a file by query string, so every recorded document path gets a stub (`index.html`, `404.html` for the rest): `_playground/replay-stub.js` computes the key from `location` with `requestKey` itself (shipped as source) and writes the stored document, or sends a module URL opened outside the frame to the frame. `runtime.js` (`data-replay`) answers fetches in the same order as `serve --replay` (`client/replay-layer.ts`), shows core's notification "Not saved in this demo" for a write, and keeps forms from posting. The frame is the recorded one with the prototype in it, and the badge says "Recorded TYPO3 backend · sample data". Bodies are named by content hash and `index.json`/`modules.json` revalidate (`no-cache`): a page opened after a redeploy gets the new index. A frame still open from before loads the index again once when a body is gone, else core says "The demo was updated" — reload; frame and stub files aren't hashed, so during the host's cache window (GitHub Pages: 10 min) a mix is possible. A bundle may hold only some of the majors: the others keep placeholders, as with `serve --replay`. The export writes `.nojekyll` (Jekyll drops `_` folders).
- Embedding: every export ships `embed.html` and `_playground/embed.js`. TYPO3 13 reads `top.TYPO3`, so a homepage embeds the demo **on the export's origin** and loads `embed.js` before its `<iframe data-tbp-demo>`; a cross-origin homepage can't run 13 framed (G12).
- `check.ts` answers every request from the store (`src/replay/key.ts`, the same keys the export uses) and `/_assets/` from the instance's files, without a server: a stored redirect becomes a page that navigates on (Chromium would send the followed request to the network), and any request that still reaches the network fails the check. A step passes when it opens, adds no error, failed request or miss, and its module iframe is within 1 % of the recording. A request the page cancels itself while the store had its answer is timing, not a failure.

## Screenshots

`npm run docs:shots` builds the CLI and retakes the screenshots of the README and the website in `docs/assets/`: it creates every recipe with `tbp new` in `.cache/docs-shots/`, runs `tbp shot --frame` with the clicks of each use case, and takes the tour slides of `examples/showcase`. Run it after a TYPO3 sync that changes the look, and commit the PNGs. `port-test-real-v14.png` comes from the port test (real TYPO3): the script copies `.cache/port-test/v14-results/module-v14.png` if a port test left it, and `npm run docs:shots -- --port-test` runs `npm run port-test -- 14 --docker --recipes module` first.

## Website

The website is the landing page in `site/` (plain HTML and CSS), the screenshots from `docs/assets/` and the click dummy of `examples/showcase`, exported for TYPO3 13 and 14 below `demo/`. `demo/v13/` and `demo/v14/` start the guided tour on that version (a redirect to `demo/<major>/typo3/?tour=plan-an-event`); `demo/` lists the backend and the tours per version. With `--replay` the recorded TYPO3 backend joins it below `backend/<major>/typo3/` (a second export, of `examples/backend`, a project without modules, so the tour keeps its own page tree); the landing page links it only when every version has a recording.

```sh
npm run site -- --serve                                   # build into .cache/site, serve http://127.0.0.1:8080/typo3-backend-playground/
npm run site -- --base /other-path/ --out _site           # another URL path or output folder
npm run site -- --replay .cache/replay-archives --serve   # with the recorded backend (a bundle, an archive or a folder of them)
```

`--base` must be the URL path the site is served from, because the export writes absolute URLs (PLAN.md 11.4). The e2e test `tests/e2e/site/` builds the site below `/typo3-backend-playground/`, checks the landing page's links and runs the tour from `demo/v<major>/` (part of `test:recipes:<major>`); with `TBP_REPLAY=<archives>` it also opens the recorded backend and a core module in it. The same variable runs `tests/e2e/export/replay-tour.test.ts`: the showcase's tour in a replay export, whose recorded frame loads its own start module and rewrites the URL while the presenter starts.

`.github/workflows/pages.yml` builds the site on every push to `main`, on manual runs and on PRs that touch it, and uploads it as the Pages artifact `github-pages` (`_site/`, with `.nojekyll`). It needs no secrets. It fetches the newest `replay-v13`/`replay-v14` archives built on `main` (`replay.yml` uploads one only from a clean contract, its weekly runs and those `sync.yml` calls); without them it builds the site without the recorded backend and says so as a warning. Archives expire after 30 days, so the weekly replay run keeps them. The `deploy` job is skipped unless the repository variable `PAGES_ENABLED` is `true`. **Nothing is deployed today**: the repository is private, and where the site goes is Maik's decision. What to switch on per hosting option:

1. **Make this repository public and use GitHub Pages.** Settings → Pages → Source "GitHub Actions"; then set the repository variable `PAGES_ENABLED=true` (Settings → Secrets and variables → Actions → Variables). The job deploys from `main` only. The site is then at `https://maikschneider.github.io/typo3-backend-playground/`, which is the default base. Set the README's "Live demo" link. (With a paid GitHub plan, Pages also works from the private repository; the site itself is public either way.)
2. **A separate public repository that only receives the built site** (this one stays private). Create e.g. `maikschneider/typo3-backend-playground-site` and enable Pages there with Source "Deploy from a branch" (`gh-pages`, `/`). Set the variable `SITE_BASE` here to that repository's path (`/typo3-backend-playground-site/`), add a deploy key with write access to the site repository as secret, and add a job to `pages.yml` that downloads the artifact, unpacks it and pushes it to that repository's `gh-pages` branch (e.g. `peaceiris/actions-gh-pages` with `external_repository` and `deploy_key`, pinned to a SHA). `.nojekyll` keeps Jekyll from dropping `_playground/`, `_t3/` and `_ext/`. `PAGES_ENABLED` stays unset.
3. **Another static host** (Netlify, Cloudflare Pages, own server). Set `SITE_BASE` to the path the site lives at (`/` for a domain of its own) and deploy the artifact or `npm run site -- --out _site --base <path>` with the host's CLI or action. The host must serve `index.html` for directory URLs and keep the query string (all common ones do); no rewrites or headers are needed, and `.js` files must be served as JavaScript.

## Publishing

**Nothing is published without Maik's explicit OK.** Every publish job is switched off: it needs a manual `workflow_dispatch` run on `main`, the repository variable `NPM_PUBLISH_ENABLED=true` (unset, so the jobs are skipped), an approval in the GitHub environment `npm-publish`, and a `package.json` without `"private": true`. All four are missing today.

- `release.yml` (manual, input `bump`): runs the CI jobs (`ci.yml` as a reusable workflow), previews the release, then publishes the next version with dist-tag `latest`, pushes the tag `vX.Y.Z` and creates the GitHub release. The version comes from the newest `vX.Y.Z` tag plus the bump (first release: `minor` → `0.1.0`); the release checkout sets `version` and `typo3` (the pinned TYPO3 versions) in `package.json`, nothing is committed.
- `sync.yml` publish path (decision D4): after a manual run committed a pin, `npm run release -- gate` lets the bot publish a patch only if every commit since the last release tag is a bot commit. Otherwise it stops, and the next manual release ships the pin. Scheduled runs never publish.
- `npm run release -- publish --bump minor --dry-run` shows the next version, the TYPO3 pins and `npm pack --dry-run` locally. Without `--dry-run` it refuses to run outside GitHub Actions.

Publishing uses npm trusted publishing (OIDC, `id-token: write`); there is no `NPM_TOKEN`. One-time setup, in this order, each step only after Maik's OK:

1. **Claim the npm name.** Trusted publishing can only be configured on an existing package, so a first version has to be published by hand, from Maik's machine with 2FA: a placeholder `0.0.0` (a scratch directory with a `package.json` holding only `name`, `version`, `license` and `repository`, then `npm publish`). Releases from the workflows start at the first `vX.Y.Z` tag, so the placeholder doesn't count. The name `typo3-backend-playground` was free on 2026-11-16.
2. **Configure the trusted publishers** on npmjs.com → package → Settings → Trusted publishing → GitHub Actions, twice (npm checks the workflow that was triggered): organization/user `maikschneider`, repository `typo3-backend-playground`, workflow `release.yml`, environment `npm-publish`; and the same with workflow `sync.yml`. Tick "Allow npm publish" (new configurations only allow `npm stage publish`). A new configuration expires unless it publishes within 2 days, so do this right before the first release. Afterwards set Publishing access to "Require two-factor authentication and disallow tokens".
3. **Create the GitHub environment** `npm-publish` (Settings → Environments) with Maik as required reviewer and deployment branches limited to `main`.
4. **Remove `"private": true`** from `package.json` in a PR.
5. **Set the repository variable** `NPM_PUBLISH_ENABLED` to `true` (Settings → Secrets and variables → Actions → Variables). Deleting it switches every publish job off again.

Notes: the environment's required reviewers also apply to the bot's D4 patch releases, so with this setup they wait for an approval too. Fully automatic bot releases would need a second environment without reviewers (plus its own trusted publisher entry). npm only adds provenance attestations for public repositories; while this repository is private, packages are published without provenance.

