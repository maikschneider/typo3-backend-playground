# Port trial: a fresh agent ports two prototypes (gate G5)

The automated port test (`npm run port-test`, [maintaining.md](maintaining.md#port-test)) proves that the recipes as shipped run unchanged in real TYPO3. This trial proves the other half of G5 (PLAN.md 8, phase 6): an agent that knows nothing but the companion skill takes the `wizard` and `module` recipes from `tbp new` to an installed extension in real TYPO3 13 and 14, without a human editing template or JavaScript files.

Run it once per release candidate. It needs a host with Node ≥ 22.18, Docker and DDEV; no PHP on the host.

## 1. Prepare (operator)

All paths below use `/home/maik/work/new`; adjust them on another host.

```sh
cd /home/maik/work/new/typo3-backend-playground
git checkout main && git pull --ff-only
npm ci
npm run sync 13 14
npm run build
npx playwright-core install chromium
```

Give the agent a `tbp` command without publishing anything:

```sh
mkdir -p /home/maik/work/new/port-trial/bin
printf '#!/bin/sh\nexec node /home/maik/work/new/typo3-backend-playground/dist/cli/index.js "$@"\n' > /home/maik/work/new/port-trial/bin/tbp
chmod +x /home/maik/work/new/port-trial/bin/tbp
```

Create two empty TYPO3 instances, one per major. They are throwaway DDEV projects; run one at a time on a small host.

```sh
mkdir -p /home/maik/work/new/port-trial/t3-v13 && cd /home/maik/work/new/port-trial/t3-v13
ddev config --project-type=typo3 --docroot=public --php-version=8.3 --project-name=port-trial-v13
ddev start
ddev composer create-project "typo3/cms-base-distribution:^13.4" --no-interaction
ddev exec "TYPO3_SETUP_ADMIN_PASSWORD='<choose one>' vendor/bin/typo3 setup --no-interaction --force --driver=mysqli --host=db --port=3306 --dbname=db --username=db --password=db --admin-username=admin --admin-email=admin@example.com --project-name='port trial v13' --server-type=other --create-site=https://port-trial-v13.ddev.site/"
ddev restart
```

Repeat with `t3-v14`, `port-trial-v14` and `typo3/cms-base-distribution:^14.3`. Keep the admin password out of the agent's prompt; the agent doesn't need to log in (step 4 is yours).

## 2. Start the agent

A fresh session with no project context, no memory of this repository, and exactly one skill: copy `skills/typo3-backend-playground/` into the agent's skills directory. Put `/home/maik/work/new/port-trial/bin` on its `PATH`. Working directory: `/home/maik/work/new/port-trial`.

## 3. Prompt

Paste this prompt unchanged:

> You build two TYPO3 backend prototypes with the `tbp` command (TYPO3 backend playground) and install them into real TYPO3. Use your skill for the playground. Work in `/home/maik/work/new/port-trial`.
>
> 1. **Newsletter wizard** (`--ext acme/newsletter_wizard`): a backend module with a button that opens a multi-step wizard. Step 1 asks for the newsletter subject, step 2 lets the editor pick a target group from three options (Customers, Partners, Press), step 3 shows a summary. Finishing saves through an AJAX route and shows a success notification with the subject.
> 2. **Redirect overview** (`--ext acme/redirect_overview`): a backend module listing redirects in a table (source path, target, hits), with a docheader button "New redirect" that opens a form in a modal and adds the row through AJAX, a delete action per row with a confirmation, and an info flash message on top.
>
> Both must look and work the same in TYPO3 13 and 14. When a prototype is done, install its extension into `/home/maik/work/new/port-trial/t3-v13` and `/home/maik/work/new/port-trial/t3-v14` (DDEV projects with TYPO3 13.4 and 14.3; run Composer and the TYPO3 CLI with `ddev exec` / `ddev composer`). Only the PHP files in `Classes/` may differ from what the playground ran. Report the commands you ran, the `tbp port-check` output and the screenshots you looked at.

## 4. Verify (operator)

For each prototype and each instance:

- [ ] The agent's transcript shows no human edits and no request to edit templates or JavaScript after `tbp port-check` was clean.
- [ ] `tbp port-check` in the prototype reports 0 errors (re-run it).
- [ ] `diff -r <prototype>/packages/<ext> <instance>/packages/<ext>` (or the path the agent used) shows differences only below `Classes/`.
- [ ] Log in to `https://port-trial-v13.ddev.site/typo3/` and `-v14`, open the module from the menu, run the main flow (wizard to the notification; create and delete a redirect). The browser console stays clean.
- [ ] The module looks like the agent's `shots/*-v13.png` / `-v14.png`.

Record the result in PLAN.md section 9 (G5): date, TYPO3 versions, agent and model, pass/fail per item, and every place where the agent got stuck or edited something it shouldn't have. A gap the agent hit is a fix for the skill, `AGENTS.md`, `PORTING.md` or `port-check`, not for the agent.

## 5. Clean up

```sh
cd /home/maik/work/new/port-trial/t3-v13 && ddev delete --omit-snapshot --yes
cd /home/maik/work/new/port-trial/t3-v14 && ddev delete --omit-snapshot --yes
```
