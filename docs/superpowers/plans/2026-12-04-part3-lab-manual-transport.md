# Slice 2 Part 3 Lab (manual assignment, Rail Depot & Trains) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove (and tune) Slice 2 Part 3 in the strategy lab: a `casual-assign` player type that dedicates one vehicle to the order's slowest run only when that shortens the build, beside the even-share `casual-2x10`; all player types reach The Rail Depot's roof, and `docs/pacing-ledger.md` records the new pace.

**Architecture:** The lab plays one part ahead of live play: `LAB_FACTORS` gains `slice2Part3.off: 0` (live `PLAY_FACTORS` stays Part 2 until #786). Manual assignment is a new free-move phase in `src/lab/fresh-dad.ts` (`assignPlan`), valued with the existing `buildingSeconds`/`secondsSooner` helpers from `src/lab/fresh-kit.ts`, so it builds on `src/transport.ts`'s `assignRunVehicles`/`runSnapshots` instead of a second allocator. Reporting extends the existing measure registry (`src/lab/measures/`) and sitting counters (`src/lab/sittings.ts`); no new guardrail is added.

**Tech Stack:** TypeScript, Vitest (unit + `*.sim.test.ts`), the zero-dependency lab CLI (`tools/strategy-lab.ts`, `tools/lab-compare.ts`), Node 24.

**Spec:** `docs/superpowers/specs/2026-11-19-slice-2-design.md` (Part 3, sliver 12) and `docs/superpowers/specs/2026-11-30-lab-design-workbench-design.md`.

## Global Constraints

- Part 3 stays **off in play**; only `LAB_FACTORS` turns it on. `PLAY_FACTORS` and `boot` are untouched (#786 is the switch-on).
- **No guardrail change.** `src/lab/targets.ts` `TARGETS` keeps exactly `slice-five-days` (`gte 5`) with its Foundry text. A guardrail change is a stop for Flemming (`.agents/rules/superpowers.md`); this plan does not ask.
- `slice-five-days` keeps reading **The Foundry's** day (`sliceDays` → `readFoundryDay`), per Flemming's Option A on PR #793.
- No save-format field, version bump, or reset. `assignedRuns` already exists in the v11 save.
- Every non-test `src` function stays ≤ 150 lines and cognitive complexity ≤ 15 (`npm run functions`).
- No import cycles (`npm run cycles`); `src/lab/` continues to import the rules, never the reverse.
- `.agents/rules/lab.md`: time one lab job against `main` after the change (`time npm run lab -- --seeds 1 --policy casual-2x10`); an ad hoc reading is a `tools/probe-*.ts` deleted before the commit.
- The strict lab is `LAB_STRICT=1 npm run lab -- --ci --ledger check`: every discovered policy × `CI_SEEDS` (3), no `--policy`/`--until`, every non-report-only target passes, and the rendered ledger byte-matches `docs/pacing-ledger.md`.
- Verification ladder (`.agents/rules/dad-friendly-work.md`): touched test file → `npm run gate -- fast` → the lab step → `npm run gate -- full` once on the final commit. Ship via `ship-sitting`.

## Review Focus

- **A dedicated run whose source is empty.** The vehicle must not sit idle on a run that cannot move; `assignPlan` only considers `active` snapshots and only keeps an assignment that lowers `buildingSeconds`.
- **Assignment churn.** A policy that re-picks whenever the bottleneck moves would be the chore the spec forbids; at most one dedicated run exists at a time and it is not re-picked while it stands, so taps stay at a few per run. `assignMoves` measures it.
- **Part 2 tests running under Part 3 factors.** The Part 2 harnesses and `strategy-lab.sim.test.ts` assert the Research Lab roof; they must pin `slice2Part3.off: 1` or assert the new roof deliberately.
- **Invalid `assignedRuns`.** Assignment must never exceed `fleetSize` and must survive save round-trips; reuse `assignRunVehicles`' guard and `src/slice2-part1.test.ts`'s validation instead of a second clamp.
- **Trains never bought.** If no player type buys a train, Part 3's pacing is untested; the tuning task checks NDJSON `buyVehicle:train` events and retunes or extends the weighing path.

---

### Task 1: Part 3 in the lab, a report-only Rail Depot day, and the ledger

**Files:**

- Modify: `src/lab/run.ts:69` (`LAB_FACTORS`)
- Modify: `src/lab/measure.ts:59-63` (`DecisionSample` building days)
- Modify: `src/lab/sittings.ts:200-210, 304-337` (`BuildingDays`, `withFinish`)
- Modify: `src/lab/tournament.ts:336-351` (`samplePolicy` building days)
- Create: `src/lab/measures/railDepotDays.ts`
- Modify: `src/lab/measures.test.ts:90-142` (expected measure ids)
- Modify: `src/lab/ledger.ts:130-140` (intro paragraph)
- Modify: `src/lab/ledger.test.ts` (columns under Part 3)
- Modify: `src/lab/fresh-part2.harness.ts` (pin Part 3 off)
- Modify: `tools/strategy-lab.sim.test.ts` (new finish day/header, after the first ledger run)
- Test: `src/lab/part3-lab.test.ts` (create in Task 2; Task 1's factor test lives there)

**Interfaces:**

- Consumes: `PLAY_FACTORS`, `SLICE_2_PART_3_OFF` from `src/part-switch.ts`; `buildingsInPlay` from `src/city.ts`.
- Produces: `LAB_FACTORS` with `slice2Part3.off: 0`; `DecisionSample.railDepotDay?: number`; `BuildingDays.railDepot?: number`; measure id `railDepotDays`.

- [ ] **Step 1: Write the failing factor test**

In `src/lab/part3-lab.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { withFactors } from "../economy/factors";
import {
  SLICE_2_PART_3_OFF,
  PLAY_FACTORS,
  slice2Part3On,
} from "../part-switch";
import { LAB_FACTORS } from "./run";

describe("Slice 2 Part 3 lab (#782)", () => {
  it("plays Part 3 in the lab while live play stays on Part 2", () => {
    expect(LAB_FACTORS[SLICE_2_PART_3_OFF]).toBe(0);
    expect(withFactors(LAB_FACTORS, () => slice2Part3On())).toBe(true);
    expect(PLAY_FACTORS[SLICE_2_PART_3_OFF]).toBeUndefined();
    expect(withFactors(PLAY_FACTORS, () => slice2Part3On())).toBe(false);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/lab/part3-lab.test.ts`
Expected: FAIL — `LAB_FACTORS[SLICE_2_PART_3_OFF]` is `undefined`.

- [ ] **Step 3: Turn Part 3 on in `LAB_FACTORS` only**

In `src/lab/run.ts`, import `SLICE_2_PART_3_OFF` beside `PART_TWO_OFF, PLAY_FACTORS`, then:

```ts
/**
 * The mine the strategy lab plays (#772, #780, #782): the live game's
 * `PLAY_FACTORS` plus Slice 2 Part 3, one part ahead of play (#786).
 */
export const LAB_FACTORS: Readonly<Record<string, 0>> = Object.freeze({
  ...PLAY_FACTORS,
  [SLICE_2_PART_3_OFF]: 0,
});
```

The comment above it must name The Rail Depot and Trains. Do not edit `PLAY_FACTORS`.

- [ ] **Step 4: Add the Rail Depot day through the building-day chain**

In `src/lab/measure.ts`, add `railDepotDay?: number` beside `researchLabDay`. In `src/lab/sittings.ts`, add `railDepot?: number` to `BuildingDays` and stamp it in `withFinish` exactly as `researchLabDay`. In `src/lab/tournament.ts`, pass `railDepotDay: entry.buildings.railDepot` beside `researchLabDay`.

- [ ] **Step 5: Write the failing measure test**

In `src/lab/measures.test.ts`, add `railDepotDays` to the expected sorted id list. Add a case beside the `researchLabDays` case asserting a sample with `railDepotDay: 24.5` gives `24.5`, and one without gives `NaN`. (Reuse that file's sample factory.)

- [ ] **Step 6: Run it to verify it fails**

Run: `npx vitest run src/lab/measures.test.ts`
Expected: FAIL — unknown measure id `railDepotDays`.

- [ ] **Step 7: Add `src/lab/measures/railDepotDays.ts`**

Copy `researchLabDays.ts`, changing id/label/day field: id `railDepotDays`, label `Days to the Rail Depot`, unit `days`, why `"Tracks when The Rail Depot's roof goes on in Part 3 alongside the pacing ledger."`, report-only (no target), `NaN` when not reached. Keep the one-line `why`.

- [ ] **Step 8: Update the ledger intro and its test**

In `src/lab/ledger.ts:133`, replace the hardcoded sentence with:

> `Finish is the run end (The Rail Depot's roof when Part 3 is on), while the five-day guardrail (`slice-five-days`) still reads The Foundry column.`

In `src/lab/ledger.test.ts`, add a test rendered under `{ ...LAB_FACTORS }` that headers include `The Rail Depot` before `Finish`, and one under `PLAY_FACTORS` that they do not.

- [ ] **Step 9: Pin the Part 2 sim harness to Part 3 off**

In `src/lab/fresh-part2.harness.ts`, define `const PART2_FACTORS = { ...LAB_FACTORS, [SLICE_2_PART_3_OFF]: 1 }` and run the harness under it, so its four sim shards still assert the Research Lab roof. If any other test asserts `runDone` on the four-building mountain, pin the same map there.

- [ ] **Step 10: Run the touched tests**

Run: `npx vitest run src/lab/part3-lab.test.ts src/lab/measures.test.ts src/lab/ledger.test.ts`
Expected: PASS.

- [ ] **Step 11: Commit**

```bash
git add src/lab/run.ts src/lab/measure.ts src/lab/sittings.ts src/lab/tournament.ts \
  src/lab/measures/railDepotDays.ts src/lab/measures.test.ts src/lab/ledger.ts \
  src/lab/ledger.test.ts src/lab/fresh-part2.harness.ts src/lab/part3-lab.test.ts
git commit -m "M17-18: play Slice 2 Part 3 in the strategy lab, report the Rail Depot day"
```

---

### Task 2: `casual-assign`, the assignment habit and `assignPlan`

**Files:**

- Modify: `src/lab/policy.ts:49-62, 162-170` (`FreshHabits`, `isFresh`)
- Modify: `src/lab/plain.ts:12-25, 43-57` (`FreshSpec`, `freshPolicy`)
- Create: `src/lab/fresh-policies/casual-assign.ts`
- Modify: `src/lab/fresh-dad.ts` (`settlePlan`, `assignPlan`, imports, `mineKey`)
- Modify: any test literal that builds `FreshHabits` (`src/lab/part2-lab.test.ts`, `fresh-dad*.test.ts`)
- Test: `src/lab/part3-lab.test.ts`

**Interfaces:**

- Consumes: `assignRunVehicles`, `unassignedVehicles`, `assignedVehicleTotal`, `runSnapshots`, `slice2Part3On`; `buildingSeconds`, `secondsSooner` from `./fresh-kit`; `SOONER_SHARE` from `./targets`; `stillRequired` from `../city`.
- Produces: `FreshHabits.assignment: "even" | "starved"` (default `"even"`); policy id `casual-assign`; `assignPlan(mountain, habits): Plan` (internal to `fresh-dad.ts`).

- [ ] **Step 1: Write the failing habit/policy test**

In `src/lab/part3-lab.test.ts`:

```ts
it("discovers casual-assign as casual-2x10 with only the assignment habit changed", () => {
  const baseline = discover(POLICIES_DIR, parsePolicyExport).find(
    (p) => p.id === "casual-2x10",
  );
  const assign = discover(POLICIES_DIR, parsePolicyExport).find(
    (p) => p.id === "casual-assign",
  );
  expect(assign).toBeDefined();
  expect(assign!.fresh).toEqual({ ...baseline!.fresh, assignment: "starved" });
  expect(baseline!.fresh.assignment).toBe("even");
});
```

`POLICIES_DIR` is `path.resolve("src/lab/fresh-policies")`; import `discover` from `./registry` and `parsePolicyExport` from `./policy`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/lab/part3-lab.test.ts`
Expected: FAIL — `assign` is `undefined` / `assignment` is not a property.

- [ ] **Step 3: Add the habit**

In `src/lab/policy.ts`:

```ts
/**
 * How he hands vehicles to runs once Part 3 is on (#782): `even` leaves every
 * run in the shared pool; `starved` dedicates one vehicle to the run that
 * slows the order most, and only while that shortens the build.
 */
export type TransportAssignment = "even" | "starved";
```

Add `readonly assignment: TransportAssignment;` to `FreshHabits`; validate `value.assignment === "even" || value.assignment === "starved"` in `isFresh`. In `src/lab/plain.ts`, add `readonly assignment?: TransportAssignment` to `FreshSpec` and default it to `"even"` in `freshPolicy`.

- [ ] **Step 4: Add the policy file**

`src/lab/fresh-policies/casual-assign.ts`:

```ts
import { CASUAL_MINUTES, CASUAL_SESSIONS } from "../targets";
import { freshPolicy } from "../plain";

export default freshPolicy({
  id: "casual-assign",
  label: "Casual, dedicates a vehicle to the order's slowest run",
  kind: "casual",
  params: {
    sessionsPerDay: CASUAL_SESSIONS,
    minutesPerSession: CASUAL_MINUTES,
  },
  assignment: "starved",
});
```

- [ ] **Step 5: Write the failing `assignPlan` tests**

In `src/lab/part3-lab.test.ts`, build a `researchLabRoofMountain()` like `part2-lab.test.ts:27-88`, but at the Rail Depot era: `operational: ["lightTower","warehouse","foundry","researchLab"]`, a `railDepot` order placed (`placeOrder`), `fleet: { horseWagon: 6, truck: 4, train: 2 }`, several city runs active. Assert:

```ts
it("dedicates one vehicle to the order's slowest run only when it shortens the build", () => {
  const m = railDepotOrderMountain();
  const even = freshPlan(m, { ...habits, assignment: "even" }, 1);
  const starved = freshPlan(m, { ...habits, assignment: "starved" }, 1);
  expect(even.some((a) => a.kind === "assignRunVehicle")).toBe(false);
  const assign = starved.find((a) => a.kind === "assignRunVehicle");
  expect(assign).toBeDefined();
  const after = assignApply(m, starved);
  expect(buildingSeconds(after)).toBeLessThan(buildingSeconds(m));
});
```

Plus: no assignment when `unassignedVehicles(m) === 0`; no assignment when the only active run is transport-irrelevant; a second `freshPlan` after applying `starved` has no `assignRunVehicle` (no loop). `assignApply` is `plan.reduce(applyAction, ...)` under `withFactors(LAB_FACTORS, ...)`.

- [ ] **Step 6: Run it to verify it fails**

Run: `npx vitest run src/lab/part3-lab.test.ts`
Expected: FAIL — no `assignRunVehicle` in the plan.

- [ ] **Step 7: Implement `assignPlan` and call it from `settlePlan`**

In `src/lab/fresh-dad.ts`:

```ts
/**
 * Free transport move from Part 3 (#782): the starved dad dedicates one
 * vehicle to the run that slows the order most, and only when weighing the
 * assignment with the same `buildingSeconds` the other buys use says it
 * shortens the build. One dedication at a time keeps it a few taps, not a
 * chore.
 */
function assignPlan(mountain: Mountain, habits: FreshHabits): Plan {
  if (habits.assignment !== "starved" || !slice2Part3On()) {
    return [];
  }
  if (assignedVehicleTotal(mountain.assignedRuns) > 0) {
    return [];
  }
  if (unassignedVehicles(mountain) === 0) {
    return [];
  }
  const before = buildingSeconds(mountain);
  let best: { run: RunId; sooner: number } | undefined;
  for (const snap of runSnapshots(mountain)) {
    if (!snap.open || !snap.active || !servesOrder(mountain, snap.id)) {
      continue;
    }
    const sooner = secondsSooner(
      before,
      buildingSeconds(assignRunVehicles(mountain, snap.id, 1)),
    );
    if (sooner > SOONER_SHARE && (best === undefined || sooner > best.sooner)) {
      best = { run: snap.id, sooner };
    }
  }
  return best === undefined
    ? []
    : [{ kind: "assignRunVehicle", run: best.run, count: 1 }];
}
```

`servesOrder` returns true for `stockToCity:<good>` while `project.kind === "delivering"` and `stillRequired(project.site)[good] > 0`, and for `stockToResearch:<good>` while `research.active` still requires that good; false otherwise. Call `assignPlan` in `settlePlan` after `levelMoves` and before the mover/rebalance block: `const assigned = assignPlan(mountain, habits); if (assigned.length > 0) return assigned;`.

Add `mountain.assignedRuns` to `mineKey`'s JSON array so the dad re-weighs after an assignment.

- [ ] **Step 8: Update every `FreshHabits` literal**

Add `assignment: "even"` to the habit factories in `src/lab/part2-lab.test.ts` and any `fresh-dad*.test.ts` literal; `freshPolicy` fills it for real policies.

- [ ] **Step 9: Run the touched tests**

Run: `npx vitest run src/lab/part3-lab.test.ts src/lab/policy.test.ts src/lab/fresh-dad.test.ts src/lab/fresh-dad-part-two.test.ts src/lab/part2-lab.test.ts`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add src/lab/policy.ts src/lab/plain.ts src/lab/fresh-policies/casual-assign.ts \
  src/lab/fresh-dad.ts src/lab/part3-lab.test.ts src/lab/part2-lab.test.ts src/lab/fresh-dad*.test.ts
git commit -m "M17-18: add the starved-run assignment habit and casual-assign player"
```

---

### Task 3: The chore measure (`assignMoves`)

**Files:**

- Modify: `src/lab/sittings.ts` (`SittingEvent.assignTaps?`, `Observation`, `Current`, `played`, `close`, `observe`)
- Modify: `src/lab/fresh-view.ts` (`assignTaps(before, after)`)
- Modify: `src/lab/tournament.ts:280-300` (feed the counter)
- Create: `src/lab/measures/assignMoves.ts`
- Modify: `src/lab/measures.test.ts`
- Test: `src/lab/sittings.test.ts`, `src/lab/fresh-view.test.ts`

**Interfaces:**

- Consumes: `assignedRuns`, `RUN_ORDER` from `src/transport.ts`.
- Produces: `SittingEvent.assignTaps?: number`; `assignTaps(before, after): number | undefined`; measure id `assignMoves`.

- [ ] **Step 1: Write the failing diff test**

In `src/lab/fresh-view.test.ts`:

```ts
it("counts taps that set the transport assignments", () => {
  const before = createMountain();
  const after = {
    ...before,
    assignedRuns: { stockToCity: undefined, "stockToCity:parts": 1 },
  };
  expect(assignTaps(before, after)).toBe(1);
  const back = { ...after, assignedRuns: {} };
  expect(assignTaps(after, back)).toBe(1);
  expect(assignTaps(before, before)).toBe(0);
});
```

(Use a real `RunId` key; the snippet above illustrates the count.)

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/lab/fresh-view.test.ts -t "transport assignments"`
Expected: FAIL — `assignTaps` is not exported.

- [ ] **Step 3: Implement `assignTaps` and the sitting counter**

In `src/lab/fresh-view.ts`, mirror `shareTaps`: return `undefined` when `!slice2Part3On()`, else sum `Math.abs((after.assignedRuns[id] ?? 0) - (before.assignedRuns[id] ?? 0))` over `RUN_ORDER` — one tap per vehicle moved, matching the `−`/`+` keys.

In `src/lab/sittings.ts`, add `assignTaps?: number` to `SittingEvent` and `Observation`, a `Current.assignTaps` field initialized `undefined`, accumulation in `played`, and emission in `close` exactly like `shareTaps`.

In `src/lab/tournament.ts`, pass `assignTaps: before === undefined ? undefined : assignTaps(before, world.mountain)` beside `shareTaps`.

- [ ] **Step 4: Add the measure**

`src/lab/measures/assignMoves.ts`, modelled on `shareMoves.ts`:

```ts
import { defineMeasure } from "../measure";
import { sittingsOf } from "../sittings";
import { mean } from "../stats";

/** #782, report-only (spec, "A chore in Part 1 or Part 3"). NaN when Part 3 is off. */
export default defineMeasure({
  id: "assignMoves",
  label: "Taps that set the transport assignments",
  unit: "taps a sitting",
  why: "Setting which run gets a dedicated vehicle is a few taps now and then, never a chore every sitting.",
  aggregate: (samples) => {
    const taps = sittingsOf(samples).flatMap((event) =>
      event.assignTaps === undefined ? [] : [event.assignTaps],
    );
    return taps.length === 0 ? Number.NaN : mean(taps);
  },
});
```

Add `assignMoves` to `src/lab/measures.test.ts`'s sorted id list; add a one-line `why` case and a fixture asserting the mean (e.g. `[0, 2]` → `1`).

- [ ] **Step 5: Run the touched tests**

Run: `npx vitest run src/lab/fresh-view.test.ts src/lab/sittings.test.ts src/lab/measures.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lab/sittings.ts src/lab/fresh-view.ts src/lab/tournament.ts \
  src/lab/measures/assignMoves.ts src/lab/measures.test.ts src/lab/sittings.test.ts
git commit -m "M17-18: measure the taps that set transport assignments"
```

---

### Task 4: Run the lab, prove assignment pays, and tune Rail Depot & Trains

**Files:**

- Modify (only if the evidence says so): `src/city.ts:134-159` (Rail Depot steps), `src/transport.ts:168-180, 252-280` (Train price/growth/carries), `src/lab/fresh-dad.ts` (weighing path)
- Evidence: `reports/strategy-lab.md`, `reports/strategy-lab.json`, `reports/lab-log/*.ndjson` (gitignored; quote the numbers in the commit/PR body)

**Interfaces:**

- Consumes: everything from Tasks 1–3.
- Produces: final Rail Depot/Train numbers (agent rulings) and the recorded comparison `casual-2x10` (even) vs `casual-assign` (starved).

- [ ] **Step 1: First full lab run**

Run: `npm run lab -- --ci --no-log`
Expected: `reports/strategy-lab.md` has a `The Rail Depot` row/column in the ledger section, and every policy reaches it. Record in a scratch note: each policy's finish day, Rail Depot day, and `assignMoves`.

- [ ] **Step 2: Compare assignment vs even-share**

Read the `casual-2x10` and `casual-assign` rows from `reports/strategy-lab.json` (same seeds). Record: finish day, Rail Depot day, `assignMoves`, dead/weak stretches. The claim to prove is "casual-assign reaches the Rail Depot no later than casual-2x10, and `assignMoves` stays well under one tap per sitting". If `casual-assign` is slower, inspect its NDJSON log before changing anything (lab rule: replay before explaining) and fix the heuristic — likely candidates: release a dedication when its run is inactive for the step, or weigh the two slowest goods only. Re-run and re-record.

- [ ] **Step 3: Check whether trains are bought**

```bash
grep -h '"actionId":"buyVehicle:train"' reports/lab-log/*.ndjson | wc -l
```

Expected: trains are bought by at least the non-mover types that reach the Rail Depot. If none, that is a #757-style kink: extend `slice2TransportRaises` (`src/lab/fresh-dad.ts:213-246`) to weigh multi-good vehicles with `weighed`/`planPrice` instead of its stone-only filter, or lower the Train's `firstCost`/`growth` within the levers. Rerun Steps 1–3.

- [ ] **Step 4: Tune the Rail Depot and Trains within the levers**

Use `npm run lab:compare -- --base <before-dir> --head reports` between runs. Rulings to decide and record:

- Rail Depot step costs (`src/city.ts`): the final building should be a real arc, not a wall — compare its finish day with The Research Lab's.
- Train `firstCost` (cutStone + glass), `growth`, `carries` (`src/transport.ts`): trains should pay back at their era, and a `2×` truck capacity target is the starting point.

Do not tune toward a finish day (lab rule); the only pacing bound is `slice-five-days` on the Foundry, which must stay ≥ 5 for every type.

- [ ] **Step 5: Strict lab across every player type**

Run: `LAB_STRICT=1 npm run lab -- --ci`
Expected: every non-report-only check passes (only `slice-five-days` today); no dead stretch longer than 2 h in `## Dead stretches`; `assignMoves` is a small fraction of a tap per sitting for `casual-assign`.

- [ ] **Step 6: Hot-path timing**

Run on `main` (`git stash`/`git switch` or a second checkout) and on this branch:

```bash
time npm run lab -- --seeds 1 --policy casual-2x10
```

Expected: within about 20% of `main`. If slower, profile with `node --cpu-prof` and restrict `assignPlan`'s candidate set before shipping (`.agents/rules/lab.md`).

- [ ] **Step 7: Commit the tuned numbers**

```bash
git add src/city.ts src/transport.ts src/lab/fresh-dad.ts
git commit -m "M17-18: tune the Rail Depot and Trains from the Part 3 lab"
```

The commit body lists the before/after numbers and each ruling.

---

### Task 5: The pacing ledger, docs, and the full gate

**Files:**

- Modify: `docs/pacing-ledger.md` (via `npm run lab:ledger`)
- Modify: `docs/ARCHITECTURE.md` (the lab section: `LAB_FACTORS` one part ahead, `casual-assign`, `railDepotDays`/`assignMoves`)
- Modify: `docs/DESIGN.md` only if Task 4 changed the documented Part 3 numbers
- Modify: `tools/strategy-lab.sim.test.ts` (pin the final finish day and the `The Rail Depot` header)
- Test: `tools/strategy-lab.sim.test.ts`, `src/lab/part3-lab.test.ts`

**Interfaces:**

- Consumes: the final numbers from Task 4.
- Produces: a committed ledger and docs that match the lab.

- [ ] **Step 1: Rewrite the ledger**

Run: `npm run lab:ledger`
Expected: `docs/pacing-ledger.md` gains a `The Rail Depot` column, `Finish` moves to the Rail Depot day, and the intro matches Task 1's text. Diff it; every changed row is explainable by Task 4.

- [ ] **Step 2: Pin the sim test to the final ledger**

In `tools/strategy-lab.sim.test.ts`, assert the header includes `The Rail Depot` and the `casual-2x10` seed-1 finish day equals the ledger's value (the test's timeout stays in its describe options). Run it:

Run: `npx vitest run tools/strategy-lab.sim.test.ts`
Expected: PASS.

- [ ] **Step 3: Update the docs**

In `docs/ARCHITECTURE.md`, extend the strategy-lab paragraph: `LAB_FACTORS` plays Slice 2 Part 3 one part ahead of `PLAY_FACTORS` (#782, #786), `casual-assign` dedicates one vehicle via `assignPlan` and `buildingSeconds`, and the report gains `railDepotDays` + `assignMoves` (report-only). If Task 4 moved the Rail Depot/Train numbers, update the matching `docs/DESIGN.md` line.

- [ ] **Step 4: Run the fast gate**

Run: `npm run gate -- fast`
Expected: PASS (typecheck, lint, format, functions, related tests).

- [ ] **Step 5: Run the final full gate on the final commit**

Run: `npm run gate -- full`
Expected: every step green, including the strict lab and the ledger check. Fix FAIL lines from `.gate/logs/<step>.log`, not by loosening a check.

- [ ] **Step 6: Commit and push**

```bash
git add docs/pacing-ledger.md docs/ARCHITECTURE.md docs/DESIGN.md tools/strategy-lab.sim.test.ts
git commit -m "M17-18: record the Part 3 pace in the ledger and docs"
git push
```

- [ ] **Step 7: Ship with `ship-sitting`**

Open the PR after the fast gate (`Fixes #782`); put the Task 4 comparison, the tuned numbers, the rulings, and the timing in the PR body. Resolve every Claude review thread on the fast gate, then run `npm run gate -- full` and `npm run gate -- signoff` once on the final commit, and squash-merge.

---

## Self-Review

- **Spec coverage:** Part 3 sliver 12 asks for (a) an assignment policy on starved runs vs even-share, (b) proof it pays without being a chore, (c) Rail Depot & Trains tuned, (d) `slice-five-days` checked, (e) the pacing ledger updated. Tasks 2–3 build (a)/(b); Task 4 proves and tunes (b)/(c)/(d); Task 5 records (e). Task 1 makes the lab play Part 3 at all.
- **Step scan:** each test step names the assertion; each code step names the file, signature, and the value; the tuning task is evidence-driven with named levers and the no-guardrail constraint.
- **Type consistency:** `assignment`, `railDepotDay`, `assignTaps`, `assignMoves`, `railDepotDays` are spelled the same in every task; `assignPlan` returns `Plan` and only emits `{ kind: "assignRunVehicle", run, count }`.
- **Review Focus mapped:** empty-source dedication → Task 2 Step 5 (active-only) + Task 4 Step 2; churn → Task 2 Step 5 (second plan empty) + Task 3 `assignMoves`; Part 2 tests under Part 3 → Task 1 Step 9; invalid `assignedRuns` → reused `assignRunVehicles` + existing Part 1 validation; trains never bought → Task 4 Step 3. No uncovered line remains.
- **Proportion:** five tasks; the only exploratory task is Task 4, which is the lab's purpose.
