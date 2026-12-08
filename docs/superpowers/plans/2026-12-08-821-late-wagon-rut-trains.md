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
- **Measurement across 12 player types × 3 seeds (`LAB_STRICT=1 npm run lab:ledger`):** All 36 runs pass `slice-five-days >= 5.0` (Foundry range `14.00–22.00`), horse wagons drop from `~50w` to `28w–35w`, 7 major non-mover finishing types buy `1–4` Trains (20/36 runs total), `casual-assign` beats `casual-2x10` by 4 days (`41.00` vs `45.00`), and zero wagons are bought after Trains open on `casual-2x10`, `evening-1x20`, and `marathon`.

| Policy                                 | `origin/main` Finish    | `#821` Foundry    | `#821` Research Lab | `#821` Rail Depot / Finish | `#821` Final Fleet                                     |
| -------------------------------------- | ----------------------- | ----------------- | ------------------- | -------------------------- | ------------------------------------------------------ |
| `casual-2x10` (×3)                     | `37.50` (`0tr`, `~50w`) | `16.00`           | `23.50`             | `45.00`                    | `32w / 8t / 1tr` (first Train d=32.50, 0 wagons after) |
| `casual-assign` (×3)                   | —                       | `16.50`           | `22.00`             | `41.00`                    | `33w / 8t / 1tr`                                       |
| `casual-even` (×3)                     | —                       | `16.00`           | `22.50`             | `37.00`                    | `33w / 9t / 4tr`                                       |
| `checkin-4x2` (×3)                     | —                       | `14.96–16.26`     | `21.44–24.23`       | `39.28–53.34`              | `28–34w / 7–9t / 1tr` (all 3 seeds)                    |
| `checker-6x3` (×3)                     | —                       | `16.49–16.99`     | `23.19–24.65`       | `44.40–47.94`              | `29–33w / 8–9t / 0–2tr`                                |
| `evening-1x20` (×3)                    | —                       | `19.00`           | `26.00`             | `46.00`                    | `32w / 8t / 2tr` (0 wagons after Train opens)          |
| `marathon` (×3)                        | —                       | `14.00`           | `21.00`             | `49.00`                    | `32w / 8t / 1tr` (0 wagons after Train opens)          |
| `casual-mover` / `optimizer` (×3)      | —                       | `15.00`           | `23.00`             | `46.00`                    | `34w / 9t / 0tr`                                       |
| `five-min-a-day` (×3)                  | —                       | `22.00`           | `30.00`             | `55.00`                    | `33w / 8t / 0tr`                                       |
| `casual-whole` / `casual-no-hold` (×3) | `—`                     | `19.00` / `22.00` | `29.00` / `33.00`   | `—`                        | `31w / 9t / 0tr`, `35w / 5t / 0tr`                     |
