import { describe, expect, it } from "vitest";
import { withFactors } from "../economy/factors";
import { createMountain } from "../mountain";
import { PLAY_FACTORS } from "../part-switch";
import casual from "./fresh-policies/casual-2x10";
import { freshPolicy } from "./plain";
import { fixDelayMs } from "./policy";
import { NOT_FRESH, runDone, runPolicy, untilBuildingOperational } from "./run";
import { createWorld } from "./world";
import {
  FIX_FAST_MS,
  FIX_SLOW_MS,
  MS_PER_SECOND,
  jitteredGap,
} from "./targets";

describe("a fresh mine's run (#655)", () => {
  it("ends when the last building built so far stands", () => {
    // Part 1 alone: its last building is the Light Tower.
    const start = createMountain();
    expect(runDone(start)).toBe(false);
    expect(runDone({ ...start, operational: ["lightTower"] })).toBe(true);
  });

  it("throws when the caller forgot the game's factors", () => {
    expect(() =>
      runPolicy({ policy: casual, seed: 1, maxLiveSeconds: 1 }),
    ).toThrow(NOT_FRESH);
  });

  it("plays the game's dad: he orders in his first second", () => {
    withFactors(PLAY_FACTORS, () => {
      const run = runPolicy({ policy: casual, seed: 1, maxLiveSeconds: 1 });
      expect(run.world.mountain.project.kind).not.toBe("unordered");
    });
  });

  it("stops when the caller says the second is enough", () => {
    withFactors(PLAY_FACTORS, () => {
      const run = runPolicy({
        policy: casual,
        seed: 1,
        maxLiveSeconds: 10,
        until: (world) => world.clock >= 2 * MS_PER_SECOND,
      });
      expect(run.world.clock).toBe(2 * MS_PER_SECOND);
    });
  });

  it("does not pay the gap once the live seconds are used up", () => {
    const brief = freshPolicy({
      id: "brief",
      label: "One minute",
      kind: "extreme",
      sessionsPerDay: 2,
      minutesPerSession: 1,
      moves: "once",
    });
    withFactors(PLAY_FACTORS, () => {
      const run = runPolicy({ policy: brief, seed: 1, maxLiveSeconds: 60 });
      expect(run.world.clock).toBe(60 * MS_PER_SECOND);
    });
  });

  it("stamps finishDay, records buys, and stops after the session when the last building is operational", () => {
    const brief = freshPolicy({
      id: "brief",
      label: "One minute",
      kind: "extreme",
      sessionsPerDay: 2,
      minutesPerSession: 1,
      moves: "once",
    });
    const base = createMountain();
    const done = {
      ...base,
      stock: { ...base.stock, stones: 500 },
      operational: [
        "lightTower",
        "warehouse",
        "foundry",
        "researchLab",
        "railDepot",
      ] as const,
    };
    withFactors(PLAY_FACTORS, () => {
      const run = runPolicy({
        policy: brief,
        seed: 1,
        maxDays: 2,
        mountain: done,
      });
      expect(run.finishDay).toBeGreaterThan(0);
      expect(run.buys.length).toBeGreaterThan(0);
      expect(run.world.clock).toBe(
        60 * MS_PER_SECOND + brief.schedule.gapMs(0, 1),
      );
    });
  });

  it("stops when until triggers after an away gap and supports never fixing trouble", () => {
    const base = freshPolicy({
      id: "brief-never",
      label: "One minute, never fixes",
      kind: "extreme",
      sessionsPerDay: 2,
      minutesPerSession: 1,
      moves: "once",
    });
    const policy = {
      ...base,
      params: { ...base.params, trouble: "never" as const },
    };
    withFactors(PLAY_FACTORS, () => {
      const run = runPolicy({
        policy,
        seed: 1,
        maxDays: 2,
        until: (world) => world.clock > 60 * MS_PER_SECOND,
      });
      expect(run.finishDay).toBeUndefined();
      expect(run.world.clock).toBe(
        60 * MS_PER_SECOND + policy.schedule.gapMs(0, 1),
      );
    });
    const oneSitting = freshPolicy({
      id: "brief-one",
      label: "One sitting a day",
      kind: "extreme",
      sessionsPerDay: 1,
      minutesPerSession: 1,
      moves: "once",
    });
    withFactors(PLAY_FACTORS, () => {
      const completed = runPolicy({
        policy: oneSitting,
        seed: 1,
        maxDays: 1,
      });
      expect(completed.finishDay).toBeUndefined();
      expect(completed.world.clock).toBe(
        60 * MS_PER_SECOND + oneSitting.schedule.gapMs(0, 1),
      );
    });
  });

  it("fires onBundleStart, onMove, and onAway with sitting and away duration (#806)", () => {
    const oneSitting = freshPolicy({
      id: "brief-hook",
      label: "Hook check",
      kind: "extreme",
      sessionsPerDay: 1,
      minutesPerSession: 1,
      moves: "once",
    });
    withFactors(PLAY_FACTORS, () => {
      let bundles = 0;
      const moveSittings: number[] = [];
      const awayDurations: number[] = [];
      runPolicy({
        policy: oneSitting,
        seed: 1,
        maxDays: 1,
        onBundleStart() {
          bundles += 1;
        },
        onMove(event) {
          moveSittings.push(event.sitting);
        },
        onAway(_world, awayMs) {
          awayDurations.push(awayMs);
        },
      });
      expect(bundles).toBeGreaterThan(0);
      expect(moveSittings.length).toBeGreaterThan(0);
      expect(moveSittings.every((s) => s === 0)).toBe(true);
      expect(awayDurations).toEqual([oneSitting.schedule.gapMs(0, 1)]);

      const stopAtWarehouse = untilBuildingOperational("warehouse");
      const start = createWorld(1);
      expect(stopAtWarehouse(start)).toBe(false);
      expect(
        stopAtWarehouse({
          ...start,
          mountain: {
            ...start.mountain,
            operational: ["lightTower", "warehouse"],
          },
        }),
      ).toBe(true);
    });
  });
});

describe("jitteredGap", () => {
  it("returns base unchanged when jitter is zero and slides deterministically when positive", () => {
    expect(jitteredGap(1000, 0, 1, 0)).toBe(1000);
    const first = jitteredGap(10_000, 0.1, 1, 0);
    expect(first).toBe(jitteredGap(10_000, 0.1, 1, 0));
    expect(first).toBeGreaterThanOrEqual(9_000);
    expect(first).toBeLessThanOrEqual(11_000);
    expect(jitteredGap(10_000, 0.1, 2, 0)).not.toBe(first);
    expect(jitteredGap(100, 2, 1, 0)).toBeGreaterThanOrEqual(0);
  });
});

describe("fixing trouble", () => {
  it("waits the dad's delay, or never fixes", () => {
    expect(fixDelayMs("fast")).toBe(FIX_FAST_MS);
    expect(fixDelayMs("slow")).toBe(FIX_SLOW_MS);
    expect(fixDelayMs("never")).toBeUndefined();
  });
});
