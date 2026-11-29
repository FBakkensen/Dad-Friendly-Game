# Dad-Friendly Game

An idle mining game for a dad after the kids are asleep: a TypeScript PWA on Vite, with one Firestore save per Google account. How it plays is in `docs/DESIGN.md`. How it is built is in `docs/ARCHITECTURE.md`.

The always-on rules for Antigravity live in `.agents/rules/`: `dad-friendly-game.md`, `dad-friendly-work.md`, `working-with-flemming.md`, `observable-saves.md`, and `superpowers.md`. `.agents/rules/lab.md` activates via glob when a strategy lab file is touched. (`.claude/rules/` and `CLAUDE.md` stay in sync for Claude Code and the CI `claude-review` workflow.) Flemming's decisions are in `docs/decisions.md`. Rules, decisions and what is learned live in this repo, never only in an account's memory or a chat (`working-with-flemming.md`).

The Superpowers methodology (`obra/superpowers` v7.0.2) is vendored in `.agents/skills/` alongside the five project skills: `what-next` (picking work), `hill-climb` (scouting bugs, polish, and wild ideas into issues), `github-issues` (the issue graph, ideas, and the build order), `pixellab` (art), and `ship-sitting` (review, the PR, babysitting, and merge). `.agents/rules/superpowers.md` maps a sitting onto those skills and lists where the project differs. Read `.agents/skills/using-superpowers/references/antigravity-tools.md` for Antigravity tool mappings.

## Commands

- Prove each change with the verification ladder in `.agents/rules/dad-friendly-work.md`: the test file, then `npm run gate -- fast`, then one visual section and `npm run play`, then the full gate once, on the PR's final commit, before the merge. `npm run gate -- fast` is the edit loop. Run it where superpowers says to verify, before calling a task done. Open the PR after the fast gate, so the Claude review runs while the full gate does (#585). Run `npm run gate -- full` on the final commit, push, then `npm run gate -- signoff` (the ruleset on `main` requires its `signoff` status; never post it any other way). Fix any FAIL line first. Read `.gate/logs/<step>.log` for more than the printed tail. The full gate runs the visual check, the gameplay journeys and the strategy lab one at a time, and reuses a lab run whose inputs passed before (records in `.gate/reuse/`).
- `merge-check` (`.github/workflows/merge-check.yml`, #617) re-tests every open PR merged into the current `main` with `npm run gate -- merge` whenever `main` moves, so another PR merging never means a rebase or a new full gate. Merge `main` in only for a conflict or a red `merge-check`.
- `npm run play` checks gameplay in a real browser. `npm run play -- --help` lists the saves and actions.
- `npm run journeys` plays the stored gameplay journeys (`tools/journeys/`, Playwright Test) and checks the board against the game's own rules. A failure keeps a trace in `.gate/journeys/`.

## Antigravity sessions

- **GitHub (`gh`):** The connected GitHub plugin exposes `gh` on `PATH` (both REST via `gh api` and GraphQL via `gh issue` / `gh pr`). Push to a feature branch and open a PR; never push directly to `main`.
- **Subagents & worktrees:** Work in place on the sitting's branch — no git worktrees (`.agents/rules/superpowers.md`). Always invoke subagents with `Workspace: "inherit"`.
- **Task tracking:** Use a task artifact (`write_to_file` with `ArtifactMetadata`) for multi-step checklists, not `manage_task` (which manages background shell tasks). See `.agents/skills/using-superpowers/references/antigravity-tools.md`.
- **PixelLab:** Use the `pixellab-antigravity` skill (`~/.gemini/pixellab.token` → `https://api.pixellab.ai/mcp` via HTTP JSON-RPC) together with `.agents/skills/pixellab/SKILL.md`'s approval, cap, and ceiling rules. Never print or commit the token.
- **Keep branches pushed:** Commit and push the sitting's branch as work lands so nothing is lost if a VM is reset. A push is not shipping; opening the PR is (`ship-sitting`).
- **Fresh baseline:** A container's `node_modules` and `origin/main` can be stale at the start. Run `git fetch origin main` and `npm ci` before the first gate.
- **Field log:** Flemming's live field log is read with `npm run field-log` (`tools/field-log.ts`), never by asking him to paste it. If `FIREBASE_READ_SA_JSON` is set in the environment, write it to a scratch file outside the repo (`umask 077; printf '%s' "$FIREBASE_READ_SA_JSON" > <file>`), run `GOOGLE_APPLICATION_CREDENTIALS=<file> npm run field-log -- --json`, and delete the file after. Never print or commit the key. If the variable is missing, say so.
- **Branch protection:** A session cannot change the repo's settings or the ruleset on `main`, and cannot read security alerts directly (the `security-report` workflow lists them: `github-issues`, Triage). `main` requires `signoff`, `claude-review` and `merge-check` on the head commit, every review thread resolved, and CodeQL. Only Flemming changes that.
- **Local bundle check:** The production build needs `VITE_FIREBASE_*`, which this environment does not have. For a local bundle check, run `npx vite build --mode development`.
