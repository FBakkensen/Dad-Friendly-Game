import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CI_SEEDS, DEFAULT_MAX_DAYS, LOCAL_SEEDS } from "../src/lab/targets";
import {
  LEDGER_PATH,
  executeLab,
  ledgerVerdict,
  parseLabArgs,
  seedsFromCount,
} from "./strategy-lab";

describe("strategy lab command", () => {
  it("defaults to the seed count and the day cap in targets.ts", () => {
    const parsed = parseLabArgs([]);
    expect(parsed).toEqual({
      kind: "run",
      policyIds: [],
      seeds: LOCAL_SEEDS,
      days: DEFAULT_MAX_DAYS,
      outDir: "reports",
      factors: {},
      ledger: "off",
    });
    expect(seedsFromCount(LOCAL_SEEDS)).toHaveLength(LOCAL_SEEDS);
    expect(seedsFromCount(CI_SEEDS)).toHaveLength(CI_SEEDS);
    expect(seedsFromCount(LOCAL_SEEDS)[0]).toBe(1);
    expect(seedsFromCount(LOCAL_SEEDS).at(-1)).toBe(LOCAL_SEEDS);
    expect(parseLabArgs(["--ci"])).toMatchObject({
      kind: "run",
      seeds: CI_SEEDS,
    });
    expect(parseLabArgs(["--ci", "--seeds", "1"])).toMatchObject({
      kind: "run",
      seeds: 1,
    });
  });

  it("reads flags and rejects a bad one", () => {
    expect(
      parseLabArgs(["--policy", "hoarder", "--seeds", "1", "--days", "4"]),
    ).toMatchObject({
      kind: "run",
      policyIds: ["hoarder"],
      seeds: 1,
      days: 4,
    });
    expect(parseLabArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseLabArgs(["--seeds", "0"]).kind).toBe("error");
    expect(parseLabArgs(["--policy"]).kind).toBe("error");
    expect(parseLabArgs(["--nope"]).kind).toBe("error");
  });

  it("reads sweep factors for every run, and rejects a bad pair (#534)", () => {
    expect(
      parseLabArgs(["--factors", "price.cart=2,layer.3.cart.hardness=0.8"]),
    ).toMatchObject({
      kind: "run",
      factors: { "price.cart": 2, "layer.3.cart.hardness": 0.8 },
    });
    expect(
      parseLabArgs(["--factors", "a=.5,b=1e-3", "--factors", "c=2"]),
    ).toMatchObject({ factors: { a: 0.5, b: 0.001, c: 2 } });
    expect(
      parseLabArgs(["--factors", "recipe.iron-rails.cost=0.5"]),
    ).toMatchObject({ factors: { "recipe.iron-rails.cost": 0.5 } });
    expect(parseLabArgs(["--factors"]).kind).toBe("error");
    expect(parseLabArgs(["--factors", "price.cart"]).kind).toBe("error");
    expect(parseLabArgs(["--factors", "price.cart=x"]).kind).toBe("error");
  });

  it("refuses fresh.off and line.off by name: the fresh mine is the only mine (#739)", () => {
    for (const value of ["0", "1", "0.5"]) {
      expect(parseLabArgs(["--factors", `fresh.off=${value}`])).toEqual({
        kind: "error",
        message:
          "fresh.off no longer exists: the fresh mine is the only mine (#739).",
      });
      expect(parseLabArgs(["--factors", `line.off=${value}`])).toEqual({
        kind: "error",
        message:
          "line.off no longer exists: the fresh mine is the only mine (#739).",
      });
    }
    expect(
      parseLabArgs(["--factors", "a=2", "--factors", "line.off=0"]).kind,
    ).toBe("error");
  });

  it("--factors part2.off=1 runs and --ledger check refuses it", async () => {
    expect(
      parseLabArgs(["--ci", "--ledger", "check", "--factors", "part2.off=1"])
        .kind,
    ).toBe("error");
    const outDir = mkdtempSync(path.join(tmpdir(), "strategy-lab-"));
    const parsed = parseLabArgs([
      "--policy",
      "five-min-a-day",
      "--seeds",
      "1",
      "--days",
      "1",
      "--factors",
      "part2.off=1",
      "--out",
      outDir,
    ]);
    expect(parsed.kind).toBe("run");
    if (parsed.kind !== "run") {
      return;
    }
    const { markdown, ledger } = await executeLab(parsed);
    expect(markdown).toContain("Factors: part2.off=1");
    // Part 1 only: the Light Tower is the last building.
    expect(ledger).toContain("| The Light Tower |");
    expect(ledger).not.toContain("The Warehouse");
  });

  it("checks or writes the pacing ledger only on the gate's run (#554)", () => {
    expect(parseLabArgs(["--ci", "--ledger", "check"])).toMatchObject({
      kind: "run",
      ledger: "check",
    });
    expect(parseLabArgs(["--ci", "--ledger", "write"])).toMatchObject({
      ledger: "write",
    });
    expect(parseLabArgs(["--ci", "--ledger", "maybe"]).kind).toBe("error");
    expect(parseLabArgs(["--ledger", "check"]).kind).toBe("error");
    expect(
      parseLabArgs(["--ci", "--ledger", "check", "--policy", "hoarder"]).kind,
    ).toBe("error");
    expect(
      parseLabArgs(["--ci", "--ledger", "check", "--factors", "price.cart=2"])
        .kind,
    ).toBe("error");
    expect(
      parseLabArgs(["--ci", "--ledger", "check", "--days", "4"]).kind,
    ).toBe("error");
  });

  it("passes a matching ledger, and fails a moved or missing one with the diff (#554)", () => {
    const committed = "# Pacing ledger\n\n| alpha | 1 | 5.00 |\n";
    expect(ledgerVerdict(committed, committed).code).toBe(0);
    const moved = ledgerVerdict(
      committed,
      "# Pacing ledger\n\n| alpha | 1 | 5.25 |\n",
    );
    expect(moved.code).toBe(1);
    expect(moved.lines).toEqual(
      expect.arrayContaining([
        "- | alpha | 1 | 5.00 |",
        "+ | alpha | 1 | 5.25 |",
      ]),
    );
    expect(moved.lines.join("\n")).toContain("npm run lab:ledger");
    expect(
      ledgerVerdict(
        "# Pacing ledger\n\n| beta | 1 |\n| alpha | 1 |\n",
        "# Pacing ledger\n\n| alpha | 1 |\n| beta | 1 |\n",
      ).code,
    ).toBe(1);
    const missing = ledgerVerdict(undefined, committed);
    expect(missing.code).toBe(1);
    expect(missing.lines[0]).toContain(LEDGER_PATH);
  });

  it("writes a markdown and json report for one short policy", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "strategy-lab-"));
    const parsed = parseLabArgs([
      "--policy",
      "five-min-a-day",
      "--seeds",
      "1",
      "--days",
      "1",
      "--out",
      outDir,
    ]);
    expect(parsed.kind).toBe("run");
    if (parsed.kind !== "run") {
      return;
    }
    const { markdown, checks } = await executeLab(parsed);
    // The five-day floor holds: one day does not reach the Foundry's roof,
    // and the slice has no ceiling (#675).
    expect(checks.map((check) => [check.targetId, check.pass])).toEqual([
      ["slice-five-days", true],
    ]);
    expect(markdown).not.toContain("Factors:");
    expect(markdown).toContain("Five minutes a day");
    expect(markdown).toContain("Finish day");
    expect(markdown).not.toContain("Casual, two 10-minute sittings");
    const written = readFileSync(path.join(outDir, "strategy-lab.md"), "utf8");
    expect(written).toBe(markdown);
    const json = JSON.parse(
      readFileSync(path.join(outDir, "strategy-lab.json"), "utf8"),
    ) as { readonly rows: readonly { readonly id: string }[] };
    expect(json.rows.map((row) => row.id)).toEqual(["five-min-a-day"]);
    const ledger = readFileSync(path.join(outDir, "pacing-ledger.md"), "utf8");
    expect(ledger).toContain("| five-min-a-day | 1 |");
    // The gate's run plays part 2: the Warehouse is a column.
    expect(ledger).toContain("| The Light Tower | The Warehouse |");
  });

  it("names --factors in the report, and reads the line the fresh mine plays (#534, #737)", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "strategy-lab-"));
    const parsed = parseLabArgs([
      "--policy",
      "five-min-a-day",
      "--seeds",
      "1",
      "--days",
      "1",
      "--factors",
      "price.cart=1",
      "--out",
      outDir,
    ]);
    expect(parsed.kind).toBe("run");
    if (parsed.kind !== "run") {
      return;
    }
    const { markdown } = await executeLab(parsed);
    expect(markdown).toContain("Factors: price.cart=1");
    expect(markdown).toContain("Longest run on one narrow stage");
    const json = JSON.parse(
      readFileSync(path.join(outDir, "strategy-lab.json"), "utf8"),
    ) as {
      readonly rows: readonly {
        readonly cells: Readonly<Record<string, { readonly value: unknown }>>;
      }[];
    };
    // One day of five minutes plays at least one sitting on the line.
    expect(json.rows[0]?.cells["narrowRun"]?.value).toBeGreaterThanOrEqual(1);
  });

  it("fails on an unknown policy id", async () => {
    const parsed = parseLabArgs(["--policy", "no-such-dad", "--days", "1"]);
    expect(parsed.kind).toBe("run");
    if (parsed.kind !== "run") {
      return;
    }
    await expect(executeLab(parsed)).rejects.toThrow(/no-such-dad/);
  });

  it("prints help under node before it plays a run", () => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "./tools/lab-register.mjs",
        "tools/strategy-lab.ts",
        "--help",
      ],
      { encoding: "utf8", cwd: path.resolve(".") },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("--seeds");
    expect(result.stdout).toContain("--ci");
    expect(result.stdout).toContain("--policy");
    expect(result.stdout).toContain("--jobs");
    expect(result.stdout).toContain("strategy-lab.md");
  });

  it("parses --jobs and produces byte-identical reports for 1 vs 2 workers (#813)", async () => {
    expect(parseLabArgs(["--jobs", "2"])).toMatchObject({
      kind: "run",
      jobs: 2,
    });
    expect(parseLabArgs(["--jobs", "0"]).kind).toBe("error");
    expect(parseLabArgs(["--jobs"]).kind).toBe("error");

    const singleDir = mkdtempSync(path.join(tmpdir(), "lab-single-"));
    const poolDir = mkdtempSync(path.join(tmpdir(), "lab-pool-"));
    try {
      const common = [
        "--policy",
        "five-min-a-day",
        "--policy",
        "checkin-4x2",
        "--seeds",
        "2",
        "--days",
        "1",
      ];
      const singleArgs = parseLabArgs([
        ...common,
        "--jobs",
        "1",
        "--out",
        singleDir,
      ]);
      const poolArgs = parseLabArgs([
        ...common,
        "--jobs",
        "2",
        "--out",
        poolDir,
      ]);
      expect(singleArgs.kind).toBe("run");
      expect(poolArgs.kind).toBe("run");
      if (singleArgs.kind !== "run" || poolArgs.kind !== "run") {
        return;
      }
      const single = await executeLab(singleArgs);
      const pooled = await executeLab(poolArgs);
      expect(pooled.markdown).toBe(single.markdown);
      expect(pooled.ledger).toBe(single.ledger);
      expect(
        readFileSync(path.join(poolDir, "strategy-lab.json"), "utf8"),
      ).toBe(readFileSync(path.join(singleDir, "strategy-lab.json"), "utf8"));
      expect(
        readFileSync(
          path.join(poolDir, "lab-log", "five-min-a-day-seed1.ndjson"),
          "utf8",
        ),
      ).toBe(
        readFileSync(
          path.join(singleDir, "lab-log", "five-min-a-day-seed1.ndjson"),
          "utf8",
        ),
      );
    } finally {
      rmSync(singleDir, { recursive: true, force: true });
      rmSync(poolDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("supports --until <buildingId>, rejects it with --ledger, writes NDJSON logs by default, and honors --no-log (#806)", async () => {
    expect(parseLabArgs(["--until", "warehouse"])).toMatchObject({
      kind: "run",
      until: "warehouse",
      outDir: path.join("reports", "until-warehouse"),
    });
    expect(parseLabArgs(["--until", "notABuilding"]).kind).toBe("error");
    expect(
      parseLabArgs(["--until", "warehouse", "--out", "reports"]).kind,
    ).toBe("error");
    expect(
      parseLabArgs(["--ci", "--ledger", "check", "--until", "warehouse"]).kind,
    ).toBe("error");

    const logDir = mkdtempSync(path.join(tmpdir(), "lab-until-log-"));
    const noLogDir = mkdtempSync(path.join(tmpdir(), "lab-until-nolog-"));
    try {
      const withLog = parseLabArgs([
        "--policy",
        "five-min-a-day",
        "--seeds",
        "1",
        "--days",
        "3",
        "--until",
        "lightTower",
        "--jobs",
        "1",
        "--out",
        logDir,
      ]);
      const withoutLog = parseLabArgs([
        "--policy",
        "five-min-a-day",
        "--seeds",
        "1",
        "--days",
        "1",
        "--no-log",
        "--jobs",
        "1",
        "--out",
        noLogDir,
      ]);
      expect(withLog.kind).toBe("run");
      expect(withoutLog.kind).toBe("run");
      if (withLog.kind !== "run" || withoutLog.kind !== "run") {
        return;
      }
      // Stale .ndjson from a prior run in the same outDir must be cleared.
      const staleFile = path.join(
        logDir,
        "lab-log",
        "stale-policy-seed9.ndjson",
      );
      const { mkdirSync, writeFileSync } = await import("node:fs");
      mkdirSync(path.dirname(staleFile), { recursive: true });
      writeFileSync(staleFile, '{"type":"run"}\n');

      const res = await executeLab(withLog);
      expect(existsSync(staleFile)).toBe(false);
      expect(res.checks).toEqual([]);
      expect(res.markdown).toContain(
        "Stopped early at lightTower; guardrails not judged.",
      );
      expect(res.markdown).not.toContain("pass</span>");
      expect(res.markdown).toContain("## By era");
      const json = JSON.parse(
        readFileSync(path.join(logDir, "strategy-lab.json"), "utf8"),
      ) as { readonly until?: string };
      expect(json.until).toBe("lightTower");
      expect(existsSync(path.join(logDir, "pacing-ledger.md"))).toBe(false);
      const ndjsonPath = path.join(
        logDir,
        "lab-log",
        "five-min-a-day-seed1.ndjson",
      );
      const raw = readFileSync(ndjsonPath, "utf8");
      const lines = raw.trim().split("\n");
      const header = JSON.parse(lines[0] ?? "{}") as {
        readonly type: string;
        readonly v: number;
        readonly until: string | null;
      };
      expect(header).toMatchObject({ type: "run", v: 1, until: "lightTower" });
      expect(lines.length).toBeGreaterThan(2);

      await executeLab(withoutLog);
      expect(existsSync(path.join(noLogDir, "lab-log"))).toBe(false);
    } finally {
      rmSync(logDir, { recursive: true, force: true });
      rmSync(noLogDir, { recursive: true, force: true });
    }
  }, 30_000);
});
