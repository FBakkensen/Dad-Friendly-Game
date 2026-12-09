// Long economy sims: the sim project (npm run gate -- full), not the fast tier (#813).
import { describe, expect, it } from "vitest";
import { holdOrder, placeOrder } from "./city";
import { withFactors } from "./economy/factors";
import { sinkShaft } from "./mine-levels";
import type { Mountain } from "./mountain";
import {
  PART_THREE_OFF,
  PART_TWO_OFF,
  SLICE_2_PART_1_OFF,
  SLICE_2_PART_2_OFF,
  SLICE_2_PART_3_OFF,
} from "./part-switch";
import { levels } from "./part-three.harness";
import { researchPrice, startResearch } from "./research";
import { accrueSlice2Live, accrueSlice2Stretches } from "./slice2-flow";
import { EMPTY_STOCK, priceAmount } from "./stock";
import { stockpileRoom } from "./stockyard";

const SLICE_2_PART_3_FACTORS = {
  [PART_TWO_OFF]: 0,
  [PART_THREE_OFF]: 0,
  [SLICE_2_PART_1_OFF]: 0,
  [SLICE_2_PART_2_OFF]: 0,
  [SLICE_2_PART_3_OFF]: 0,
} as const;

const slice2Part3 = <T>(body: () => T): T =>
  withFactors(SLICE_2_PART_3_FACTORS, body);

const HOUR = 3_600 * 1_000;
const EIGHT_HOURS = 8 * HOUR;

function assertWithinPercent(
  a: number,
  b: number,
  maxPct: number,
  label: string,
): void {
  const denom = Math.max(1, Math.abs(a), Math.abs(b));
  const pct = (Math.abs(a - b) / denom) * 100;
  expect(
    pct,
    `${label}: live=${String(a)}, away=${String(b)}, diff=${pct.toFixed(3)}%`,
  ).toBeLessThanOrEqual(maxPct);
}

function part3BaseMountain(): Mountain {
  const base = levels({
    sunk: true,
    operational: [
      "lightTower",
      "warehouse",
      "foundry",
      "researchLab",
      "railDepot",
    ],
    topsoil: 4,
    granite: 4,
    hoisting: 8,
    hoists: 8,
    driving: 20,
    fleet: { horseWagon: 6, truck: 6, train: 2 },
  });
  const rich: Mountain = {
    ...base,
    owned: {
      ...base.owned,
      helper: 320,
      cart: 12,
      drill: 8,
      borer: 3,
      hoist: 8,
      machine: 0,
    },
    stock: {
      ...EMPTY_STOCK,
      stones: 100_000_000,
      brick: 100_000_000,
      cutStone: 100_000_000,
      glass: 50_000_000,
      parts: 40_000_000,
    },
  };
  const sunk = slice2Part3(() => sinkShaft(rich, "crystal"));
  return {
    ...sunk,
    mineLevels: {
      granite: {
        machines: { cart: 4, drill: 3, borer: 1, train: 0 },
        piles: { face: 0, shaft: 0, saw: 0 },
      },
      crystal: {
        machines: { cart: 3, drill: 2, borer: 1, train: 0 },
        piles: { face: 0, shaft: 0, saw: 0 },
      },
    },
    cages: {
      assigned: { topsoil: 2, granite: 3, crystal: 3 },
      trips: {},
    },
    makers: {
      kiln: 4,
      saw: 3,
      glassworks: 2,
      partsPress: 2,
      precisionAssembly: 1,
    },
    jobs: {
      drilling: 6,
      haulage: 6,
      graniteDrilling: 6,
      graniteHaulage: 6,
      crystalDrilling: 6,
      crystalHaulage: 6,
      hoisting: 8,
      kilns: 4,
      saws: 3,
      glassworks: 4,
      partsPress: 4,
      precisionAssembly: 3,
      driving: 24,
      building: 12,
    },
    pithead: { topsoil: 400, granite: 400, crystal: 400 },
    makerBuffers: {
      kiln: { topsoilRock: 100 },
      saw: { graniteRock: 100 },
      glassworks: { crystalRock: 100, stones: 100 },
      partsPress: { brick: 100, cutStone: 100 },
      precisionAssembly: { brick: 100, cutStone: 100, glass: 100 },
    },
    factoryOutput: { parts: 0 },
  };
}

describe("8-hour live vs. offline parity under Part 3 manual assignment & Trains (#781)", () => {
  it("matches within 1% over 8 hours with Trains dedicated to Factory/City runs and shared Trucks/Wagons", () => {
    slice2Part3(() => {
      // Order Rail Depot so stockToCity:parts is open while Trains are unlocked on a mixed run set:
      // Give operational up to researchLab to placeOrder(railDepot), then keep operational with railDepot
      // so trains remain active while City parts deliveries run.
      const base = part3BaseMountain();
      const ordered = placeOrder({
        ...base,
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      });
      const m: Mountain = {
        ...ordered,
        operational: [
          "lightTower",
          "warehouse",
          "foundry",
          "researchLab",
          "railDepot",
        ],
        fleet: { horseWagon: 6, truck: 2, train: 2 },
        jobs: { ...ordered.jobs, driving: 10, building: 10 },
        stock: {
          stones: 50_000,
          brick: 500_000,
          cutStone: 500_000,
          glass: 200_000,
          parts: 400_000,
        },
        assignedRuns: {
          stockToFactoryBrick: 1,
          "stockToCity:parts": 1,
        },
      };

      const live = accrueSlice2Live(m, 0, EIGHT_HOURS, 1);
      const away = accrueSlice2Stretches(m, 0, EIGHT_HOURS, 1);

      expect(live.mountain.project.kind).toBe("delivering");
      expect(away.mountain.project.kind).toBe("delivering");
      if (
        live.mountain.project.kind === "delivering" &&
        away.mountain.project.kind === "delivering"
      ) {
        expect(live.mountain.project.site.arrived.parts).toBeGreaterThan(
          100_000,
        );
        assertWithinPercent(
          live.mountain.project.site.arrived.parts,
          away.mountain.project.site.arrived.parts,
          1,
          "city arrived parts",
        );
        assertWithinPercent(
          live.mountain.project.site.arrived.cutStone,
          away.mountain.project.site.arrived.cutStone,
          1,
          "city arrived cutStone",
        );
        assertWithinPercent(
          live.mountain.project.site.arrived.glass,
          away.mountain.project.site.arrived.glass,
          1,
          "city arrived glass",
        );
      }

      assertWithinPercent(
        live.gained.parts ?? 0,
        away.gained.parts ?? 0,
        1,
        "parts gained",
      );
      assertWithinPercent(
        live.gained.glass ?? 0,
        away.gained.glass ?? 0,
        1,
        "glass gained",
      );
      assertWithinPercent(
        live.gained.brick ?? 0,
        away.gained.brick ?? 0,
        1,
        "brick gained",
      );
      assertWithinPercent(
        live.mountain.stock.stones,
        away.mountain.stock.stones,
        1,
        "stock stones",
      );
    });
  }, 60_000);

  it("matches within 1% over 8 hours when dedicated Trucks stand idle on an onHold City order and a full stockpile", () => {
    slice2Part3(() => {
      const base = part3BaseMountain();
      const ordered = placeOrder({
        ...base,
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      });
      const held = holdOrder(ordered);
      const stoneCap = stockpileRoom(held, "stones");
      const m: Mountain = {
        ...held,
        operational: [
          "lightTower",
          "warehouse",
          "foundry",
          "researchLab",
          "railDepot",
        ],
        fleet: { horseWagon: 6, truck: 6, train: 0 },
        jobs: { ...held.jobs, driving: 12, building: 0 },
        stock: {
          stones: stoneCap,
          brick: 10_000,
          cutStone: 10_000,
          glass: 2_000,
          parts: 0,
        },
        assignedRuns: {
          // 2 trucks idle on an onHold City run
          "stockToCity:parts": 2,
          // 2 trucks dedicated to pitToStockyardStones whose stockpile is completely full
          pitToStockyardStones: 2,
        },
      };

      const live = accrueSlice2Live(m, 0, EIGHT_HOURS, 1);
      const away = accrueSlice2Stretches(m, 0, EIGHT_HOURS, 1);

      // onHold assignments stay preserved on both paths
      expect(live.mountain.assignedRuns["stockToCity:parts"]).toBe(2);
      expect(away.mountain.assignedRuns["stockToCity:parts"]).toBe(2);
      expect(live.gained.brick ?? 0).toBeGreaterThan(10_000);

      assertWithinPercent(
        live.gained.brick ?? 0,
        away.gained.brick ?? 0,
        1,
        "brick gained with idle dedicated runs",
      );
      assertWithinPercent(
        live.gained.cutStone ?? 0,
        away.gained.cutStone ?? 0,
        1,
        "cutStone gained with idle dedicated runs",
      );
      assertWithinPercent(
        live.gained.glass ?? 0,
        away.gained.glass ?? 0,
        1,
        "glass gained with idle dedicated runs",
      );
      assertWithinPercent(
        live.gained.parts ?? 0,
        away.gained.parts ?? 0,
        1,
        "parts gained with idle dedicated runs",
      );
    });
  }, 60_000);

  it("matches within 1% over 8 hours when ephemeral City and Research runs finish mid-shift and free their dedicated vehicles", () => {
    slice2Part3(() => {
      const base = part3BaseMountain();
      // Place Warehouse order (step 0 requires 8M stones + 1M brick; step 1 requires 15M stones + 4M brick)
      // Pre-deliver almost all of step 0 so step 0 finishes delivery + builds into step 1 mid-shift!
      const ordered = placeOrder({
        ...base,
        operational: ["lightTower"],
      });
      const resPrice = researchPrice("heavyCouplings");
      const totalGlass = priceAmount(resPrice, "glass");
      const totalParts = priceAmount(resPrice, "parts");
      const withRes = startResearch(
        {
          ...ordered,
          operational: [
            "lightTower",
            "warehouse",
            "foundry",
            "researchLab",
            "railDepot",
          ],
        },
        "heavyCouplings",
      );

      const m: Mountain = {
        ...withRes,
        project: {
          kind: "delivering",
          site: {
            building: "warehouse",
            step: 0,
            arrived: {
              stones: 7_700_000,
              brick: 950_000,
              cutStone: 0,
              glass: 0,
              parts: 0,
            },
            onSite: {
              stones: 0,
              brick: 0,
              cutStone: 0,
              glass: 0,
              parts: 0,
            },
          },
        },
        research: {
          done: [],
          active: {
            id: "heavyCouplings",
            arrived: {
              stones: 0,
              brick: 0,
              cutStone: 0,
              glass: Math.max(0, totalGlass - 150_000),
              parts: Math.max(0, totalParts - 60_000),
            },
          },
        },
        fleet: { horseWagon: 6, truck: 6, train: 0 },
        jobs: { ...withRes.jobs, driving: 12, building: 20 },
        stock: {
          stones: 1_000_000,
          brick: 1_000_000,
          cutStone: 200_000,
          glass: 300_000,
          parts: 200_000,
        },
        assignedRuns: {
          "stockToCity:brick": 2,
          "stockToResearch:glass": 2,
          "stockToResearch:parts": 1,
        },
      };

      const live = accrueSlice2Live(m, 0, EIGHT_HOURS, 1);
      const away = accrueSlice2Stretches(m, 0, EIGHT_HOURS, 1);

      // Research finished delivering mid-shift on BOTH paths, clearing its dedicated runs
      expect(
        live.mountain.assignedRuns["stockToResearch:glass"],
      ).toBeUndefined();
      expect(
        away.mountain.assignedRuns["stockToResearch:glass"],
      ).toBeUndefined();
      expect(
        live.mountain.assignedRuns["stockToResearch:parts"],
      ).toBeUndefined();
      expect(
        away.mountain.assignedRuns["stockToResearch:parts"],
      ).toBeUndefined();

      // Warehouse advanced past step 0 on BOTH paths
      expect(live.mountain.project.kind).toBe("delivering");
      expect(away.mountain.project.kind).toBe("delivering");
      if (
        live.mountain.project.kind === "delivering" &&
        away.mountain.project.kind === "delivering"
      ) {
        expect(live.mountain.project.site.step).toBeGreaterThanOrEqual(1);
        expect(away.mountain.project.site.step).toBe(
          live.mountain.project.site.step,
        );
        assertWithinPercent(
          live.mountain.project.site.arrived.stones,
          away.mountain.project.site.arrived.stones,
          1,
          "city arrived stones after step advance",
        );
        assertWithinPercent(
          live.mountain.project.site.arrived.brick,
          away.mountain.project.site.arrived.brick,
          1,
          "city arrived brick after step advance",
        );
      }

      assertWithinPercent(
        live.gained.stones ?? 0,
        away.gained.stones ?? 0,
        1,
        "stones gained after ephemeral cleanup",
      );
      assertWithinPercent(
        live.gained.brick ?? 0,
        away.gained.brick ?? 0,
        1,
        "brick gained after ephemeral cleanup",
      );
      assertWithinPercent(
        live.gained.parts ?? 0,
        away.gained.parts ?? 0,
        1,
        "parts gained after ephemeral cleanup",
      );
    });
  }, 60_000);

  it("matches within 1% over 8 hours with dedicated pitToStockyardStones alongside Refinery runs and shared fleet (#821)", () => {
    slice2Part3(() => {
      const base = part3BaseMountain();
      const m: Mountain = {
        ...base,
        stockyard: 2,
        stock: {
          stones: 100_000,
          brick: 100_000,
          cutStone: 100_000,
          glass: 100_000,
          parts: 0,
        },
        fleet: { horseWagon: 6, truck: 2, train: 0 },
        jobs: { ...base.jobs, driving: 8 },
        pithead: { topsoil: 2_000, granite: 2_000, crystal: 2_000 },
        assignedRuns: {
          pitToStockyardStones: 1,
        },
      };

      const live = accrueSlice2Live(m, 0, EIGHT_HOURS, 1);
      const away = accrueSlice2Stretches(m, 0, EIGHT_HOURS, 1);

      expect(live.gained.brick ?? 0).toBeGreaterThan(0);
      assertWithinPercent(
        live.gained.brick ?? 0,
        away.gained.brick ?? 0,
        1,
        "brick gained with dedicated Stone + Refinery contention",
      );
      assertWithinPercent(
        live.gained.cutStone ?? 0,
        away.gained.cutStone ?? 0,
        1,
        "cutStone gained with dedicated Stone + Refinery contention",
      );
      assertWithinPercent(
        live.mountain.stock.stones,
        away.mountain.stock.stones,
        1,
        "stock stones with dedicated Stone + Refinery contention",
      );
    });
  }, 60_000);
});
