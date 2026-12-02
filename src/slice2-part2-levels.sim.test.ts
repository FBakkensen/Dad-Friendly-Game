// Long economy sims: the sim project (npm run gate -- full), not the fast tier (#813).
import { describe, expect, it } from "vitest";
import { assignHoists } from "./cages";
import { withFactors } from "./economy/factors";
import { sinkShaft } from "./mine-levels";
import type { Mountain } from "./mountain";
import {
  PART_THREE_OFF,
  PART_TWO_OFF,
  SLICE_2_PART_1_OFF,
  SLICE_2_PART_2_OFF,
} from "./part-switch";
import { levels } from "./part-three.harness";
import { accrueSlice2Live, accrueSlice2Stretches } from "./slice2-flow";
import { placeWorker } from "./workforce";

const SLICE_2_PART_2_FACTORS = {
  [PART_TWO_OFF]: 0,
  [PART_THREE_OFF]: 0,
  [SLICE_2_PART_1_OFF]: 0,
  [SLICE_2_PART_2_OFF]: 0,
} as const;

const slice2Part2 = <T>(body: () => T): T =>
  withFactors(SLICE_2_PART_2_FACTORS, body);

function readyForCrystal(): Mountain {
  const base = levels({
    sunk: true,
    operational: ["lightTower", "warehouse", "foundry"],
    topsoil: 4,
    granite: 4,
    hoisting: 6,
    hoists: 3,
    driving: 4,
    fleet: { horseWagon: 4, truck: 0 },
  });
  return {
    ...base,
    owned: { ...base.owned, helper: base.owned.helper + 10 },
    stock: {
      ...base.stock,
      stones: 50_000_000,
      brick: 30_000_000,
      cutStone: 20_000_000,
    },
  };
}

describe("8-hour 3-level live vs. offline parity (#770)", () => {
  it("matches live vs. offline within 1% across all 3 active levels", () => {
    slice2Part2(() => {
      const sunk = sinkShaft(readyForCrystal(), "crystal");
      const staffed = assignHoists(
        placeWorker(
          placeWorker(sunk, "crystalDrilling", 4),
          "crystalHaulage",
          4,
        ),
        "crystal",
        1,
      );
      const start: Mountain = {
        ...staffed,
        stock: { ...staffed.stock, stones: 0 },
        stockyard: 10,
      };
      const eightHoursMs = 8 * 3_600_000;
      const live = accrueSlice2Live(start, 0, eightHoursMs, 1);
      const offline = accrueSlice2Stretches(start, 0, eightHoursMs, 1);
      expect(live.mined).toBeGreaterThan(0);
      expect(offline.mined).toBeGreaterThan(0);
      const minedGap =
        Math.abs(live.mined - offline.mined) / Math.max(1, offline.mined);
      expect(minedGap).toBeLessThan(0.01);
      const liveStones = live.mountain.stock.stones;
      const offStones = offline.mountain.stock.stones;
      expect(liveStones).toBeGreaterThan(0);
      const stoneGap =
        Math.abs(liveStones - offStones) / Math.max(1, offStones);
      expect(stoneGap).toBeLessThan(0.01);
    });
  }, 60_000);

  it("matches live vs. offline within 1% under pure 3-level cyclic turn-taking (0 assigned hoists)", () => {
    slice2Part2(() => {
      const sunk = sinkShaft(readyForCrystal(), "crystal");
      const start: Mountain = {
        ...placeWorker(
          placeWorker(sunk, "crystalDrilling", 4),
          "crystalHaulage",
          4,
        ),
        stock: { ...sunk.stock, stones: 0 },
        stockyard: 10,
      };
      const eightHoursMs = 8 * 3_600_000;
      const liveTurn = accrueSlice2Live(start, 0, eightHoursMs, 1);
      const offTurn = accrueSlice2Stretches(start, 0, eightHoursMs, 1);
      expect(
        Math.abs(liveTurn.mined - offTurn.mined) / Math.max(1, offTurn.mined),
      ).toBeLessThan(0.01);
      expect(
        Math.abs(
          liveTurn.mountain.stock.stones - offTurn.mountain.stock.stones,
        ) / Math.max(1, offTurn.mountain.stock.stones),
      ).toBeLessThan(0.01);
    });
  }, 60_000);

  it("matches live vs. offline within 1% when one of 3 open levels is idle (40 s Topsoil+Crystal cycle)", () => {
    slice2Part2(() => {
      const sunk = sinkShaft(readyForCrystal(), "crystal");
      const staffed = placeWorker(
        placeWorker(sunk, "crystalDrilling", 4),
        "crystalHaulage",
        4,
      );
      const skipGranite: Mountain = {
        ...staffed,
        stock: { ...staffed.stock, stones: 0 },
        stockyard: 10,
        jobs: {
          ...staffed.jobs,
          graniteDrilling: 0,
          graniteHaulage: 0,
        },
      };
      const eightHoursMs = 8 * 3_600_000;
      const liveSkip = accrueSlice2Live(skipGranite, 0, eightHoursMs, 1);
      const offSkip = accrueSlice2Stretches(skipGranite, 0, eightHoursMs, 1);
      expect(
        Math.abs(liveSkip.mined - offSkip.mined) / Math.max(1, offSkip.mined),
      ).toBeLessThan(0.01);
    });
  }, 60_000);
});
