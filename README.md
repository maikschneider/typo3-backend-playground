# typo3-backend-playground

Prototype TYPO3 13 and 14 backend UIs (modules, modals, wizards) with the real compiled core CSS and JavaScript, without PHP at runtime. Prototype files are laid out like an extension, so they copy into a TYPO3 extension unchanged.

> **Status: pre-release.** The package is not published yet. Standalone and full-frame modes, the `wizard`, `module` and `ajax-action` recipes, `smoke`, `port-check` and the recorded catalog work, and CI runs on every PR; the design and roadmap are in [PLAN.md](PLAN.md).

## Quick start (from a checkout)

```sh
npm install
npm run sync 13 14                      # fetch the pinned TYPO3 tags → dist/typo3/v13, v14
npm run build
npx playwright-core install chromium    # only if no Playwright Chromium is cached yet
alias tbp="node $PWD/dist/cli/index.js"

cd .. && tbp new demo --recipe wizard --ext acme/demo
cd demo
tbp serve                               # http://127.0.0.1:8080/14/typo3/module/web/demo
tbp shot web_demo --click '#open-wizard' --wait '.modal-multi-step-wizard' --typo3 13,14
tbp port-check                          # does packages/demo run unchanged in TYPO3?
tbp catalog modal size                  # markup recorded in real TYPO3; --show <id> prints one fragment
```

`tbp catalog` searches what the snapshot job recorded in real TYPO3 13 and 14 (`catalog/v13`, `v14`): every section of the styleguide components module, the backend frame with its settings, module menu and page tree, and the contract fixture module. It needs no project.

Recipes: `wizard` (modal → multi-step wizard → AJAX save → notification), `module` (docheader buttons, flash messages, a table, create and delete through modals and AJAX) and `ajax-action` (a button per row → `AjaxRequest` with a spinner → success or warning notification). `tbp smoke` checks the bundled core assets of both TYPO3 versions; it needs no project.

`tbp` is also the bin alias of the installed package. A project's own `AGENTS.md` covers the rules for writing prototypes; each recipe's `PORTING.md` shows how to move `packages/<ext>` into a real TYPO3 project.

## Backend frame

Use `tbp serve --frame` or `tbp shot <module-id> --frame --typo3 13,14` to open modules inside the recorded backend frame. Standalone mode remains the default. Framed screenshots are named `shots/<module-id>-frame-v13.png` and `-v14.png`; click and wait selectors search the module iframe and then the top frame (modals and notifications).

The module menu combines recorded core modules with the project's `Modules.php`. Modules inherit their parent's navigation component unless `inheritNavigationComponentFromMainModule` is false (as in the wizard recipe). The module recipe inherits the page tree. Tree selection passes `id=` to the module; reload and browser back/forward preserve the deep link. Set `startModule` in `playground.json` to choose the initial module.

The page tree uses recorded styleguide pages. Override it with `playground/page-tree.json`, an array of core tree nodes (`identifier`, `parentIdentifier`, `name`, `depth`, `stateIdentifier`, `icon`, `hasChildren`, `expanded`); copy the shape from `catalog/v13/frame/page-tree-data.json` or its v14 equivalent. Tree data is sample data, not TYPO3 records. Drag/drop and context actions are disabled; core modules show placeholders, live search is disabled, and unsupported backend actions answer 501. There is no PHP, login or persistence behind the frame.

## Development

Requires Node ≥ 22.18. No PHP, Composer or bun needed.

```sh
npm run check      # check:static (typecheck + lint) + unit tests
npm run test:e2e   # recipe click-through and smoke on TYPO3 13 and 14 (needs synced assets + Chromium)
npm run build      # src/ → dist/
```

CI (`.github/workflows/ci.yml`) runs the same npm scripts: `check:static`, `test` (after `sync 13 14`), `smoke` (builds, then runs the built CLI) and `test:recipes:13` / `test:recipes:14` (after `chromium` and `sync <major>`). `nightly-main.yml` builds TYPO3 `main` into the 14 slot (`npm run sync -- 14 --ref main`) and runs smoke and the 14 recipe e2e against it as an early warning; it commits and publishes nothing. It runs only on manual dispatch for now: TYPO3 `main` removed `MultiStepWizard`, so it stays red until TYPO3 15 support is decided.

`npm run sync <major>…` clones the tag pinned in `typo3-versions.json` sparsely into `.cache/` and builds `dist/typo3/v<major>`, including `THIRD-PARTY-NOTICES.md`; `--ref <tag|branch>` builds another tag or branch into that major's slot without touching the pin, and `--source <checkout>` uses an existing TYPO3 checkout at that ref instead (both: one major per call). The sync fails if a bundled library has a license outside the allow-list in `src/sync/config.ts` (gate G7).

`npm run sync:bot` is what `sync.yml` runs daily: it pins the newest patch tag of every major (or `--tag vX.Y.Z`), syncs, runs smoke, with `--snapshot` records the changed majors into `catalog/` (add `--docker` locally) and, with `--commit`, commits pin and catalog; on a failure it restores both. `npm run sync:bot -- --tag v14.3.10 --dry-run` tests a tag, older ones included, shows the pin diff and restores the pin (`npm run sync 14` rebuilds the pinned assets afterwards). Manual workflow runs are dry runs unless `dry-run` is unchecked on `main`. `sync:bot` never publishes; the gated publish path of `sync.yml` is under "Publishing". Pushing the bot commit to `main` needs `contents: write` for `GITHUB_TOKEN`; if branch protection blocks it, the push step fails.

### Snapshot and catalog

`catalog/` is written by the snapshot job only (PLAN.md 5): `npm run snapshot -- <13|14>` installs the pinned TYPO3 version with styleguide and the contract fixture `snapshot/fixture` (Composer, SQLite, `php -S`), logs in with Playwright, records and normalizes into `catalog/v<major>`. Without PHP on the host add `--docker`: PHP and Composer then run in a throwaway `ddev/ddev-webserver` container (`probe-snapshot-<major>`, removed afterwards). `--verify` compares with the committed catalog instead of writing it. A run takes about 50 s per version with a warm Composer cache; two runs give a byte-identical catalog.

`snapshot/fixture` is a playground project and an installable extension at the same time: its controller adds one docheader button of every supported type, flash messages of every severity and icon samples, and `playground/pages/web_tbpfixture.json` describes the same page. The contract tests (`tests/contract`, part of `npm test`) render the page JSON and compare it with the recording, per TYPO3 version.

`snapshot.yml` runs the job weekly and on PRs that change `snapshot/`, fails on any difference to the committed catalog and uploads the recording as an artifact; a manual run on `main` with `commit` checked commits it as the bot. `sync.yml` records changed majors into the pin commit (`sync:bot --snapshot`), and a release refuses a catalog that wasn't recorded from the pinned versions.

`npm run g10 -- <typo3-checkout>…` evaluates every core `JavaScriptModules.php`, `Backend/Modules.php` and `Backend/AjaxRoutes.php` of a TYPO3 monorepo checkout with the PHP config evaluator.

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

## License

GPL-2.0-or-later, see [LICENSE.txt](LICENSE.txt).
