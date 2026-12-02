# Dad-Friendly Game

An idle mining game for a dad after the kids are asleep: a TypeScript PWA on Vite, with one Firestore save per Google account. How it plays is in `docs/DESIGN.md`. How it is built is in `docs/ARCHITECTURE.md`.

The always-on rules are in `.claude/rules/`: `dad-friendly-game.md`, `dad-friendly-work.md`, `working-with-flemming.md`, `observable-saves.md`, and `superpowers.md`. `lab.md` loads when a strategy lab file is read. Flemming's decisions are in `docs/decisions.md`. Rules, decisions and what is learned live in this repo, never only in an account's memory or a chat (`working-with-flemming.md`). The superpowers plugin is the dev workflow; `superpowers.md` maps a sitting onto its skills and lists where the project differs. The project skills in `.claude/skills/` only add what superpowers lacks: what-next (picking work), hill-climb (scouting bugs, polish, and wild ideas into issues), github-issues (the issue graph, ideas, and the build order), pixellab (art), and ship-sitting (review, the PR, babysitting, and merge).

## Commands

- Prove each change with the verification ladder in `.claude/rules/dad-friendly-work.md`: the test file, then `npm run gate -- fast`, then one visual section and `npm run play`, then the full gate once, on the PR's final commit, before the merge. `npm run gate -- fast` is the edit loop. Run it where superpowers says to verify, before calling a task done. Open the PR after the fast gate, wait for the Claude review and resolve every review thread on the fast gate first, then run `npm run gate -- full` once on the final commit, push, and run `npm run gate -- signoff` (#813; the ruleset on `main` requires its `signoff` status; never post it any other way). Fix any FAIL line first. Read `.gate/logs/<step>.log` for more than the printed tail. The full gate runs the visual check, the gameplay journeys, the sim tests and the strategy lab one at a time, and reuses `rules`, `visual`, `journeys`, `sim` and `lab` runs whose input closures passed before (records in `.gate/reuse/`).
- `merge-check` (`.github/workflows/merge-check.yml`, #617) re-tests every open PR merged into the current `main` with `npm run gate -- merge` whenever `main` moves, so another PR merging never means a rebase or a new full gate. Merge `main` in only for a conflict or a red `merge-check`.
- `npm run play` checks gameplay in a real browser. `npm run play -- --help` lists the saves and actions.
- `npm run journeys` plays the stored gameplay journeys (`tools/journeys/`, Playwright Test) and checks the board against the game's own rules. A failure keeps a trace in `.gate/journeys/`.

## Claude Code cloud sessions

- `gh` has no GraphQL here, so `gh issue` and `gh pr` fail. `gh api` on REST paths works: search (`gh api -X GET search/...`) and issue dependencies (the github-issues skill). Issues, PRs, comments, and merges go through the GitHub MCP tools.
- Chrome is `/usr/bin/google-chrome`. There is no browser MCP server.
- PixelLab is the `pixellab` server in `.mcp.json`. Its token is a network secret for `api.pixellab.ai` that the proxy injects, not an env var. The pixellab skill covers setup.
- The cloud environment has its own Stop hook (`~/.claude/stop-hook-git-check.sh`, registered in `/root/.claude/launcher-settings.json`, outside this repo). At the end of any turn with uncommitted, untracked, or unpushed work, it asks to commit and push, so a reclaimed container loses nothing. Do that: commit and push the sitting's branch as work lands. A push is not shipping. Opening the PR is (ship-sitting).
- Cloud sessions don't install plugins from `.claude/settings.json`. The environment's setup script adds the `claude-plugins-official` marketplace and installs superpowers. If `superpowers:` skills are missing, check that script.
- The full gate runs in the session. Only the signoff runs in GitHub Actions.
- A session can start in the folder above the repo. Then `.mcp.json` is not read and no PixelLab tool loads: the pixellab skill has the route that still works.
- A container's `node_modules` and `origin/main` can be stale at the start. Run `git fetch origin main` and `npm ci` before the first gate.
- Flemming's live field log is read with `npm run field-log` (`tools/field-log.ts`), never by asking him to paste it. The cloud environment holds a read-only service-account key in the env var `FIREBASE_READ_SA_JSON`. Write it to a scratch file outside the repo (`umask 077; printf '%s' "$FIREBASE_READ_SA_JSON" > <file>`), run `GOOGLE_APPLICATION_CREDENTIALS=<file> npm run field-log -- --json`, and delete the file after. Never print or commit the key. If the variable is missing, say so.
- A session cannot change the repo's settings or the ruleset on `main`, and cannot read security alerts (the `security-report` workflow lists them: github-issues, Triage). `main` requires `signoff`, `claude-review` and `merge-check` on the head commit, every review thread resolved, and CodeQL. Only Flemming changes that.
- The production build needs `VITE_FIREBASE_*`, which this environment does not have. For a local bundle check, run `npx vite build --mode development`.
