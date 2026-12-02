# Sliver 2 Implementation Plan: Strategy Lab NDJSON Log, Era/Rut Reports, `--until`, and `lab:compare` (#806)

**Spec:** `docs/superpowers/specs/2026-11-30-lab-design-workbench-design.md` (Sliver 2)
**Issue:** `#806` (under `#799`, after `#805`)
**Branch:** `sliver/806-lab-workbench-reports`
**Save impact:** None. Zero gameplay changes, zero economy retunes, zero guardrail changes, zero new npm deps. `docs/pacing-ledger.md` stays identical.

## Modules & Responsibilities

1. **Shared scoring helper (`src/lab/score.ts`, existing module):**
   - Export `actionId(action: Action): string` so `run-log.ts` shares the exact same action ID formatting.
   - Export `CompactTableEntry = readonly [id: string, paybackSec: number | null, affordable: boolean]` and `SpendTableSnapshot = { readonly bestId: string; readonly liveCount: number; readonly close: readonly string[]; readonly table: readonly CompactTableEntry[] }`.
   - Export `scoreSpendTable(mountain, now, context, actions)` and extend `scoreDecision` to reuse the same pricing pass (no duplicate valuation work per sample).
2. **Observer hook (`src/lab/fresh-dad.ts`, `src/lab/run.ts`, existing modules):**
   - `playFresh`: add optional 6th parameter `onBundleStart?: () => void` and pass `after` as 3rd argument to `onMove?.(before, action, after)` — zero change to `freshPlan` or gameplay behavior.
   - `runPolicy`: add optional `onBundleStart`, `onMove` (`{ before, after, action, day, atMs, sitting }`), and `onAway` (`(world, awayMs)`) callbacks to `RunOptions`, plus pass `until` through cleanly.
3. **Whole-run pure log collector (`src/lab/run-log.ts`, new module — zero `node:fs`):**
   - Defines compact record types: `RunHeaderRecord` (`type: "run"`, `v: 1`), `MinuteLogRecord` (`type: "minute"`), `BuyLogRecord` (`type: "buy"`), union `RunLogRecord`, and `RunLogData` (`minutes`, `buys`, `horseStretchWindow`).
   - `createRunLogCollector({ context })`: tracks sitting index, `awayBeforeMs` (attached to the first minute of the next sitting and omitted when 0), bundle id, bundle-level table snapshot (scored once on `before` of a bundle's first good-costing buy, `table` included on that first buy only), per-minute actual deducted stock (`spent`, `spentBy`), `mineRockPerSec`, `carryPerSec`, `cityDeliverPerSec`, `limit`, `era`, `bestId`, `liveCount`, `close`, `table`, and `horseStretch` window bounds (`[startMs, endMs]`, first live minute with `horseWagon` stone price >= 250,000 until first truck owned or end of run).
   - Pure `formatRunLogNdjson(header, log)` and `parseRunLogNdjson(text)` helpers shared by `tools/strategy-lab.ts` and `tools/lab-compare.ts`.
4. **Era classifier, horse-stretch diagnostics, & rut finder (`src/lab/eras.ts`, new module):**
   - `eraOf(mountain)`: `horses` (`fleet.truck === 0`), `trucks` (`fleet.truck > 0 && !operational.includes("foundry")`), `factory` (`operational.includes("foundry") && !operational.includes("researchLab")`), `research` (`operational.includes("researchLab")`).
   - `summarizeEras(samples, log)`: per non-empty era (`liveMedian`, `dominantShare`, `dominantId`, `longestDeadStretch`, `typeEverBest`, `transportLimit`, `topSpendId`, `topSpendShare`, `minutes`, `days`).
   - `summarizeHorseStretch(log)`: `wagonStoneShare`, `mineAheadOfCarryShare`, `medianCarryToRock`, `days`, `startDay`, `endDay` (undefined when horse stretch was never entered).
   - `findWeakStretches(policyId, seed, log)`: deterministic O(N) sitting-aligned rut finder:
     - Group live minutes and buys by sitting, assign each sitting its dominant era.
     - Within each era, slide minimal window of `>= 2` consecutive sittings AND `>= 4h` wall-clock span (`endMs - startMs >= 4 * HOUR_MS`).
     - Detect `monoculture` (`>= 80%` of `earnSec`-weighted spend across `>= 3` buys), `collapse` (`liveCount <= 1` for `>= 80%` of live minutes), and `bottleneck` (`minute.limit` in `transport`/`builders`/`good` `>= 85%`, OR `mine>carry` `>= 85%` independently of `minute.limit`).
     - Merge contiguous marked sittings sharing `(era, flagKind, subject)` into `[startDay, endDay]` with stable identity `(policyId, era, flagKind, subject)`.
5. **Tournament & report wiring (`src/lab/tournament.ts`, `src/lab/report.ts`, `tools/lab-worker.ts`):**
   - Pass optional `until` predicate (`until?: (world: World) => boolean`) into `samplePolicy` and `runTournament`, and `untilBuilding?: BuildingId` in `LabWorkerInit`.
   - Attach `runLog` (minutes, buys, horseStretchWindow) and computed `eras`, `horseStretch`, `weakStretches` to `PolicySeedRun` / `TournamentResult` (preserving backward compatibility when tests pass hand-built runs without `runLog`).
   - Render `## By era`, `## Horse stretch`, and `## Weak stretches` in `renderReport` and mirror `eras`, `horseStretch`, `weakStretches` in `reportJson`.
6. **CLI & Compare tool (`tools/strategy-lab.ts`, `tools/lab-compare.ts`, `package.json`, `src/gate.ts`):**
   - Add `--until <buildingId>` (validated against `BUILDING_IDS`; refused with `--ledger check|write`) and `--no-log` to `tools/strategy-lab.ts`.
   - Write gitignored `reports/lab-log/<policy>-seed<n>.ndjson` by default (`--no-log` skips it), using `git rev-parse --short HEAD` (best-effort) for header `sha`.
   - Add `tools/lab-compare.ts` and `"lab:compare": "node --import ./tools/lab-register.mjs tools/lab-compare.ts"` in `package.json`:
     - Mode 1 (factor experiment): `--policy ... --seeds ... --until ... --factors ... [--json] [--days ...]`
     - Mode 2 (saved report dirs): `--base <dir> --head <dir> [--json]`
     - Mode 3 (window slice): `--slice horse-stretch | era:<name> | days:<a>..<b>` with `--in <dir>` or `--base <dir> --head <dir>` `[--json]`
   - Update `docs/ARCHITECTURE.md` for Sliver 2 additions.

## Verification Ladder (`.agents/rules/dad-friendly-work.md`)

1. Unit tests per module: `src/lab/eras.test.ts`, `src/lab/run-log.test.ts`, `src/lab/report.test.ts`, `tools/strategy-lab.test.ts`, `tools/lab-compare.test.ts`.
2. `npm run gate -- fast`, `npm run knip`, `npm run cycles`, `npm run functions`.
3. Horse-stretch reality check (`npm run lab -- --ci`), timing check (`npm run lab -- --seeds 1 --policy casual-2x10` vs `main`), `git check-ignore -v reports/lab-log`, clean `git status`, unchanged `docs/pacing-ledger.md`.
4. Local subagent review (`guards, code, game, spec`), open PR (`Fixes #806`), wait for CI `claude-review` + `merge-check` and resolve all threads on fast gate first, then run `npm run gate -- full` once + `npm run gate -- signoff`, squash-merge, and close `#799`.
