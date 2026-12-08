import { describe, expect, it } from "vitest";
import { listActions, type ValueContext } from "../economy/actions";
import { withFactors } from "../economy/factors";
import { createMountain, type Mountain } from "../mountain";
import { PLAY_FACTORS } from "../part-switch";
import { actionsOnTable } from "./decide";
import { singleShareOf } from "./measures/singleShare";
import { scoreDecision } from "./score";

/** Two ten-minute sittings a day: what the old pacing sim's dad played (#738 moved it here). */
const DAD_SCHEDULE: ValueContext = {
  liveSeconds: 10 * 60,
  awaySeconds: 12 * 60 * 60 - 10 * 60,
};

/** A fresh mine with one worker on drilling, one on haulage and one free: hoisting would start the line. */
function readyToLift(): Mountain {
  const start = createMountain();
  return {
    ...start,
    owned: { ...start.owned, helper: 3 },
    jobs: { ...start.jobs, drilling: 1, haulage: 1 },
    stock: { ...start.stock, stones: 100 },
  };
}

describe("scoreDecision", () => {
  it("gives singleShare 1 when the only move on the table pays", () => {
    const sample = scoreDecision({
      mountain: readyToLift(),
      now: 0,
      context: DAD_SCHEDULE,
      actions: [{ kind: "placeWorker", job: "hoisting", count: 1 }],
      atMs: 0,
    });
    expect(sample.liveCount).toBe(1);
    expect(sample.stretch.value.liveCount).toBe(1);
    expect(sample.affordableLive).toBe(1);
    expect(sample.stretch.value.affordableLive).toBe(1);
    expect(sample.waitToAffordSec).toBe(0);
    expect(sample.bestId).toBe("placeWorker:hoisting");
    expect(sample.nextPaybackRatio).toBe(Number.POSITIVE_INFINITY);
    expect(singleShareOf([sample])).toBe(1);
    expect(singleShareOf([sample], "value")).toBe(1);
  });

  it("scores the whole table when the caller does not pass one", () => {
    const mountain = readyToLift();
    const sample = scoreDecision({
      mountain,
      now: 0,
      context: DAD_SCHEDULE,
      atMs: 0,
    });
    expect([...sample.optionKinds].sort()).toEqual(
      [
        ...new Set(listActions(mountain, 0).map((action) => action.kind)),
      ].sort(),
    );
    expect(sample.optionKinds.length).toBeGreaterThan(1);
    expect(sample.liveCount).toBe(1);
    // Nobody hoists yet, so the line moves nothing.
    expect(sample.crewPerSec).toBe(0);
  });

  it("treats a free improvement as infinitely good per stone", () => {
    const mountain = readyToLift();
    const helpful = scoreDecision({
      mountain,
      now: 0,
      context: DAD_SCHEDULE,
      actions: [{ kind: "placeWorker", job: "hoisting", count: 1 }],
      atMs: 0,
    });
    expect(helpful.stretch.value.bestId).toBe("placeWorker:hoisting");
    expect(helpful.stretch.value.liveCount).toBe(1);
    expect(helpful.bestId).toBe("placeWorker:hoisting");
    expect(helpful.waitToAffordSec).toBe(0);

    const useless = scoreDecision({
      mountain,
      now: 0,
      context: DAD_SCHEDULE,
      actions: [{ kind: "placeWorker", job: "drilling", count: 1 }],
      atMs: 1,
    });
    expect(useless.stretch.value.liveCount).toBe(0);
    expect(useless.liveCount).toBe(0);
  });

  it("picks buyVehicle:horseWagon on the spend table when mine digs more than wagons carry", () => {
    withFactors(PLAY_FACTORS, () => {
      const start = createMountain();
      const capped: Mountain = {
        ...start,
        owned: { ...start.owned, helper: 11, cart: 2, hoist: 2, drill: 2 },
        fleet: { horseWagon: 1, truck: 0, train: 0 },
        jobs: {
          ...start.jobs,
          drilling: 3,
          haulage: 3,
          hoisting: 3,
          driving: 1,
          building: 1,
        },
        stock: { ...start.stock, stones: 5_000 },
      };
      const table = actionsOnTable(capped, 0);
      const sample = scoreDecision({
        mountain: capped,
        now: 0,
        context: DAD_SCHEDULE,
        stretchActions: table,
        atMs: 0,
      });
      expect(sample.stretch.payback.bestId).toBe("buyVehicle:horseWagon");
      expect(sample.stretch.payback.bestKind).toBe("buyVehicle");
      expect(sample.stretch.value.bestId).toBe("buyVehicle:horseWagon");
      expect(sample.stretch.payback.affordableLive).toBeGreaterThanOrEqual(1);
      expect(sample.stretch.payback.waitToAffordSec).toBe(0);
      expect(sample.stretchOptionKinds).toContain("buyVehicle");
      expect(sample.stretchOptionKinds).toContain("buyTier");
      expect(sample.stretchOptionKinds).not.toContain("placeWorker");
    });
  });

  it("uses multi-good waitToAffordSec and affordable for brick-priced expandStockyard", () => {
    withFactors(PLAY_FACTORS, () => {
      const start = createMountain();
      // Plenty of stones (10M), NOT enough brick (0 < 150,000) to expand stockyard.
      const m: Mountain = {
        ...start,
        operational: ["lightTower"],
        owned: { ...start.owned, helper: 25, cart: 2, hoist: 2, drill: 2 },
        fleet: { horseWagon: 15, truck: 0, train: 0 },
        // Two kilns (48/s rock demand) leave positive stone income under Option A
        // pithead priority (#821; 5 kilns took 120/s > 114/s hoist lift), so
        // brick = 0 < 150K remains the exact shortfall behind waitToAffordSec > 0.
        makers: { ...start.makers, kiln: 2 },
        jobs: {
          ...start.jobs,
          drilling: 4,
          haulage: 4,
          hoisting: 4,
          driving: 15,
          kilns: 2,
          building: 1,
        },
        stock: { ...start.stock, stones: 5_900_000, brick: 0 },
      };
      const sample = scoreDecision({
        mountain: m,
        now: 0,
        context: DAD_SCHEDULE,
        actions: [{ kind: "expandStockyard" }],
        stretchActions: [{ kind: "expandStockyard" }],
        atMs: 0,
      });
      expect(sample.stretch.payback.bestId).toBe("expandStockyard");
      expect(sample.stretch.payback.bestKind).toBe("expandStockyard");
      expect(sample.stretch.payback.affordableLive).toBe(0);
      expect(sample.stretch.payback.waitToAffordSec).toBeGreaterThan(0);
      expect(sample.stretch.value.bestId).toBe("expandStockyard");
      expect(sample.stretch.value.affordableLive).toBe(0);
    });
  });
});
