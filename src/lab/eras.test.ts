import { describe, expect, it } from "vitest";
import {
  aggregatePolicyEras,
  aggregatePolicyHorseStretch,
  findWeakStretches,
  summarizeEras,
  summarizeHorseStretch,
  weakStretchKey,
} from "./eras";
import type { DecisionSample } from "./measure";
import type {
  BuyLogRecord,
  EraId,
  MinuteLogRecord,
  RunLogData,
} from "./run-log";
import { DAY_MS, HOUR_MS } from "./targets";

function makeSample(
  atMs: number,
  overrides: {
    readonly liveCount?: number;
    readonly bestId?: string;
    readonly bestKind?: DecisionSample["bestKind"];
    readonly limit?: NonNullable<DecisionSample["fresh"]>["limit"];
    readonly boughtSince?: boolean;
  } = {},
): DecisionSample {
  const bestId = overrides.bestId ?? "buyTier:drill";
  const bestKind = overrides.bestKind ?? "buyTier";
  const liveCount = overrides.liveCount ?? 2;
  return {
    atMs,
    boughtSince: overrides.boughtSince ?? false,
    liveCount,
    affordableLive: 1,
    bestId,
    bestKind,
    waitToAffordSec: 0,
    crewPerSec: 100,
    pocket: 1000,
    outputShare: {},
    optionKinds: ["buyTier", "buyVehicle"],
    stretchOptionKinds: ["buyTier", "buyVehicle"],
    nextPaybackRatio: 1.2,
    fresh: {
      limit: overrides.limit ?? "transport",
      siteFull: false,
      starved: false,
      idleWorkers: 0,
      idleMachines: 0,
      yardOpen: true,
      deadGood: false,
      partThree: true,
    },
    stretch: {
      payback: {
        liveCount,
        affordableLive: 1,
        waitToAffordSec: 0,
        bestId,
        bestKind,
      },
      value: {
        liveCount,
        affordableLive: 1,
        waitToAffordSec: 0,
        bestId,
        bestKind,
      },
      nextPaybackRatio: 1.2,
    },
  };
}

function makeMinute(
  atMs: number,
  sitting: number,
  era: EraId,
  overrides: Partial<MinuteLogRecord> = {},
): MinuteLogRecord {
  return {
    type: "minute",
    atMs,
    day: Math.round((atMs / DAY_MS) * 1000) / 1000,
    sitting,
    era,
    limit: "transport",
    mineRockPerSec: 100,
    carryPerSec: 50,
    cityDeliverPerSec: 50,
    spent: {},
    spentBy: {},
    bestId: "buyVehicle:horseWagon",
    liveCount: 2,
    close: ["buyVehicle:horseWagon", "buyTier:drill"],
    table: [],
    ...overrides,
  };
}

function makeBuy(
  atMs: number,
  sitting: number,
  era: EraId,
  actionId: string,
  overrides: Partial<BuyLogRecord> = {},
): BuyLogRecord {
  return {
    type: "buy",
    atMs,
    day: Math.round((atMs / DAY_MS) * 1000) / 1000,
    sitting,
    era,
    bundleId: 1,
    actionId,
    kind: actionId.startsWith("buyVehicle") ? "buyVehicle" : "buyTier",
    deducted: { stones: 1000 },
    stickerPrice: { stones: 1000 },
    earnSec: 100,
    bestId: actionId,
    close: [actionId],
    ...overrides,
  };
}

describe("summarizeEras and aggregation (#806)", () => {
  it("computes per-era metrics and omits eras with zero live minutes", () => {
    const t0 = 0;
    const t1 = 1 * DAY_MS;
    const t2 = 2 * DAY_MS;
    const t3 = 3 * DAY_MS;
    const samples = [
      makeSample(t0, {
        liveCount: 3,
        bestId: "buyVehicle:horseWagon",
        bestKind: "buyVehicle",
        limit: "transport",
      }),
      makeSample(t1, {
        liveCount: 1,
        bestId: "buyVehicle:horseWagon",
        bestKind: "buyVehicle",
        limit: "transport",
      }),
      makeSample(t2, {
        liveCount: 4,
        bestId: "buyTier:drill",
        bestKind: "buyTier",
        limit: "builders",
      }),
      makeSample(t3, {
        liveCount: 2,
        bestId: "buyTier:drill",
        bestKind: "buyTier",
        limit: "good",
      }),
    ];
    const log: RunLogData = {
      minutes: [
        makeMinute(t0, 0, "horses"),
        makeMinute(t1, 1, "horses"),
        makeMinute(t2, 2, "research", { limit: "builders" }),
        makeMinute(t3, 3, "research", { limit: "good" }),
      ],
      buys: [
        makeBuy(t0, 0, "horses", "buyVehicle:horseWagon", { earnSec: 900 }),
        makeBuy(t1, 1, "horses", "buyTier:helper", { earnSec: 100 }),
        makeBuy(t2, 2, "research", "startResearch:highDraftKilns", {
          kind: "startResearch",
          deducted: {},
          earnSec: 500,
        }),
      ],
    };

    const eras = summarizeEras(samples, log);
    expect(eras.map((row) => row.era)).toEqual(["horses", "research"]);
    expect(eras[0]).toMatchObject({
      era: "horses",
      minutes: 2,
      days: 1,
      liveMedian: 2,
      dominantId: "buyVehicle:horseWagon",
      dominantShare: 1,
      transportLimit: 1,
      topSpendId: "buyVehicle:horseWagon",
      topSpendShare: 0.9,
      typeEverBest: ["buyTier"],
    });
    expect(eras[1]).toMatchObject({
      era: "research",
      minutes: 2,
      days: 1,
      liveMedian: 3,
      dominantId: "buyTier:drill",
      transportLimit: 0,
      topSpendId: "startResearch:highDraftKilns",
      topSpendShare: 1,
    });

    // Seed 1 had buyVehicle win in horses (leaving buyTier neverBest); seed 2 has buyTier win
    // in horses. Pooling across seeds means neither kind is "never best" in horses.
    const seed2Samples = [
      makeSample(t0, {
        liveCount: 2,
        bestId: "buyTier:drill",
        bestKind: "buyTier",
        limit: "transport",
      }),
      makeSample(t1, {
        liveCount: 2,
        bestId: "buyTier:drill",
        bestKind: "buyTier",
        limit: "transport",
      }),
    ];
    const seed2Log: RunLogData = {
      minutes: [makeMinute(t0, 0, "horses"), makeMinute(t1, 1, "horses")],
      buys: [makeBuy(t0, 0, "horses", "buyTier:drill", { earnSec: 500 })],
    };
    const aggregated = aggregatePolicyEras(
      { id: "casual-2x10", label: "Casual" },
      [
        { samples, log },
        { samples: seed2Samples, log: seed2Log },
      ],
    );
    expect(aggregated).toHaveLength(2);
    expect(aggregated[0]?.policyId).toBe("casual-2x10");
    expect(aggregated[0]?.typeEverBest).toEqual([]);
  });
});

describe("summarizeHorseStretch (#806)", () => {
  it("computes wagon stone share, mine-ahead share, and median carry/rock while excluding the first truck buy", () => {
    const log: RunLogData = {
      horseStretch: {
        startMs: 1 * DAY_MS,
        endMs: 3 * DAY_MS,
        startDay: 1,
        endDay: 3,
        endedByTruck: true,
      },
      minutes: [
        makeMinute(0.5 * DAY_MS, 0, "horses", {
          mineRockPerSec: 100,
          carryPerSec: 200,
        }),
        makeMinute(1 * DAY_MS, 1, "horses", {
          mineRockPerSec: 200,
          carryPerSec: 100,
        }),
        makeMinute(2 * DAY_MS, 2, "horses", {
          mineRockPerSec: 200,
          carryPerSec: 50,
        }),
        makeMinute(2.5 * DAY_MS, 3, "horses", {
          mineRockPerSec: 100,
          carryPerSec: 150,
        }),
        makeMinute(3 * DAY_MS, 4, "trucks", {
          mineRockPerSec: 100,
          carryPerSec: 500,
        }),
      ],
      buys: [
        makeBuy(1.2 * DAY_MS, 1, "horses", "buyVehicle:horseWagon", {
          deducted: { stones: 900_000 },
        }),
        makeBuy(2.2 * DAY_MS, 2, "horses", "buyTier:helper", {
          deducted: { stones: 100_000 },
        }),
        makeBuy(3 * DAY_MS, 4, "horses", "buyVehicle:truck", {
          deducted: { stones: 500_000 },
        }),
      ],
    };

    const summary = summarizeHorseStretch(log);
    expect(summary).toEqual({
      startDay: 1,
      endDay: 3,
      days: 2,
      minutes: 3,
      buys: 2,
      wagonStoneShare: 0.9,
      mineAheadOfCarryShare: 0.667,
      medianCarryToRock: 0.5,
    });

    const policyHorse = aggregatePolicyHorseStretch(
      { id: "casual-2x10", label: "Casual" },
      [summary, undefined],
    );
    expect(policyHorse?.wagonStoneShare).toBe(0.9);
    expect(summarizeHorseStretch({ minutes: [], buys: [] })).toBeUndefined();
  });
});

describe("findWeakStretches (#806)", () => {
  const meta = { policyId: "casual-2x10", label: "Casual", seed: 1 };

  it("requires >= 2 sittings AND >= 4 wall-clock hours", () => {
    const shortLog: RunLogData = {
      minutes: [
        makeMinute(0, 0, "horses", { liveCount: 1, limit: "transport" }),
        makeMinute(2 * HOUR_MS, 1, "horses", {
          liveCount: 1,
          limit: "transport",
        }),
      ],
      buys: [
        makeBuy(0, 0, "horses", "buyVehicle:horseWagon", { earnSec: 100 }),
        makeBuy(1 * HOUR_MS, 0, "horses", "buyVehicle:horseWagon", {
          earnSec: 100,
        }),
        makeBuy(2 * HOUR_MS, 1, "horses", "buyVehicle:horseWagon", {
          earnSec: 100,
        }),
      ],
    };
    expect(findWeakStretches(meta, shortLog)).toEqual([]);
  });

  it("detects monoculture, collapse, pinned limit, and mine>carry independently of order limit, merging contiguous sittings", () => {
    // 3 consecutive sittings spanning 12h with onHold limit (not transport),
    // mine>carry on 100% of minutes, liveCount<=1 on 100%, and 4 wagon buys >= 80% earnSec.
    const log: RunLogData = {
      minutes: [
        makeMinute(0, 0, "horses", {
          limit: "onHold",
          liveCount: 1,
          mineRockPerSec: 200,
          carryPerSec: 80,
        }),
        makeMinute(5 * HOUR_MS, 1, "horses", {
          limit: "onHold",
          liveCount: 1,
          mineRockPerSec: 220,
          carryPerSec: 90,
        }),
        makeMinute(12 * HOUR_MS, 2, "horses", {
          limit: "unordered",
          liveCount: 1,
          mineRockPerSec: 240,
          carryPerSec: 100,
        }),
      ],
      buys: [
        makeBuy(0, 0, "horses", "buyVehicle:horseWagon", { earnSec: 300 }),
        makeBuy(5 * HOUR_MS, 1, "horses", "buyVehicle:horseWagon", {
          earnSec: 300,
        }),
        makeBuy(12 * HOUR_MS, 2, "horses", "buyVehicle:horseWagon", {
          earnSec: 300,
        }),
        makeBuy(12 * HOUR_MS + 1000, 2, "horses", "buyTier:helper", {
          earnSec: 50,
        }),
      ],
    };

    const ruts = findWeakStretches(meta, log);
    const keys = ruts.map(weakStretchKey).sort();
    expect(keys).toEqual([
      "casual-2x10|horses|bottleneck|mine>carry",
      "casual-2x10|horses|collapse|live<=1",
      "casual-2x10|horses|monoculture|buyVehicle:horseWagon",
    ]);
    // Collapse, mine>carry, and monoculture (900/950 = 94.7% across sittings 0..2) all span 3 sittings.
    const byKind = new Map(ruts.map((rut) => [rut.flagKind, rut]));
    expect(byKind.get("collapse")).toMatchObject({
      sittings: 3,
      startDay: 0,
      endDay: 0.5,
    });
    expect(byKind.get("bottleneck")).toMatchObject({
      sittings: 3,
      startDay: 0,
      endDay: 0.5,
    });
    expect(byKind.get("monoculture")).toMatchObject({
      sittings: 3,
      startDay: 0,
      endDay: 0.5,
    });
  });

  it("detects pinned order-limit bottlenecks (transport/builders/good >= 85%)", () => {
    const log: RunLogData = {
      minutes: [
        makeMinute(0, 0, "trucks", {
          limit: "transport",
          liveCount: 3,
          mineRockPerSec: 100,
          carryPerSec: 200,
        }),
        makeMinute(5 * HOUR_MS, 1, "trucks", {
          limit: "transport",
          liveCount: 3,
          mineRockPerSec: 100,
          carryPerSec: 200,
        }),
      ],
      buys: [],
    };
    const ruts = findWeakStretches(meta, log);
    expect(ruts.map(weakStretchKey)).toEqual([
      "casual-2x10|trucks|bottleneck|transport",
    ]);
  });

  it("flags a 3-sitting X / XY / X monoculture even when each 2-sitting pair sits below 80%", () => {
    // Sitting 0: 100 X; Sitting 1: 50 X + 50 Y; Sitting 2: 100 X.
    // Pair (0,1) = 150/200 = 75%; pair (1,2) = 150/200 = 75%; triple (0,1,2) = 250/300 = 83.3%.
    const log: RunLogData = {
      minutes: [
        makeMinute(0, 0, "horses", {
          limit: "onHold",
          liveCount: 3,
          mineRockPerSec: 100,
          carryPerSec: 200,
        }),
        makeMinute(5 * HOUR_MS, 1, "horses", {
          limit: "onHold",
          liveCount: 3,
          mineRockPerSec: 100,
          carryPerSec: 200,
        }),
        makeMinute(10 * HOUR_MS, 2, "horses", {
          limit: "onHold",
          liveCount: 3,
          mineRockPerSec: 100,
          carryPerSec: 200,
        }),
      ],
      buys: [
        makeBuy(0, 0, "horses", "buyVehicle:horseWagon", { earnSec: 100 }),
        makeBuy(5 * HOUR_MS, 1, "horses", "buyVehicle:horseWagon", {
          earnSec: 50,
        }),
        makeBuy(5 * HOUR_MS + 1000, 1, "horses", "buyTier:helper", {
          earnSec: 50,
        }),
        makeBuy(10 * HOUR_MS, 2, "horses", "buyVehicle:horseWagon", {
          earnSec: 100,
        }),
      ],
    };
    const ruts = findWeakStretches(meta, log);
    expect(ruts.map(weakStretchKey)).toEqual([
      "casual-2x10|horses|monoculture|buyVehicle:horseWagon",
    ]);
    expect(ruts[0]?.sittings).toBe(3);
    expect(ruts[0]?.share).toBeCloseTo(250 / 300, 2);
  });
});
