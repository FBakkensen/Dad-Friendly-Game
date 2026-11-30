import { describe, expect, it } from "vitest";
import { withFactors } from "./factors";
import { createMountain, type Mountain } from "../mountain";
import { PLAY_FACTORS } from "../part-switch";
import { slice2GrossRockRate } from "../slice2-flow";
import { EMPTY_STOCK } from "../stock";
import { NO_JOBS } from "../workforce";
import {
  combinePrices,
  earnSeconds,
  forBuilding,
  goodsIncome,
  grossRockThroughput,
  priceEarnSeconds,
  waitSeconds,
} from "./valuation";

function slice2Mine(over: Partial<Mountain> = {}): Mountain {
  const base = createMountain();
  return {
    ...base,
    owned: { ...base.owned, helper: 10, cart: 2, hoist: 2, drill: 2 },
    fleet: { horseWagon: 1, truck: 0 },
    jobs: {
      ...NO_JOBS,
      drilling: 3,
      haulage: 3,
      hoisting: 3,
      driving: 1,
    },
    stock: { ...EMPTY_STOCK },
    ...over,
  };
}

describe("valuation steady-state helpers", () => {
  it("computes slice2GrossRockRate across pithead runs without subtracting maker rock", () => {
    withFactors(PLAY_FACTORS, () => {
      const m = slice2Mine({
        operational: ["lightTower"],
        fleet: { horseWagon: 10, truck: 0 },
        owned: { ...createMountain().owned, helper: 25, cart: 2, hoist: 2, drill: 2 },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 10,
        },
      });
      const before = slice2GrossRockRate(m);
      expect(before).toBeGreaterThan(0);

      // Adding a kiln diverts topsoil rock into brick instead of net stones,
      // but gross rock carried off pitheads stays at least as high.
      const withKiln: Mountain = {
        ...m,
        makers: { ...m.makers, kiln: 1 },
        jobs: { ...m.jobs, kilns: 1 },
      };
      expect(slice2GrossRockRate(withKiln)).toBeCloseTo(before, 6);

      // On a transport-capped mine, adding a horse wagon + driver lifts gross rock rate.
      const capped = slice2Mine();
      const capBefore = slice2GrossRockRate(capped);
      const moreFleet: Mountain = {
        ...capped,
        owned: { ...capped.owned, helper: capped.owned.helper + 1 },
        fleet: { ...capped.fleet, horseWagon: 2 },
        jobs: { ...capped.jobs, driving: 2 },
      };
      expect(slice2GrossRockRate(moreFleet)).toBeGreaterThan(capBefore);
    });
  });

  it("uses slice2GrossRockRate when Slice 2 is on and open-level steady lift when off", () => {
    const m = slice2Mine();
    withFactors(PLAY_FACTORS, () => {
      expect(grossRockThroughput(m)).toBeCloseTo(slice2GrossRockRate(m), 9);
    });
    withFactors({}, () => {
      // With Slice 2 off, fleet does not cap grossRockThroughput.
      expect(grossRockThroughput(m)).toBeGreaterThan(0);
    });
  });

  it("forBuilding places the next building order when unordered and leaves ordered mines alone", () => {
    withFactors(PLAY_FACTORS, () => {
      const m = slice2Mine({ project: { kind: "unordered" } });
      const targeted = forBuilding(m);
      expect(targeted.project.kind).toBe("delivering");
      expect(forBuilding(targeted)).toBe(targeted);

      const finished = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        project: { kind: "unordered" },
      });
      expect(forBuilding(finished)).toBe(finished);
    });
  });

  it("priceEarnSeconds never subtracts stock while earnSeconds preserves spare-good stock subtraction", () => {
    withFactors(PLAY_FACTORS, () => {
      // Operational lightTower -> next building is warehouse (stones + brick),
      // so cutStone is NOT in goodsAhead; stones IS in goodsAhead.
      // Use a mine where stones has positive income and pocket already covers the price.
      const m = slice2Mine({
        operational: ["lightTower", "warehouse"],
        fleet: { horseWagon: 5, truck: 0 },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 5,
        },
        stock: { ...EMPTY_STOCK, stones: 100_000 },
      });
      const income = goodsIncome(m);
      expect(income.stones ?? 0).toBeGreaterThan(0);
      // After warehouse, foundry needs brick + cutStone (not stones), so stones is spare!
      const price = [{ good: "stones" as const, amount: 1_000 }];
      expect(earnSeconds(m, price)).toBe(0);
      expect(priceEarnSeconds(m, price)).toBeCloseTo(
        1_000 / (income.stones ?? 1),
        6,
      );
      expect(
        priceEarnSeconds(m, [{ good: "brick", amount: 100 }]),
      ).toBe(Infinity);
    });
  });

  it("waitSeconds returns 0 when covered, max shortfall/income across goods, and Infinity on zero income", () => {
    withFactors(PLAY_FACTORS, () => {
      const m = slice2Mine({
        operational: ["lightTower"],
        fleet: { horseWagon: 10, truck: 0 },
        owned: { ...createMountain().owned, helper: 25, cart: 2, hoist: 2, drill: 2 },
        makers: { ...createMountain().makers, kiln: 1 },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 10,
          kilns: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 500, brick: 10 },
      });
      const inc = goodsIncome(m);
      expect(
        waitSeconds(m, [
          { good: "stones", amount: 500 },
          { good: "brick", amount: 10 },
        ]),
      ).toBe(0);
      expect(
        waitSeconds(m, [
          { good: "stones", amount: 1_500 },
          { good: "brick", amount: 110 },
        ]),
      ).toBeCloseTo(
        Math.max(1_000 / (inc.stones ?? 1), 100 / (inc.brick ?? 1)),
        6,
      );
      expect(
        waitSeconds(m, [{ good: "cutStone", amount: 50 }]),
      ).toBe(Infinity);
    });
  });

  it("combinePrices merges duplicate goods and drops zero-amount lines", () => {
    expect(
      combinePrices(
        [
          { good: "stones", amount: 100 },
          { good: "brick", amount: 0 },
        ],
        [
          { good: "stones", amount: 250 },
          { good: "cutStone", amount: 50 },
        ],
      ),
    ).toEqual([
      { good: "stones", amount: 350 },
      { good: "cutStone", amount: 50 },
    ]);
  });
});
