import { describe, expect, it } from "vitest";
import { withFactors } from "../economy/factors";
import { applyAction, type Action } from "../economy/actions";
import { createMountain, type Mountain } from "../mountain";
import { PLAY_FACTORS } from "../part-switch";
import { EMPTY_STOCK } from "../stock";
import { vehiclePrice } from "../transport";
import { priceAmount } from "../stock";
import { freshView } from "./fresh-view";
import { valueContext } from "./policy";
import {
  HORSE_STRETCH_WAGON_MIN_STONES,
  createRunLogCollector,
  eraOf,
  formatRunLogNdjson,
  parseRunLogNdjson,
} from "./run-log";
import { scoreSpendTable } from "./score";
import { actionsOnTable } from "./decide";
import { HOUR_MS } from "./targets";

const withSlice2 = <T>(body: () => T): T => withFactors(PLAY_FACTORS, body);

const CONTEXT = valueContext({
  sessionsPerDay: 2,
  minutesPerSession: 10,
  gapJitter: 0,
  trouble: "fast",
  hoardK: 1,
});

describe("eraOf (#806)", () => {
  it("classifies horses, trucks, factory, and research from game state", () => {
    const start = createMountain();
    expect(eraOf(start)).toBe("horses");

    const withTruck: Mountain = {
      ...start,
      fleet: { ...start.fleet, truck: 1 },
    };
    expect(eraOf(withTruck)).toBe("trucks");

    const withFoundry: Mountain = {
      ...withTruck,
      operational: ["lightTower", "warehouse", "foundry"],
    };
    expect(eraOf(withFoundry)).toBe("factory");

    const withResearchLab: Mountain = {
      ...withFoundry,
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
    };
    expect(eraOf(withResearchLab)).toBe("research");
  });
});

describe("createRunLogCollector and NDJSON round-trip (#806)", () => {
  it("scores bundle choice table once on clean pre-bundle state, logs deducted & sticker prices, and marks away gaps", () => {
    withSlice2(() => {
      const collector = createRunLogCollector(CONTEXT);
      const base = createMountain();
      const start: Mountain = {
        ...base,
        owned: { ...base.owned, helper: 6 },
        jobs: { ...base.jobs, drilling: 2, haulage: 2, hoisting: 2 },
        stock: { ...EMPTY_STOCK, stones: 50_000 },
      };

      // Bundle 1: leading free move (freeWorker) followed by two good-costing buys in one bundle.
      collector.onBundleStart(start);
      const freeDriller: Action = {
        kind: "freeWorker",
        job: "drilling",
        count: 1,
      };
      const afterFree = applyAction(start, freeDriller, 60_000);
      collector.onMove({
        before: start,
        after: afterFree,
        action: freeDriller,
        day: 0.001,
        atMs: 60_000,
        sitting: 0,
      });

      const buyCart: Action = { kind: "buyTier", id: "cart" };
      const afterCart = applyAction(afterFree, buyCart, 60_000);
      collector.onMove({
        before: afterFree,
        after: afterCart,
        action: buyCart,
        day: 0.001,
        atMs: 60_000,
        sitting: 0,
      });

      const buyHelper: Action = { kind: "buyTier", id: "helper" };
      const afterHelper = applyAction(afterCart, buyHelper, 60_000);
      collector.onMove({
        before: afterCart,
        after: afterHelper,
        action: buyHelper,
        day: 0.001,
        atMs: 60_000,
        sitting: 0,
      });

      // Free move in same bundle is ignored as a buy.
      const place: Action = { kind: "placeWorker", job: "haulage", count: 1 };
      const afterPlace = applyAction(afterHelper, place, 60_000);
      collector.onMove({
        before: afterHelper,
        after: afterPlace,
        action: place,
        day: 0.001,
        atMs: 60_000,
        sitting: 0,
      });

      const table1 = scoreSpendTable(
        afterPlace,
        60_000,
        CONTEXT,
        actionsOnTable(afterPlace, 60_000),
      );
      collector.onMinute({
        mountain: afterPlace,
        atMs: 60_000,
        sitting: 0,
        fresh: freshView(afterPlace),
        table: table1,
      });

      // Away gap followed by sitting 1 minute + startResearch (0 deducted, positive stickerPrice).
      collector.onAway(4 * HOUR_MS);
      const labReady: Mountain = {
        ...afterPlace,
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        fleet: { horseWagon: 2, truck: 1, train: 0 },
        stock: {
          ...EMPTY_STOCK,
          stones: 500_000,
          brick: 100_000,
          cutStone: 100_000,
          glass: 100_000,
          parts: 100_000,
        },
      };
      collector.onBundleStart(labReady);
      const research: Action = { kind: "startResearch", id: "highDraftKilns" };
      const afterResearch = applyAction(
        labReady,
        research,
        4 * HOUR_MS + 60_000,
      );
      collector.onMove({
        before: labReady,
        after: afterResearch,
        action: research,
        day: 0.167,
        atMs: 4 * HOUR_MS + 60_000,
        sitting: 1,
      });

      const table2 = scoreSpendTable(
        afterResearch,
        4 * HOUR_MS + 60_000,
        CONTEXT,
        actionsOnTable(afterResearch, 4 * HOUR_MS + 60_000),
      );
      collector.onMinute({
        mountain: afterResearch,
        atMs: 4 * HOUR_MS + 60_000,
        sitting: 1,
        fresh: freshView(afterResearch),
        table: table2,
      });

      const log = collector.finish();
      expect(log.buys).toHaveLength(3);
      // First buy in bundle 1 carries the clean pre-bundle table (before the leading free move).
      const expectedPreBundle = scoreSpendTable(
        start,
        60_000,
        CONTEXT,
        actionsOnTable(start, 60_000),
      );
      const midBundleTable = scoreSpendTable(
        afterFree,
        60_000,
        CONTEXT,
        actionsOnTable(afterFree, 60_000),
      );
      expect(expectedPreBundle.table).not.toEqual(midBundleTable.table);
      expect(log.buys[0]?.bundleId).toBe(1);
      expect(log.buys[0]?.table).toEqual(expectedPreBundle.table);
      expect(log.buys[0]?.bestId).toBe(expectedPreBundle.bestId);
      expect(log.buys[1]?.bundleId).toBe(1);
      expect(log.buys[1]?.table).toBeUndefined();
      expect(log.buys[1]?.bestId).toBe(log.buys[0]?.bestId);
      // Actual deducted stock reconciles with minute spent & spentBy.
      const cartStones = log.buys[0]?.deducted.stones ?? 0;
      const helperStones = log.buys[1]?.deducted.stones ?? 0;
      expect(cartStones).toBeGreaterThan(0);
      expect(helperStones).toBeGreaterThan(0);
      expect(log.minutes[0]?.spent.stones).toBeCloseTo(
        cartStones + helperStones,
        1,
      );
      expect(log.minutes[0]?.spentBy["buyTier:cart"]?.stones).toBeCloseTo(
        cartStones,
        1,
      );
      expect(log.minutes[0]?.awayBeforeMs).toBeUndefined();

      // startResearch deducts nothing upfront (Transport delivers it) while recording stickerPrice.
      expect(log.buys[2]?.actionId).toBe("startResearch:highDraftKilns");
      expect(log.buys[2]?.deducted).toEqual({});
      expect(
        Object.keys(log.buys[2]?.stickerPrice ?? {}).length,
      ).toBeGreaterThan(0);
      expect(log.minutes[1]?.awayBeforeMs).toBe(4 * HOUR_MS);
      expect(log.minutes[1]?.era).toBe("research");

      // NDJSON round-trip preserves header, chronological order, minutes, and buys.
      const ndjson = formatRunLogNdjson(
        {
          sha: "abc1234",
          date: "2026-12-02",
          policy: "casual-2x10",
          seed: 1,
          factors: {},
          days: 10,
          until: "warehouse",
          finishDay: 5.5,
        },
        log,
      );
      const parsed = parseRunLogNdjson(ndjson);
      expect(parsed.header).toMatchObject({
        type: "run",
        v: 1,
        sha: "abc1234",
        policy: "casual-2x10",
        until: "warehouse",
        finishDay: 5.5,
      });
      expect(parsed.minutes).toEqual(log.minutes);
      expect(parsed.buys).toEqual(log.buys);
    });
  });

  it("tracks the horse-stretch window from >= 250k horse-wagon price until first truck", () => {
    withSlice2(() => {
      const collector = createRunLogCollector(CONTEXT);
      // Find horseWagon count where price >= 250,000 stones.
      let base = createMountain();
      let wagons = 1;
      while (
        priceAmount(
          vehiclePrice(
            { ...base, fleet: { horseWagon: wagons, truck: 0, train: 0 } },
            "horseWagon",
          ),
          "stones",
        ) < HORSE_STRETCH_WAGON_MIN_STONES
      ) {
        wagons += 1;
      }
      base = {
        ...base,
        operational: ["lightTower", "warehouse"],
        fleet: { horseWagon: wagons, truck: 0, train: 0 },
        stock: {
          ...EMPTY_STOCK,
          stones: 50_000_000,
          brick: 500_000,
          cutStone: 500_000,
        },
      };

      const emptyTable = { bestId: "", liveCount: 0, close: [], table: [] };
      // Before threshold (1 wagon) -> does not start horse-stretch yet.
      const early = createMountain();
      collector.onMinute({
        mountain: early,
        atMs: 60_000,
        sitting: 0,
        fresh: freshView(early),
        table: emptyTable,
      });
      // At threshold -> opens horse-stretch at 120_000.
      collector.onMinute({
        mountain: base,
        atMs: 120_000,
        sitting: 0,
        fresh: freshView(base),
        table: emptyTable,
      });
      // Buying first truck at 180_000 closes horse-stretch.
      collector.onBundleStart(base);
      const buyTruck: Action = { kind: "buyVehicle", id: "truck" };
      const afterTruck = applyAction(base, buyTruck, 180_000);
      collector.onMove({
        before: base,
        after: afterTruck,
        action: buyTruck,
        day: 0.002,
        atMs: 180_000,
        sitting: 0,
      });
      collector.onMinute({
        mountain: afterTruck,
        atMs: 180_000,
        sitting: 0,
        fresh: freshView(afterTruck),
        table: emptyTable,
      });

      const log = collector.finish();
      expect(log.horseStretch).toBeDefined();
      expect(log.horseStretch?.startMs).toBe(120_000);
      expect(log.horseStretch?.endMs).toBe(180_000);
      expect(log.horseStretch?.endedByTruck).toBe(true);
    });
  });
});
