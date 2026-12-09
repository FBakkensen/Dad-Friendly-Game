# Issue #821 Plan: Fix Late Wagon Rut and Unlock Train Adoption (Approach 1)

**Issue:** `#821` (_"Part 3 lab finding: no player buys a Train (late wagon rut)"_, parent `#763`)
**Approved approach:** Approach 1 — fix the three strategy-lab planner bugs first, measure all 12 player types, and tune only `SLICE_2_VEHICLES` prices/growth rates if still needed. Keep approved capacities (`18/s`, `200/s`, `800/s`), vehicle unlocks, vehicle price goods, UI copy, art, `src/lab/targets.ts` guardrails, and `SAVE_VERSION = 11` untouched.

## Root Causes Diagnosed on `origin/main` (`3c190e9`)

1. **Pre-Light-Tower wagon spree (`src/lab/fresh-dad.ts`, `raisePlan`):** `raisePlan` buys `bestRaise` without checking `best.cost / best.gain < buildingSeconds(asDelivering(mountain, habits))` when a building is ordered, causing a multi-wagon burst before The Light Tower even finishes and leaving mid-game with excess horse wagons and drivers.
2. **Zero-cost spare goods in `weighed` and `levelRaise` (`src/lab/fresh-kit.ts`, `src/lab/fresh-levels.ts`, `src/lab/fresh-dad.ts`):** Calling `earnSeconds` subtracts `mountain.stock[good]` whenever a good is not in `goodsAhead(mountain)`. During Warehouse/Foundry, `stones` is spare, so 1.3M–32.8M stone horse wagons score `earn = 0.0s` (`#34 -> #50`) and burn permanent drivers; during Rail Depot, `brick` is spare, so `0.0s`-cost brick Trucks crush Trains (`cutStone + glass`) on `worth`. Replacing `earnSeconds` with `productionEarnSeconds` charges full `line.amount / rate` whenever steady income exists (`rate > RATE_DUST`) and falls back to stock coverage (`0` if `stock >= amount`, `Infinity` if short) only when `rate <= RATE_DUST` (so Factory zero-net-brick states and `casual-whole` never stall).
3. **`bestVehicle` divide-by-zero (`src/lab/fresh-dad.ts`):** When `earn === 0`, `gain / earn` yields `Infinity` for every affordable spare-good vehicle, and strict `>` lets `horseWagon` win by array order (`VEHICLE_IDS`). Using `productionEarnSeconds` with `Math.max(1, earn)` and a larger-`gain` tie-break fixes the ranking.

## Plan

1. **TDD unit tests (`src/economy/valuation.test.ts`, `src/lab/fresh-dad.test.ts`, `src/lab/part3-lab.test.ts`):**
   - `productionEarnSeconds` charges full production time for produced spare goods and falls back to stock cover when `rate <= RATE_DUST`.
   - `raisePlan` skips raises whose `cost / gain >= buildingSeconds(asDelivering(...))` while ordered, resuming instead if on hold.
   - `bestVehicle` / `freshPlan` and `weighed` rank vehicles and price spare-stone wagons with `productionEarnSeconds` rather than zero-cost spare stock.
2. **Implement planner fixes (`src/economy/valuation.ts`, `src/lab/fresh-kit.ts`, `src/lab/fresh-levels.ts`, `src/lab/fresh-dad.ts`):**
   - Add `productionEarnSeconds` in `src/economy/valuation.ts` (preserving `earnSeconds` and `priceEarnSeconds`).
   - Switch `weighed`, `levelRaise`, `bestVehicle`, and `crystalBootstrapWeighed` to `productionEarnSeconds`.
   - Guard `raisePlan` with the payback vs. `buildingSeconds(asDelivering(...))` check when ordered, and fix `bestVehicle` denom/tie-break.
3. **Measure across all 12 policies & tune `SLICE_2_VEHICLES` if needed (`src/transport.ts`, affected unit tests, `docs/DESIGN.md`):**
   - Probe all 12 policies on seed 1 (`slice-five-days` checked on every policy including `marathon`).
   - If non-mover types still buy 0 Trains or over-buy late Trucks, tune only `SLICE_2_VEHICLES` growth rates / Train first price (never capacities/goods/unlocks/guardrails).
   - Add permanent regression assertions for Train adoption and bounded horse wagons.
4. **Update ledger, sim tests & verify (`docs/pacing-ledger.md`, `tools/strategy-lab.sim.test.ts`, `src/lab/tournament.sim.test.ts`):**
   - Run `LAB_STRICT=1 npm run lab:ledger`, update pinned expectations, verify hot-path timing, run `npm run gate -- fast`, visual/play checks (if `src/transport.ts` changed), pre-PR subagent review, open PR, resolve all `claude-review` threads on `gate -- fast`, then run `npm run gate -- full` once and `npm run gate -- signoff` before squash-merging.

## Rulings

- **Pithead priority (`#821`, Flemming 8 Dec 2026, Option A):** Implemented in `src/transport.ts` (`resolvePitheadPass`, `proposeIntBudgetedPass`, `resolvePitheadRatePass`, `proposeRateBudgetedPass`) and `src/slice2-flow.ts` (`splitLevelStretchPithead` / `moveStretchPithead`). On each open pithead (`Topsoil`, `Granite`, `Crystal`), that level's Refinery feed (`Kilns`, `Saws`, `Glassworks`) draws up to its allocated transport capacity before unassigned `Mine → Stockyard` raw Stone overflow, while explicitly dedicated `Mine → Stockyard` vehicles draw before unassigned Refinery runs (and dedicated Stone vs. dedicated Refinery split proportionally). All 8-hour live-vs-offline parity tests pass within 1%.
- **Held-good vs. shortfall valuation (`productionEarnSeconds` in `src/economy/valuation.ts`):** Split via `goodProductionRate` + `goodEarnSeconds`. Held stock (`min(amount, stock)`) is priced at gross production rate (`Math.max(gross.stones, grossRockThroughput(mountain))` for `stones`) and any shortfall above `stock` is priced at steady `net` income (`Infinity` if `short > 0 && net <= RATE_DUST`; `0` held fallback only when both `net` and `gross` are zero so zero-net-brick Factory states and `casual-whole` never stall). Prevents Foundry/Research Lab paralysis when Refinery makers consume almost all raw rock or intermediates.
- **`SLICE_2_VEHICLES` tuning (`src/transport.ts`):** `horseWagon.growth: 1.26 -> 1.40` (first cost `500` stones, `18/s` kept), `truck.growth: 1.18 -> 1.65` (first cost `100K` brick, `200/s` kept), `train.price: 2_000_000 cutStone + 500_000 glass -> 400_000 cutStone + 100_000 glass` (`×1.18`, `800/s` kept). All approved capacities (`18/s`, `200/s`, `800/s`), vehicle unlocks, vehicle price goods, UI copy, art, `src/lab/targets.ts` guardrails, and `SAVE_VERSION = 11` remain untouched.
- **Measurement across 12 player types × 3 seeds (`LAB_STRICT=1 npm run lab:ledger`):** All 36 runs pass `slice-five-days >= 5.0` (Foundry range `14.00–22.00`), horse wagons drop from `~50w` to `28w–35w`, 7 non-mover finishing types buy `1–4` Trains (20/36 runs total), `casual-assign` beats `casual-2x10` by 4 days (`41.00` vs `45.00`), and zero wagons are bought after Trains open on `casual-2x10`, `casual-even`, `checkin-4x2`, `checker-6x3`, and `marathon` (`1` on `casual-assign`, `3` on `evening-1x20` for local transport demand).
- **Non-Train-buying types accounted for (`#821` Done criterion):**
  - `five-min-a-day` (`moves: "once"`, extreme, finishes day `55.00`, `33w/8t/0tr`): sits on 24-hour away gaps, finishes `heavyCouplings` by day `45`, and holds `2,194–3,071.6/s` carry vs `1,120–1,520/s` mine rock (`limit: "good"`, production-gated so an extra Train saves zero building seconds).
  - `casual-whole` (`31w/9t/0tr`) & `casual-no-hold` (`35w/5t/0tr`): never reach The Rail Depot within the 65-day horizon (`—`), so Train buying after the depot opens is untested for those two types.
  - `casual-mover` & `optimizer` (`34w/9t/0tr`, day `46.00`): mover types (`moves: "idle"`), outside the non-mover criterion; both redistribute drivers/builders rather than buying late Trains.
- **`lab.md` timing comparison (`casual-2x10` seed 1, single worker):** `origin/main` (`3c190e9`, day `37.50`) `113.3s` (`REAL=113.656s`) vs branch (`d1afbe7`, day `45.00`, 20% longer run) `142.0s` (`REAL=142.274s`, matches `docs/pacing-ledger.md` bit-for-bit: `45.00 | 9b68b01d`).
- **Untuned seed-1 baseline (planner fixes + Option A, BEFORE `SLICE_2_VEHICLES` tuning: `horseWagon ×1.26`, `truck ×1.18`, `train 2M cutStone + 500K glass`):** `11/12` player types still bought `0` Trains (`10–17` cheap Trucks undercut `2M + 500K` Trains, and `casual-assign` finished slower at `50.50` than `casual-2x10`'s `35.00`), proving curve tuning was needed to unlock Trains and reward assignment.

| Policy                       | Untuned Seed 1 (`1.26 / 1.18 / 2M+500K`) | Untuned Fleet     | `#821` Tuned Foundry | `#821` Tuned Lab | `#821` Tuned Rail Depot | `#821` Tuned Final Fleet                         |
| ---------------------------- | ---------------------------------------- | ----------------- | -------------------- | ---------------- | ----------------------- | ------------------------------------------------ |
| `casual-2x10`                | `35.00` (F `12.50`, L `17.50`)           | `36w / 14t / 0tr` | `16.00`              | `23.50`          | `45.00`                 | `32w / 8t / 1tr` (first Train d=32.50, 0w after) |
| `casual-assign`              | `50.50` (F `13.50`, L `21.50`)           | `36w / 10t / 0tr` | `16.50`              | `22.00`          | `41.00`                 | `33w / 8t / 1tr` (first Train d=27.50, 1w after) |
| `casual-even`                | `33.00` (F `12.50`, L `19.50`)           | `34w / 17t / 1tr` | `16.00`              | `22.50`          | `37.00`                 | `33w / 9t / 4tr` (first Train d=26.50, 0w after) |
| `checkin-4x2`                | `41.77` (F `11.47`, L `18.45`)           | `37w / 11t / 0tr` | `14.96–16.26`        | `21.44–24.23`    | `39.28–53.34`           | `28–34w / 7–9t / 1tr` (all 3 seeds, 0w after)    |
| `checker-6x3`                | `38.09` (F `10.47`, L `17.29`)           | `37w / 12t / 0tr` | `16.49–16.99`        | `23.19–24.65`    | `44.40–47.94`           | `29–33w / 8–9t / 0–2tr` (0w after)               |
| `evening-1x20`               | `39.00` (F `15.00`, L `23.00`)           | `37w / 13t / 0tr` | `19.00`              | `26.00`          | `46.00`                 | `32w / 8t / 2tr` (first Train d=35.00, 3w after) |
| `marathon`                   | `33.00` (F `11.00`, L `17.00`)           | `37w / 12t / 0tr` | `14.00`              | `21.00`          | `49.00`                 | `32w / 8t / 1tr` (first Train d=29.00, 0w after) |
| `casual-mover` / `optimizer` | `39.00` (F `14.00`, L `21.50`)           | `35w / 13t / 0tr` | `15.00`              | `23.00`          | `46.00`                 | `34w / 9t / 0tr` (mover types)                   |
| `five-min-a-day`             | `42.00` (F `16.00`, L `24.00`)           | `36w / 11t / 0tr` | `22.00`              | `30.00`          | `55.00`                 | `33w / 8t / 0tr` (production-gated after d=45)   |
| `casual-whole`               | `—` (F `15.00`, L `24.00`)               | `36w / 17t / 0tr` | `19.00`              | `29.00`          | `—`                     | `31w / 9t / 0tr` (untested past d=65)            |
| `casual-no-hold`             | `38.50` (F `17.00`, L `23.50`)           | `38w / 13t / 0tr` | `22.00`              | `33.00`          | `—`                     | `35w / 5t / 0tr` (untested past d=65)            |
