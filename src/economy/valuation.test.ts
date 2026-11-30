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
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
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
      expect(priceEarnSeconds(m, [{ good: "brick", amount: 100 }])).toBe(
        Infinity,
      );
    });
  });

  it("waitSeconds returns 0 when covered, max shortfall/income across goods, and Infinity on zero income", () => {
    withFactors(PLAY_FACTORS, () => {
      const m = slice2Mine({
        operational: ["lightTower"],
        fleet: { horseWagon: 10, truck: 0 },
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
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
      expect(waitSeconds(m, [{ good: "cutStone", amount: 50 }])).toBe(Infinity);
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

import { valueOf, type ValueContext } from "./actions";
import { NO_GRANITE_PILES, NO_LEVEL_MACHINES } from "../mine-levels";

const SCHEDULE: ValueContext = {
  liveSeconds: 10 * 60,
  awaySeconds: 12 * 60 * 60 - 10 * 60,
};

const LIVE_ONLY: ValueContext = {
  liveSeconds: 10 * 60,
  awaySeconds: 0,
};

function levelState(machines: Partial<typeof NO_LEVEL_MACHINES> = {}): {
  readonly machines: typeof NO_LEVEL_MACHINES;
  readonly piles: typeof NO_GRANITE_PILES;
} {
  return {
    machines: { ...NO_LEVEL_MACHINES, ...machines },
    piles: { ...NO_GRANITE_PILES },
  };
}

describe("valueOf unified multi-good spend scoring", () => {
  it("gives buyVehicle:horseWagon finite payback when mine digs more than fleet carries, beating transport-capped machines", () => {
    withFactors(PLAY_FACTORS, () => {
      // Mine digs far more than 1 horse wagon (5/s) can carry.
      const capped = slice2Mine({
        stock: { ...EMPTY_STOCK, stones: 10_000 },
      });
      const wagon = valueOf(
        capped,
        { kind: "buyVehicle", id: "horseWagon" },
        3600,
        SCHEDULE,
      );
      const drill = valueOf(
        capped,
        { kind: "buyTier", id: "drill" },
        3600,
        SCHEDULE,
      );
      expect(wagon.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(wagon.paybackSec)).toBe(true);
      expect(wagon.price).toBeDefined();
      expect(wagon.affordable).toBe(true);
      expect(wagon.waitToAffordSec).toBe(0);
      expect(drill.gainPerSec).toBe(0);
      expect(drill.paybackSec).toBe(Infinity);
      expect(wagon.paybackSec).toBeLessThan(drill.paybackSec);

      // When fleet far exceeds mine digging and no building is transport-limited,
      // another horse wagon adds 0 value.
      const plentyFleet = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        owned: {
          ...createMountain().owned,
          helper: 30,
          cart: 0,
          hoist: 0,
          drill: 0,
        },
        fleet: { horseWagon: 20, truck: 0 },
        jobs: {
          ...NO_JOBS,
          drilling: 1,
          haulage: 1,
          hoisting: 1,
          driving: 20,
        },
      });
      const idleWagon = valueOf(
        plentyFleet,
        { kind: "buyVehicle", id: "horseWagon" },
        3600,
        LIVE_ONLY,
      );
      expect(idleWagon.gainPerSec).toBe(0);
      expect(idleWagon.paybackSec).toBe(Infinity);
    });
  });

  it("evaluates buyTier:helper on the best open job under Slice 2", () => {
    withFactors(PLAY_FACTORS, () => {
      // Drilling is the bottleneck while haulage, hoisting, and fleet have spare capacity.
      const needsDriller = slice2Mine({
        owned: {
          ...createMountain().owned,
          helper: 10,
          cart: 2,
          hoist: 2,
          drill: 0,
        },
        fleet: { horseWagon: 10, truck: 0 },
        jobs: {
          ...NO_JOBS,
          drilling: 1,
          haulage: 3,
          hoisting: 3,
          driving: 3,
        },
        stock: { ...EMPTY_STOCK, stones: 5_000 },
      });
      const hire = valueOf(
        needsDriller,
        { kind: "buyTier", id: "helper" },
        3600,
        SCHEDULE,
      );
      expect(hire.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(hire.paybackSec)).toBe(true);

      // When every vehicle already has a driver and fleet caps the mine with no
      // building needing builders, hiring a helper cannot improve anything.
      const stuckOnFleet = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        fleet: { horseWagon: 1, truck: 0 },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 1,
        },
      });
      const stuckHire = valueOf(
        stuckOnFleet,
        { kind: "buyTier", id: "helper" },
        3600,
        LIVE_ONLY,
      );
      expect(stuckHire.gainPerSec).toBe(0);
      expect(stuckHire.paybackSec).toBe(Infinity);
    });
  });

  it("values buyMaker (kiln, saw, glassworks, partsPress, precisionAssembly) when helpful and 0 when not", () => {
    withFactors(PLAY_FACTORS, () => {
      // Kiln: lightTower is operational -> next building is warehouse (needs brick).
      const litMine = slice2Mine({
        operational: ["lightTower"],
        owned: {
          ...createMountain().owned,
          helper: 20,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 10, truck: 0 },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 10,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 50_000 },
      });
      const kilnVal = valueOf(
        litMine,
        { kind: "buyMaker", id: "kiln" },
        3600,
        SCHEDULE,
      );
      expect(kilnVal.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(kilnVal.paybackSec)).toBe(true);

      // Kiln when no building ahead needs brick (all buildings done): 0 / Infinity.
      const allBuiltKiln = valueOf(
        {
          ...litMine,
          operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        },
        { kind: "buyMaker", id: "kiln" },
        3600,
        LIVE_ONLY,
      );
      expect(allBuiltKiln.gainPerSec).toBe(0);
      expect(allBuiltKiln.paybackSec).toBe(Infinity);

      // Kiln when Granite is open & idle so buildingSeconds is Infinity (tests madeSeconds fallback).
      const foundryWithIdleGranite = slice2Mine({
        operational: ["lightTower", "warehouse"],
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 10, truck: 0 },
        makers: { ...createMountain().makers, kiln: 1 },
        mineLevels: {
          granite: levelState(),
        },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 10,
          kilns: 1,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 100_000 },
      });
      const kilnIdleGranite = valueOf(
        foundryWithIdleGranite,
        { kind: "buyMaker", id: "kiln" },
        3600,
        SCHEDULE,
      );
      expect(kilnIdleGranite.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(kilnIdleGranite.paybackSec)).toBe(true);

      // Saw on open idle Granite while Foundry needs cutStone (bootstrap chain).
      const sawVal = valueOf(
        foundryWithIdleGranite,
        { kind: "buyMaker", id: "saw" },
        3600,
        SCHEDULE,
      );
      expect(sawVal.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(sawVal.paybackSec)).toBe(true);

      // Glassworks on open idle Crystal while Research Lab needs parts (chains precisionAssembly).
      const crystalReady = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry"],
        owned: {
          ...createMountain().owned,
          helper: 80,
          cart: 10,
          hoist: 10,
          drill: 10,
        },
        fleet: { horseWagon: 0, truck: 25 },
        makers: { ...createMountain().makers, kiln: 6, saw: 4, partsPress: 1 },
        mineLevels: {
          granite: levelState({ drill: 2, cart: 2 }),
          crystal: levelState(),
        },
        jobs: {
          ...NO_JOBS,
          drilling: 18,
          haulage: 10,
          hoisting: 10,
          driving: 25,
          kilns: 6,
          saws: 4,
          graniteDrilling: 6,
          graniteHaulage: 4,
          partsPress: 2,
          building: 4,
        },
        stock: {
          ...EMPTY_STOCK,
          stones: 1_000_000,
          brick: 500_000,
          cutStone: 500_000,
        },
      });
      const glassVal = valueOf(
        crystalReady,
        { kind: "buyMaker", id: "glassworks" },
        3600,
        SCHEDULE,
      );
      expect(glassVal.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(glassVal.paybackSec)).toBe(true);

      // Parts Press gets finite payback when Research Lab needs parts and brick/cutStone surplus exists.
      const pressVal = valueOf(
        crystalReady,
        { kind: "buyMaker", id: "partsPress" },
        3600,
        SCHEDULE,
      );
      expect(pressVal.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(pressVal.paybackSec)).toBe(true);
    });
  });

  it("values expandStockyard on away-cap relief and capped-spend unblock, and 0 when neither applies", () => {
    withFactors(PLAY_FACTORS, () => {
      // Stockyard open (lightTower operational), warehouse needs stones & brick.
      // Near-full brick stockpile will cap during 11h50m away time -> finite payback.
      const nearFull = slice2Mine({
        operational: ["lightTower"],
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 15, truck: 0 },
        makers: { ...createMountain().makers, kiln: 5 },
        jobs: {
          ...NO_JOBS,
          drilling: 4,
          haulage: 4,
          hoisting: 4,
          driving: 15,
          kilns: 5,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 5_900_000, brick: 950_000 },
      });
      const awayExpand = valueOf(
        nearFull,
        { kind: "expandStockyard" },
        3600,
        SCHEDULE,
      );
      expect(awayExpand.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(awayExpand.paybackSec)).toBe(true);

      // With awaySeconds = 0 and low stock, nothing caps and no spend exceeds room -> 0 / Infinity.
      const lowStock = {
        ...nearFull,
        stock: { ...EMPTY_STOCK, stones: 1_000, brick: 200_000 },
      };
      const noNeed = valueOf(
        lowStock,
        { kind: "expandStockyard" },
        3600,
        LIVE_ONLY,
      );
      expect(noNeed.gainPerSec).toBe(0);
      expect(noNeed.paybackSec).toBe(Infinity);

      // Unblocks a capped spend: with 45 horse wagons owned on a transport-capped
      // mine, the next horse wagon costs ~13M stones (exceeds level-0 stockyard
      // room of 6M stones before Warehouse) and fits after expanding (18M stones).
      const needsRoomForWagon = slice2Mine({
        operational: ["lightTower"],
        owned: {
          ...createMountain().owned,
          helper: 80,
          cart: 10,
          hoist: 10,
          drill: 10,
        },
        fleet: { horseWagon: 45, truck: 0 },
        makers: { ...createMountain().makers, kiln: 3 },
        jobs: {
          ...NO_JOBS,
          drilling: 18,
          haulage: 10,
          hoisting: 10,
          driving: 20,
          kilns: 3,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 1_000, brick: 200_000 },
      });
      const unblockExpand = valueOf(
        needsRoomForWagon,
        { kind: "expandStockyard" },
        3600,
        LIVE_ONLY,
      );
      expect(unblockExpand.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(unblockExpand.paybackSec)).toBe(true);

      // startResearch skips priceFits, so a research project exceeding stockpileRoom
      // must NOT by itself give expandStockyard finite value.
      const researchOnlyOverRoom = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        stockyard: 0,
        owned: {
          ...createMountain().owned,
          helper: 40,
          cart: 0,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 0, truck: 1 },
        makers: {
          ...createMountain().makers,
          kiln: 1,
          saw: 1,
          glassworks: 1,
          precisionAssembly: 1,
        },
        mineLevels: {
          granite: levelState(),
          crystal: levelState(),
        },
        jobs: {
          ...NO_JOBS,
          drilling: 6,
          haulage: 6,
          hoisting: 2,
          driving: 1,
          kilns: 1,
          saws: 1,
          glassworks: 2,
          precisionAssembly: 3,
          graniteDrilling: 2,
          graniteHaulage: 2,
          crystalDrilling: 2,
          crystalHaulage: 2,
        },
        stock: { ...EMPTY_STOCK, stones: 1_000, brick: 200_000 },
      });
      const researchNoUnblock = valueOf(
        researchOnlyOverRoom,
        { kind: "expandStockyard" },
        3600,
        LIVE_ONLY,
      );
      expect(researchNoUnblock.gainPerSec).toBe(0);
      expect(researchNoUnblock.paybackSec).toBe(Infinity);
    });
  });

  it("values sinkShaft for Granite and Crystal when needed and 0 when not needed", () => {
    withFactors(PLAY_FACTORS, () => {
      // After Warehouse, next building is Foundry (needs cutStone) -> Granite shaft has real value.
      const preFoundry = slice2Mine({
        operational: ["lightTower", "warehouse"],
        stockyard: 1,
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 15, truck: 0 },
        makers: { ...createMountain().makers, kiln: 4 },
        jobs: {
          ...NO_JOBS,
          drilling: 4,
          haulage: 4,
          hoisting: 4,
          driving: 15,
          kilns: 4,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 10_000_000, brick: 500_000 },
      });
      const graniteShaft = valueOf(
        preFoundry,
        { kind: "sinkShaft" },
        3600,
        SCHEDULE,
      );
      expect(graniteShaft.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(graniteShaft.paybackSec)).toBe(true);

      // Before Warehouse is built, next building is Warehouse (no cutStone) -> 0 / Infinity.
      const preWarehouse = {
        ...preFoundry,
        operational: ["lightTower"] as const,
      };
      const earlyShaft = valueOf(
        preWarehouse,
        { kind: "sinkShaft" },
        3600,
        LIVE_ONLY,
      );
      expect(earlyShaft.gainPerSec).toBe(0);
      expect(earlyShaft.paybackSec).toBe(Infinity);

      // After Foundry, Research Lab needs parts -> Crystal shaft has real value.
      const preLab = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry"],
        stockyard: 2,
        owned: {
          ...createMountain().owned,
          helper: 40,
          cart: 4,
          hoist: 4,
          drill: 4,
        },
        fleet: { horseWagon: 0, truck: 15 },
        makers: { ...createMountain().makers, kiln: 4, saw: 4, partsPress: 1 },
        mineLevels: {
          granite: levelState({ drill: 2, cart: 2 }),
        },
        jobs: {
          ...NO_JOBS,
          drilling: 4,
          haulage: 4,
          hoisting: 4,
          driving: 15,
          kilns: 4,
          saws: 4,
          graniteDrilling: 4,
          graniteHaulage: 4,
          partsPress: 2,
          building: 2,
        },
        stock: {
          ...EMPTY_STOCK,
          stones: 5_000_000,
          brick: 2_000_000,
          cutStone: 2_000_000,
        },
      });
      const crystalShaft = valueOf(
        preLab,
        { kind: "sinkShaft", level: "crystal" },
        3600,
        SCHEDULE,
      );
      expect(crystalShaft.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(crystalShaft.paybackSec)).toBe(true);
    });
  });

  it("values buyGraniteMachine when it raises Granite output and 0 when bottlenecked elsewhere", () => {
    withFactors(PLAY_FACTORS, () => {
      const graniteNeedsDrill = slice2Mine({
        operational: ["lightTower", "warehouse"],
        owned: {
          ...createMountain().owned,
          helper: 35,
          cart: 4,
          hoist: 6,
          drill: 2,
        },
        fleet: { horseWagon: 0, truck: 10 },
        makers: { ...createMountain().makers, kiln: 2, saw: 4 },
        mineLevels: {
          granite: levelState({ cart: 3 }),
        },
        jobs: {
          ...NO_JOBS,
          drilling: 3,
          haulage: 3,
          hoisting: 6,
          driving: 10,
          kilns: 2,
          saws: 4,
          graniteDrilling: 1,
          graniteHaulage: 3,
          building: 2,
        },
        stock: { ...EMPTY_STOCK, stones: 500_000 },
      });
      const drillVal = valueOf(
        graniteNeedsDrill,
        { kind: "buyGraniteMachine", id: "drill", count: 1 },
        3600,
        SCHEDULE,
      );
      expect(drillVal.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(drillVal.paybackSec)).toBe(true);

      // When hoist is pinned to topsoil only (0 lift on Granite), a Granite drill adds 0.
      const hoistBlocked: Mountain = {
        ...graniteNeedsDrill,
        cages: {
          ...createMountain().cages,
          assigned: { topsoil: 6, granite: 0, crystal: 0 },
        },
      };
      const blockedVal = valueOf(
        hoistBlocked,
        { kind: "buyGraniteMachine", id: "drill", count: 1 },
        3600,
        LIVE_ONLY,
      );
      expect(blockedVal.gainPerSec).toBe(0);
      expect(blockedVal.paybackSec).toBe(Infinity);
    });
  });

  it("values startResearch with transport delivery wait when helpful and 0 when unhelpful", () => {
    withFactors(PLAY_FACTORS, () => {
      // Research Lab open, all 5 goods flowing, and mine is transport-capped -> heavyCouplings (+40% transport) helps!
      const labMine = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        stockyard: 3,
        owned: {
          ...createMountain().owned,
          helper: 90,
          cart: 0,
          hoist: 10,
          drill: 10,
        },
        fleet: { horseWagon: 0, truck: 2 },
        makers: {
          ...createMountain().makers,
          kiln: 3,
          saw: 3,
          glassworks: 2,
          precisionAssembly: 1,
        },
        mineLevels: {
          granite: levelState({ drill: 2 }),
          crystal: levelState({ drill: 2 }),
        },
        jobs: {
          ...NO_JOBS,
          drilling: 18,
          haulage: 18,
          hoisting: 10,
          driving: 2,
          kilns: 3,
          saws: 3,
          glassworks: 4,
          precisionAssembly: 3,
          graniteDrilling: 6,
          graniteHaulage: 6,
          crystalDrilling: 6,
          crystalHaulage: 6,
        },
        stock: {
          ...EMPTY_STOCK,
          stones: 20_000_000,
          brick: 20_000_000,
          cutStone: 20_000_000,
          glass: 20_000_000,
          parts: 2_000_000,
        },
      });
      const couplings = valueOf(
        labMine,
        { kind: "startResearch", id: "heavyCouplings" },
        3600,
        SCHEDULE,
      );
      expect(couplings.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(couplings.paybackSec)).toBe(true);
      // Even when stock covers the research price, waitToAffordSec includes Transport delivery time.
      expect(couplings.waitToAffordSec).toBeGreaterThan(0);

      // ironRails boosts carts & locomotives only; with 0 carts and 0 trains, it changes nothing.
      const rails = valueOf(
        labMine,
        { kind: "startResearch", id: "ironRails" },
        3600,
        LIVE_ONLY,
      );
      expect(rails.gainPerSec).toBe(0);
      expect(rails.paybackSec).toBe(Infinity);
    });
  });

  it("handles assigned hoists in bootstrap chains, full needed stockpiles in expandStockyard, and closed/sunk sinkShaft", () => {
    withFactors(PLAY_FACTORS, () => {
      // 1. All hoists assigned to topsoil/granite (default levels: "need" policy):
      // Crystal shaft and first glassworks still get finite payback by unassigning one hoist.
      const allHoistsAssigned = slice2Mine({
        operational: ["lightTower", "warehouse", "foundry"],
        stockyard: 2,
        owned: {
          ...createMountain().owned,
          helper: 80,
          cart: 8,
          hoist: 6,
          drill: 8,
        },
        fleet: { horseWagon: 0, truck: 25 },
        makers: { ...createMountain().makers, kiln: 6, saw: 4, partsPress: 1 },
        mineLevels: {
          granite: levelState({ drill: 2, cart: 2 }),
        },
        cages: {
          ...createMountain().cages,
          assigned: { topsoil: 3, granite: 3, crystal: 0 },
        },
        jobs: {
          ...NO_JOBS,
          drilling: 18,
          haulage: 8,
          hoisting: 6,
          driving: 25,
          kilns: 6,
          saws: 4,
          graniteDrilling: 6,
          graniteHaulage: 4,
          partsPress: 2,
          building: 4,
        },
        stock: {
          ...EMPTY_STOCK,
          stones: 5_000_000,
          brick: 2_000_000,
          cutStone: 2_000_000,
        },
      });
      const crystalAssigned = valueOf(
        allHoistsAssigned,
        { kind: "sinkShaft", level: "crystal" },
        3600,
        SCHEDULE,
      );
      expect(crystalAssigned.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(crystalAssigned.paybackSec)).toBe(true);

      // 2. A 100%-full needed stockpile (brick full while Warehouse is unordered)
      // still earns away-cap relief in expandStockyard.
      const fullNeededBrick = slice2Mine({
        operational: ["lightTower"],
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 15, truck: 0 },
        makers: { ...createMountain().makers, kiln: 5 },
        jobs: {
          ...NO_JOBS,
          drilling: 4,
          haulage: 4,
          hoisting: 4,
          driving: 15,
          kilns: 5,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 500_000, brick: 1_000_000 },
      });
      const fullBrickExpand = valueOf(
        fullNeededBrick,
        { kind: "expandStockyard" },
        3600,
        SCHEDULE,
      );
      expect(fullBrickExpand.gainPerSec).toBeGreaterThan(0);
      expect(Number.isFinite(fullBrickExpand.paybackSec)).toBe(true);

      // 3. Already-sunk Granite shaft returns 0 / Infinity even when Foundry needs cutStone.
      const alreadySunk = slice2Mine({
        operational: ["lightTower", "warehouse"],
        stockyard: 1,
        owned: {
          ...createMountain().owned,
          helper: 25,
          cart: 2,
          hoist: 2,
          drill: 2,
        },
        fleet: { horseWagon: 15, truck: 0 },
        makers: { ...createMountain().makers, kiln: 4 },
        mineLevels: { granite: levelState() },
        jobs: {
          ...NO_JOBS,
          drilling: 4,
          haulage: 4,
          hoisting: 4,
          driving: 15,
          kilns: 4,
          building: 1,
        },
        stock: { ...EMPTY_STOCK, stones: 10_000_000, brick: 500_000 },
      });
      const sunkAgain = valueOf(
        alreadySunk,
        { kind: "sinkShaft" },
        3600,
        SCHEDULE,
      );
      expect(sunkAgain.gainPerSec).toBe(0);
      expect(sunkAgain.paybackSec).toBe(Infinity);
    });
  });
});
