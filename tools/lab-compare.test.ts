import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatRunLogNdjson } from "../src/lab/run-log";
import {
  compareReports,
  executeCompare,
  parseCompareArgs,
  parseSliceSpec,
  renderCompareMarkdown,
  type StoredReportJson,
} from "./lab-compare";

describe("lab:compare CLI argument and slice parsing (#806)", () => {
  it("parses all three modes and rejects invalid combinations", () => {
    expect(
      parseCompareArgs([
        "--policy",
        "casual-2x10",
        "--seeds",
        "1",
        "--until",
        "warehouse",
        "--factors",
        "vehicle.horseWagon.carries=1.5",
      ]),
    ).toMatchObject({
      kind: "experiment",
      policyIds: ["casual-2x10"],
      seeds: 1,
      until: "warehouse",
      factors: { "vehicle.horseWagon.carries": 1.5 },
      json: false,
    });

    expect(
      parseCompareArgs([
        "--base",
        "reports/a",
        "--head",
        "reports/b",
        "--json",
      ]),
    ).toEqual({
      kind: "dirs",
      baseDir: "reports/a",
      headDir: "reports/b",
      json: true,
    });

    expect(
      parseCompareArgs(["--slice", "horse-stretch", "--in", "reports"]),
    ).toMatchObject({
      kind: "slice",
      slice: { kind: "horse-stretch" },
      inDir: "reports",
    });

    expect(parseSliceSpec("era:horses")).toEqual({
      kind: "era",
      era: "horses",
    });
    expect(parseSliceSpec("days:2..8")).toEqual({
      kind: "days",
      startDay: 2,
      endDay: 8,
    });
    expect(parseSliceSpec("era:mars")).toBeUndefined();
    expect(parseSliceSpec("days:8..2")).toBeUndefined();
    expect(parseCompareArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseCompareArgs([]).kind).toBe("error");
    expect(parseCompareArgs(["--base", "reports/a"]).kind).toBe("error");
    expect(parseCompareArgs(["--slice", "horse-stretch"]).kind).toBe("error");
    expect(parseCompareArgs(["--until", "rocket"]).kind).toBe("error");
    expect(
      parseCompareArgs([
        "--base",
        "reports/a",
        "--head",
        "reports/b",
        "--factors",
        "a=1",
      ]).kind,
    ).toBe("error");
    expect(
      parseCompareArgs([
        "--slice",
        "era:horses",
        "--in",
        "reports",
        "--until",
        "warehouse",
      ]).kind,
    ).toBe("error");
    expect(parseCompareArgs(["--in", "reports"]).kind).toBe("error");
  });
});

describe("compareReports and saved-dir / slice modes (#806)", () => {
  const baseReport: StoredReportJson = {
    seeds: [1],
    days: 10,
    rows: [{ id: "casual-2x10", label: "Casual", finishDay: 9.5 }],
    eras: [
      {
        policyId: "casual-2x10",
        label: "Casual",
        era: "horses",
        days: 4,
        liveMedian: 1,
        dominantShare: 0.9,
        dominantId: "buyVehicle:horseWagon",
        longestDeadStretch: 12,
        transportLimit: 0.8,
        topSpendId: "buyVehicle:horseWagon",
        topSpendShare: 0.95,
      },
    ],
    horseStretch: [
      {
        policyId: "casual-2x10",
        label: "Casual",
        startDay: 1,
        endDay: 4,
        days: 3,
        wagonStoneShare: 0.96,
        mineAheadOfCarryShare: 0.92,
        medianCarryToRock: 0.4,
      },
    ],
    weakStretches: [
      {
        policyId: "casual-2x10",
        label: "Casual",
        seed: 1,
        era: "horses",
        flagKind: "monoculture",
        subject: "buyVehicle:horseWagon",
        startDay: 1,
        endDay: 4,
        sittings: 6,
        share: 0.95,
      },
      {
        policyId: "casual-2x10",
        label: "Casual",
        seed: 1,
        era: "horses",
        flagKind: "bottleneck",
        subject: "mine>carry",
        startDay: 1,
        endDay: 4,
        sittings: 6,
        share: 0.92,
      },
    ],
    ledger: [
      {
        policyId: "casual-2x10",
        seed: 1,
        finishDay: 9.5,
        buildings: { lightTower: 1.5, warehouse: 4.2 },
      },
    ],
  };

  const headReport: StoredReportJson = {
    ...baseReport,
    rows: [{ id: "casual-2x10", label: "Casual", finishDay: 8.0 }],
    horseStretch: [
      {
        policyId: "casual-2x10",
        label: "Casual",
        startDay: 1,
        endDay: 2.5,
        days: 1.5,
        wagonStoneShare: 0.72,
        mineAheadOfCarryShare: 0.65,
        medianCarryToRock: 0.75,
      },
    ],
    weakStretches: [
      {
        policyId: "casual-2x10",
        label: "Casual",
        seed: 1,
        era: "horses",
        flagKind: "monoculture",
        subject: "buyVehicle:horseWagon",
        startDay: 1,
        endDay: 2.5,
        sittings: 3,
        share: 0.82,
      },
      {
        policyId: "casual-2x10",
        label: "Casual",
        seed: 1,
        era: "trucks",
        flagKind: "collapse",
        subject: "live<=1",
        startDay: 5,
        endDay: 6,
        sittings: 2,
        share: 0.85,
      },
    ],
    ledger: [
      {
        policyId: "casual-2x10",
        seed: 1,
        finishDay: 8.0,
        buildings: { lightTower: 1.4, warehouse: 3.1 },
      },
    ],
  };

  it("computes milestone, era, horse-stretch, and weak-stretch added/resolved/shortened diffs", () => {
    const diff = compareReports(baseReport, headReport);
    expect(
      diff.milestones.find((row) => row.milestone === "warehouse")?.delta,
    ).toBeCloseTo(-1.1, 2);
    expect(diff.horseStretch[0]?.wagonStoneShareDelta).toBeCloseTo(-0.24, 2);
    expect(diff.weakStretches.added).toHaveLength(1);
    expect(diff.weakStretches.resolved).toHaveLength(1);
    expect(diff.weakStretches.shortened).toHaveLength(1);
    expect(diff.weakStretches.shortened[0]?.deltaDays).toBeCloseTo(-1.5, 2);

    const md = renderCompareMarkdown(diff, "Test diff");
    expect(md).toContain("## Milestones");
    expect(md).toContain("## Horse stretch (deltas)");
    expect(md).toContain(
      "resolved: casual-2x10 [horses] bottleneck:mine>carry",
    );
    expect(md).toContain(
      "shortened: casual-2x10 [horses] monoculture:buyVehicle:horseWagon",
    );

    // Splitting a 3-day rut into two stretches totaling 3.5 days on seed 1
    // must NOT be misreported as shortened.
    const splitHead: StoredReportJson = {
      ...headReport,
      weakStretches: [
        {
          policyId: "casual-2x10",
          label: "Casual",
          seed: 1,
          era: "horses",
          flagKind: "monoculture",
          subject: "buyVehicle:horseWagon",
          startDay: 1,
          endDay: 2.5,
          sittings: 2,
          share: 0.85,
        },
        {
          policyId: "casual-2x10",
          label: "Casual",
          seed: 1,
          era: "horses",
          flagKind: "monoculture",
          subject: "buyVehicle:horseWagon",
          startDay: 3,
          endDay: 5,
          sittings: 3,
          share: 0.85,
        },
      ],
    };
    expect(
      compareReports(baseReport, splitHead).weakStretches.shortened,
    ).toEqual([]);
  });

  it("reads saved report directories and streams NDJSON slices for --in and --base/--head", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "lab-compare-test-"));
    try {
      const baseDir = path.join(root, "base");
      const headDir = path.join(root, "head");
      mkdirSync(path.join(baseDir, "lab-log"), { recursive: true });
      mkdirSync(path.join(headDir, "lab-log"), { recursive: true });
      writeFileSync(
        path.join(baseDir, "strategy-lab.json"),
        JSON.stringify(baseReport),
      );
      writeFileSync(
        path.join(headDir, "strategy-lab.json"),
        JSON.stringify(headReport),
      );

      const ndjson = formatRunLogNdjson(
        {
          sha: "abc",
          date: "2026-12-02",
          policy: "casual-2x10",
          seed: 1,
          factors: {},
          days: 10,
          until: null,
          finishDay: 9.5,
        },
        {
          horseStretch: {
            startMs: 1000,
            endMs: 3000,
            startDay: 1,
            endDay: 3,
            endedByTruck: true,
          },
          minutes: [
            {
              type: "minute",
              atMs: 1000,
              day: 1,
              sitting: 1,
              era: "horses",
              limit: "transport",
              mineRockPerSec: 200,
              carryPerSec: 80,
              cityDeliverPerSec: 80,
              spent: { stones: 300_000 },
              spentBy: { "buyVehicle:horseWagon": { stones: 300_000 } },
              bestId: "buyVehicle:horseWagon",
              liveCount: 1,
              close: ["buyVehicle:horseWagon"],
              table: [["buyVehicle:horseWagon", 50, true]],
            },
          ],
          buys: [
            {
              type: "buy",
              atMs: 1000,
              day: 1,
              sitting: 1,
              era: "horses",
              bundleId: 1,
              actionId: "buyVehicle:horseWagon",
              kind: "buyVehicle",
              deducted: { stones: 300_000 },
              stickerPrice: { stones: 300_000 },
              earnSec: 400,
              bestId: "buyVehicle:horseWagon",
              close: ["buyVehicle:horseWagon"],
            },
          ],
        },
      );
      writeFileSync(
        path.join(baseDir, "lab-log", "casual-2x10-seed1.ndjson"),
        ndjson,
      );
      writeFileSync(
        path.join(headDir, "lab-log", "casual-2x10-seed1.ndjson"),
        ndjson,
      );

      // Mode 2: saved report dirs
      const dirMd = await executeCompare({
        kind: "dirs",
        baseDir,
        headDir,
        json: false,
      });
      expect(dirMd).toContain("warehouse");

      // Mode 2 & Mode 3 refuse comparing a cut-short --until run against a full run or another stop.
      const untilDir = mkdtempSync(path.join(tmpdir(), "lab-compare-until-"));
      try {
        writeFileSync(
          path.join(untilDir, "strategy-lab.json"),
          JSON.stringify({ ...baseReport, until: "warehouse" }),
        );
        mkdirSync(path.join(untilDir, "lab-log"), { recursive: true });
        writeFileSync(
          path.join(untilDir, "lab-log", "casual-2x10-seed1.ndjson"),
          ndjson.replace('"until":null', '"until":"warehouse"'),
        );
        await expect(
          executeCompare({
            kind: "dirs",
            baseDir,
            headDir: untilDir,
            json: false,
          }),
        ).rejects.toThrow(/stopped early at warehouse; not comparable/i);
        await expect(
          executeCompare({
            kind: "dirs",
            baseDir: untilDir,
            headDir: baseDir,
            json: false,
          }),
        ).rejects.toThrow(/stopped early at warehouse; not comparable/i);
        await expect(
          executeCompare({
            kind: "slice",
            slice: { kind: "era", era: "horses" },
            baseDir,
            headDir: untilDir,
            policyIds: [],
            json: false,
          }),
        ).rejects.toThrow(/stopped early at warehouse; not comparable/i);
        // Same --until stop on both sides is comparable in both Mode 2 and Mode 3.
        const sameUntilMd = await executeCompare({
          kind: "dirs",
          baseDir: untilDir,
          headDir: untilDir,
          json: false,
        });
        expect(sameUntilMd).toContain("Lab compare:");
        const sameUntilSlice = await executeCompare({
          kind: "slice",
          slice: { kind: "era", era: "horses" },
          baseDir: untilDir,
          headDir: untilDir,
          policyIds: [],
          json: false,
        });
        expect(sameUntilSlice).toContain("# Slice diff: era:horses");
      } finally {
        rmSync(untilDir, { recursive: true, force: true });
      }

      // Mode 3 refuses JSON-only (--no-log) until dirs and dirs without .ndjson logs.
      const noLogUntilDir = mkdtempSync(
        path.join(tmpdir(), "lab-compare-nolog-until-"),
      );
      const noLogFullDir = mkdtempSync(
        path.join(tmpdir(), "lab-compare-nolog-full-"),
      );
      try {
        writeFileSync(
          path.join(noLogUntilDir, "strategy-lab.json"),
          JSON.stringify({ ...baseReport, until: "warehouse" }),
        );
        writeFileSync(
          path.join(noLogFullDir, "strategy-lab.json"),
          JSON.stringify(baseReport),
        );
        await expect(
          executeCompare({
            kind: "slice",
            slice: { kind: "era", era: "research" },
            baseDir,
            headDir: noLogUntilDir,
            policyIds: [],
            json: false,
          }),
        ).rejects.toThrow(/stopped early at warehouse; not comparable/i);
        await expect(
          executeCompare({
            kind: "slice",
            slice: { kind: "era", era: "horses" },
            baseDir,
            headDir: noLogFullDir,
            policyIds: [],
            json: false,
          }),
        ).rejects.toThrow(/No \.ndjson logs found/);
        await expect(
          executeCompare({
            kind: "slice",
            slice: { kind: "horse-stretch" },
            inDir: baseDir,
            policyIds: ["no-such-policy"],
            json: false,
          }),
        ).rejects.toThrow(/No \.ndjson logs for --policy no-such-policy/);
      } finally {
        rmSync(noLogUntilDir, { recursive: true, force: true });
        rmSync(noLogFullDir, { recursive: true, force: true });
      }

      // Mode 3: --slice --in (JSON)
      const sliceJson = JSON.parse(
        await executeCompare({
          kind: "slice",
          slice: { kind: "horse-stretch" },
          inDir: baseDir,
          policyIds: ["casual-2x10"],
          json: true,
        }),
      ) as {
        readonly minutes: number;
        readonly buys: number;
        readonly topBuys: readonly {
          readonly actionId: string;
          readonly stoneShare: number;
        }[];
      };
      expect(sliceJson.minutes).toBe(1);
      expect(sliceJson.buys).toBe(1);
      expect(sliceJson.topBuys[0]).toMatchObject({
        actionId: "buyVehicle:horseWagon",
        stoneShare: 1,
      });

      // Mode 3: days:a..b slice
      const daysSlice = JSON.parse(
        await executeCompare({
          kind: "slice",
          slice: { kind: "days", startDay: 0.5, endDay: 1.5 },
          inDir: baseDir,
          policyIds: [],
          json: true,
        }),
      ) as { readonly minutes: number; readonly buys: number };
      expect(daysSlice).toMatchObject({ minutes: 1, buys: 1 });

      // Mode 3: --slice --base --head (Markdown includes bottlenecks, top buys, and close options)
      const sliceDiffMd = await executeCompare({
        kind: "slice",
        slice: { kind: "era", era: "horses" },
        baseDir,
        headDir,
        policyIds: [],
        json: false,
      });
      expect(sliceDiffMd).toContain("# Slice diff: era:horses");
      expect(sliceDiffMd).toContain("## Bottlenecks (base vs head)");
      expect(sliceDiffMd).toContain("## Top buys (base vs head)");
      expect(sliceDiffMd).toContain("## Close-option frequency (base vs head)");

      // Missing directory fails loudly.
      await expect(
        executeCompare({
          kind: "slice",
          slice: { kind: "horse-stretch" },
          inDir: path.join(root, "does-not-exist"),
          policyIds: [],
          json: true,
        }),
      ).rejects.toThrow(/Missing log directory/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs a real factor experiment with --until lightTower", async () => {
    const output = await executeCompare({
      kind: "experiment",
      policyIds: ["five-min-a-day"],
      seeds: 1,
      days: 1,
      until: "lightTower",
      factors: { "vehicle.horseWagon.carries": 1.5 },
      jobs: 1,
      json: true,
    });
    const parsed = JSON.parse(output) as {
      readonly milestones: readonly unknown[];
      readonly eras: readonly unknown[];
    };
    expect(parsed.milestones.length).toBeGreaterThan(0);
    expect(parsed.eras.length).toBeGreaterThan(0);
  }, 30_000);
});
