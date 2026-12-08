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

_(To be recorded after lab measurement & tuning.)_
