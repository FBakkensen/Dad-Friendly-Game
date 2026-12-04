// Long economy sims: the sim project (npm run gate -- full), not the fast tier (#813).
import { describe, expect, it } from "vitest";
import { withFactors } from "./economy/factors";
import { makerInputRoom } from "./makers";
import { sinkShaft } from "./mine-levels";
import { accrue, type Mountain } from "./mountain";
import {
  PART_THREE_OFF,
  PART_TWO_OFF,
  SLICE_2_PART_1_OFF,
  SLICE_2_PART_2_OFF,
} from "./part-switch";
import { levels } from "./part-three.harness";
import { startResearch } from "./research";
import { EMPTY_STOCK } from "./stock";

const SLICE_2_PART_2_FACTORS = {
  [PART_TWO_OFF]: 0,
  [PART_THREE_OFF]: 0,
  [SLICE_2_PART_1_OFF]: 0,
  [SLICE_2_PART_2_OFF]: 0,
} as const;

const slice2Part2 = <T>(body: () => T): T =>
  withFactors(SLICE_2_PART_2_FACTORS, body);

const HOUR = 3_600 * 1_000;

function part2Mountain(): Mountain {
  const base = levels({
    sunk: true,
    operational: ["lightTower", "warehouse", "foundry"],
    topsoil: 4,
    granite: 4,
    hoisting: 6,
    hoists: 4,
    driving: 6,
    fleet: { horseWagon: 6, truck: 2, train: 0 },
  });
  const rich: Mountain = {
    ...base,
    owned: { ...base.owned, helper: base.owned.helper + 40 },
    stock: {
      ...EMPTY_STOCK,
      stones: 100_000_000,
      brick: 100_000_000,
      cutStone: 100_000_000,
      glass: 50_000_000,
      parts: 40_000_000,
    },
  };
  return slice2Part2(() => sinkShaft(rich, "crystal"));
}

describe("8-hour live vs. offline parity across Part 2 chains (#771)", () => {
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

  it("matches within 1% over 8 hours on a full 3-level + Glassworks + Factory + Research chain", () => {
    slice2Part2(() => {
      let m = part2Mountain();
      m = {
        ...m,
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        owned: {
          ...m.owned,
          helper: 280,
          cart: 12,
          drill: 8,
          borer: 3,
          // Matches cages.assigned (2 + 3 + 3 = 8) so hoist ownership is valid.
          hoist: 8,
          machine: 2,
        },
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
          kiln: 3,
          saw: 2,
          glassworks: 2,
          partsPress: 2,
          precisionAssembly: 1,
        },
        fleet: { horseWagon: 10, truck: 160, train: 0 },
        jobs: {
          drilling: 6,
          haulage: 6,
          graniteDrilling: 6,
          graniteHaulage: 6,
          crystalDrilling: 6,
          crystalHaulage: 6,
          hoisting: 8,
          kilns: 3,
          saws: 2,
          glassworks: 4,
          partsPress: 4,
          precisionAssembly: 3,
          driving: 170,
          building: 0,
        },
        stock: {
          stones: 20_000,
          brick: 10_000,
          cutStone: 5_000,
          glass: 1_000,
          parts: 0,
        },
        pithead: { topsoil: 200, granite: 200, crystal: 200 },
        makerBuffers: {
          kiln: { topsoilRock: 100 },
          saw: { graniteRock: 100 },
          glassworks: { crystalRock: 100, stones: 100 },
          partsPress: { brick: 100, cutStone: 100 },
          precisionAssembly: { brick: 100, cutStone: 100, glass: 100 },
        },
        factoryOutput: { parts: 0 },
      };
      m = startResearch(m, "heavyCouplings");

      const HOURS = 8;
      // Live: 1-second ticks at pay = 1 for 8 hours vs stretch solver at pay = 1 for 8 hours.
      const live = accrue({
        mountain: m,
        from: 0,
        to: HOURS * HOUR,
        pay: 1,
        live: true,
      }).mountain;
      const away = accrue({
        mountain: m,
        from: 0,
        to: HOURS * HOUR,
        pay: 1,
        live: false,
      }).mountain;

      // Significant real Part 2 production happened (glass went to precisionAssembly + Research).
      const liveGlassTotal =
        live.stock.glass + (live.research.active?.arrived.glass ?? 0);
      const awayGlassTotal =
        away.stock.glass + (away.research.active?.arrived.glass ?? 0);
      const livePartsTotal =
        live.stock.parts +
        live.factoryOutput.parts +
        (live.research.active?.arrived.parts ?? 0);
      const awayPartsTotal =
        away.stock.parts +
        away.factoryOutput.parts +
        (away.research.active?.arrived.parts ?? 0);
      expect(liveGlassTotal).toBeGreaterThan(1_000);
      expect(livePartsTotal).toBeGreaterThan(1_000);

      assertWithinPercent(live.stock.stones, away.stock.stones, 1, "stones");
      assertWithinPercent(live.stock.brick, away.stock.brick, 1, "brick");
      assertWithinPercent(
        live.stock.cutStone,
        away.stock.cutStone,
        1,
        "cutStone",
      );
      assertWithinPercent(liveGlassTotal, awayGlassTotal, 1, "glass total");
      assertWithinPercent(livePartsTotal, awayPartsTotal, 1, "parts total");
      assertWithinPercent(
        live.research.active?.arrived.parts ?? 0,
        away.research.active?.arrived.parts ?? 0,
        1,
        "research.arrived.parts",
      );
      assertWithinPercent(
        live.research.active?.arrived.glass ?? 0,
        away.research.active?.arrived.glass ?? 0,
        1,
        "research.arrived.glass",
      );
    });
  }, 60_000);

  it("matches within 1% over 8 hours with scarce shared Factory input (brick starved) and slow line", () => {
    slice2Part2(() => {
      const m: Mountain = {
        ...part2Mountain(),
        owned: {
          ...part2Mountain().owned,
          helper: 80,
          cart: 4,
          drill: 2,
          hoist: 4,
        },
        mineLevels: {
          granite: {
            machines: { cart: 2, drill: 1, borer: 0, train: 0 },
            piles: { face: 0, shaft: 0, saw: 0 },
          },
          crystal: {
            machines: { cart: 2, drill: 1, borer: 0, train: 0 },
            piles: { face: 0, shaft: 0, saw: 0 },
          },
        },
        cages: {
          assigned: { topsoil: 1, granite: 1, crystal: 2 },
          trips: {},
        },
        // Only 1 kiln feeding brick to BOTH 2 Parts Presses and 1 Precision Assembly (scarce brick!).
        makers: {
          kiln: 1,
          saw: 2,
          glassworks: 2,
          partsPress: 2,
          precisionAssembly: 1,
        },
        fleet: { horseWagon: 10, truck: 6, train: 0 },
        jobs: {
          drilling: 4,
          haulage: 4,
          graniteDrilling: 4,
          graniteHaulage: 4,
          crystalDrilling: 4,
          crystalHaulage: 4,
          hoisting: 6,
          kilns: 1,
          saws: 2,
          glassworks: 4,
          partsPress: 4,
          precisionAssembly: 3,
          driving: 16,
          building: 0,
        },
        stock: {
          stones: 50_000,
          brick: 50,
          cutStone: 50_000,
          glass: 20_000,
          parts: 0,
        },
        pithead: { topsoil: 50, granite: 50, crystal: 50 },
        makerBuffers: {
          kiln: { topsoilRock: 20 },
          saw: { graniteRock: 20 },
          glassworks: { crystalRock: 20, stones: 20 },
          partsPress: { brick: 0, cutStone: 200 },
          precisionAssembly: { brick: 0, cutStone: 200, glass: 200 },
        },
        factoryOutput: { parts: 0 },
      };

      const HOURS = 8;
      const live = accrue({
        mountain: m,
        from: 0,
        to: HOURS * HOUR,
        pay: 1,
        live: true,
      }).mountain;
      const away = accrue({
        mountain: m,
        from: 0,
        to: HOURS * HOUR,
        pay: 1,
        live: false,
      }).mountain;

      const liveParts = live.stock.parts + live.factoryOutput.parts;
      const awayParts = away.stock.parts + away.factoryOutput.parts;
      expect(liveParts).toBeGreaterThan(500);
      assertWithinPercent(liveParts, awayParts, 1, "scarce-brick total parts");
      assertWithinPercent(
        live.stock.glass,
        away.stock.glass,
        1,
        "scarce-brick glass",
      );
    });
  }, 60_000);

  it("matches within 1% when factoryOutput.parts is full and both Factory lines contend, without overflowing input buffers", () => {
    slice2Part2(() => {
      const m: Mountain = {
        ...part2Mountain(),
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        owned: { ...part2Mountain().owned, helper: 80 },
        makers: {
          kiln: 0,
          saw: 0,
          glassworks: 0,
          partsPress: 2,
          precisionAssembly: 1,
        },
        fleet: { horseWagon: 6, truck: 0, train: 0 },
        jobs: {
          drilling: 0,
          haulage: 0,
          graniteDrilling: 0,
          graniteHaulage: 0,
          crystalDrilling: 0,
          crystalHaulage: 0,
          hoisting: 0,
          kilns: 0,
          saws: 0,
          glassworks: 0,
          partsPress: 4,
          precisionAssembly: 3,
          driving: 6,
          building: 0,
        },
        stock: {
          stones: 0,
          brick: 1_000_000,
          cutStone: 1_000_000,
          glass: 1_000_000,
          parts: 200_000,
        },
        pithead: { topsoil: 0, granite: 0, crystal: 0 },
        makerBuffers: {
          kiln: {},
          saw: {},
          glassworks: {},
          partsPress: { brick: 1200, cutStone: 1200 },
          precisionAssembly: { brick: 1200, cutStone: 1200, glass: 1200 },
        },
        factoryOutput: { parts: 3000 },
      };
      const withRes = startResearch(m, "heavyCouplings");
      const live = accrue({
        mountain: withRes,
        from: 0,
        to: 8 * HOUR,
        pay: 1,
        live: true,
      }).mountain;
      const away = accrue({
        mountain: withRes,
        from: 0,
        to: 8 * HOUR,
        pay: 1,
        live: false,
      }).mountain;

      const livePartsMade =
        live.stock.parts +
        live.factoryOutput.parts +
        (live.research.active?.arrived.parts ?? 0) -
        (withRes.stock.parts + withRes.factoryOutput.parts);
      const awayPartsMade =
        away.stock.parts +
        away.factoryOutput.parts +
        (away.research.active?.arrived.parts ?? 0) -
        (withRes.stock.parts + withRes.factoryOutput.parts);
      const liveGlassSpent =
        withRes.stock.glass -
        live.stock.glass -
        (live.research.active?.arrived.glass ?? 0);
      const awayGlassSpent =
        withRes.stock.glass -
        away.stock.glass -
        (away.research.active?.arrived.glass ?? 0);
      expect(livePartsMade).toBeGreaterThan(10_000);
      assertWithinPercent(
        livePartsMade,
        awayPartsMade,
        1,
        "full-output partsMade",
      );
      assertWithinPercent(
        liveGlassSpent,
        awayGlassSpent,
        1,
        "full-output glassSpent",
      );
      // Individual Factory input buffers must never overshoot makerInputRoom.
      expect(
        away.makerBuffers.precisionAssembly.brick ?? 0,
      ).toBeLessThanOrEqual(makerInputRoom(away, "precisionAssembly", "brick"));
      expect(
        away.makerBuffers.precisionAssembly.cutStone ?? 0,
      ).toBeLessThanOrEqual(
        makerInputRoom(away, "precisionAssembly", "cutStone"),
      );
      expect(
        away.makerBuffers.precisionAssembly.glass ?? 0,
      ).toBeLessThanOrEqual(makerInputRoom(away, "precisionAssembly", "glass"));
    });
  }, 60_000);
});
