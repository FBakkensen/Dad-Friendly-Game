import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { BUILDING_IDS, type BuildingId } from "../src/city";
import { withFactors } from "../src/economy/factors";
import { parseMeasureExport } from "../src/lab/measure";
import { parsePolicyExport, type Policy } from "../src/lab/policy";
import {
  guardrailChecks,
  labStatusCode,
  type GuardrailCheck,
} from "../src/lab/guardrails";
import { renderReport, reportJson } from "../src/lab/report";
import { ledgerDiff, renderLedger } from "../src/lab/ledger";
import { discover } from "../src/lab/registry";
import { LAB_FACTORS, untilBuildingOperational } from "../src/lab/run";
import { formatRunLogNdjson } from "../src/lab/run-log";
import {
  judgeTournament,
  runTournament,
  type PolicySeedRun,
  type TournamentResult,
} from "../src/lab/tournament";
import { parseFactors } from "./lab-factors";
import type {
  LabWorkerInit,
  LabWorkerMessage,
  LabWorkerTask,
} from "./lab-worker";
import {
  CI_SEEDS,
  DEFAULT_MAX_DAYS,
  LOCAL_SEEDS,
  TARGETS,
} from "../src/lab/targets";

/** The committed pacing ledger (#554), from the repo root. */
export const LEDGER_PATH = "docs/pacing-ledger.md";

export type LedgerMode = "off" | "check" | "write";

/**
 * Loads the policy and measure registries and writes the strategy-lab
 * report. Not part of the game bundle. `node:fs` stays in this file;
 * the tournament never reads the disk.
 */

const HELP = `Run every registered player type and write the strategy lab report.

Usage:
  npm run lab
  npm run lab -- --ci
  npm run lab -- --policy <id> [--policy <id>]
  npm run lab -- --seeds <n> --days <n> --out <dir>
  npm run lab -- --until <buildingId>
  npm run lab -- --no-log
  npm run lab -- --jobs <n>
  npm run lab -- --factors part3.off=1
  npm run lab -- --ci --ledger check
  npm run lab:ledger

Seeds default to ${String(LOCAL_SEEDS)} (1 through that count). --ci uses ${String(CI_SEEDS)}.
--seeds wins over both. Days default to ${String(DEFAULT_MAX_DAYS)}.
--until stops each run as soon as that building is operational (${BUILDING_IDS.join(", ")}).
--no-log skips writing per-run NDJSON logs to <out>/lab-log/.
--jobs sets worker threads (defaults to available CPUs; 1 runs in-process).
--policy limits the rows. The columns are still every registered measure.
Every run plays the whole of slice 1: the fresh mine with parts 2 and 3
(part2.off=0, part3.off=0), with the player types in src/lab/fresh-policies,
to the last building in play (#737, #675).
--factors holds factors on top for every run (part3.off=1 plays parts 1 and 2
only, to the Warehouse; part2.off=1 plays part 1 only, #534). fresh.off
and line.off are refused: the fresh mine is the only mine (#739).
A missed guardrail is a warning unless LAB_STRICT=1, which exits 1. The fresh
mine's one guardrail is the five-day floor for the whole slice (#675).
--ledger check fails when the run's pacing ledger differs from ${LEDGER_PATH};
--ledger write (npm run lab:ledger) writes it. Both need the gate's run: --ci,
every player type, no factors, no --until, and the default days.
Reports land in reports/strategy-lab.md, reports/strategy-lab.json,
reports/pacing-ledger.md and reports/lab-log/<policy>-seed<n>.ndjson.`;

/** The switches that went with #739: the lab refuses them by name. */
const GONE_SWITCHES = ["fresh.off", "line.off"] as const;

function goneSwitch(name: string): string {
  return `${name} no longer exists: the fresh mine is the only mine (#739).`;
}

export type LabArgs =
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "run";
      readonly policyIds: readonly string[];
      readonly seeds: number;
      readonly days: number;
      readonly outDir: string;
      readonly factors: Readonly<Record<string, number>>;
      readonly ledger: LedgerMode;
      readonly jobs?: number;
      readonly until?: BuildingId;
      readonly noLog?: true;
    };

export function seedsFromCount(count: number): readonly number[] {
  const seeds: number[] = [];
  for (let seed = 1; seed <= count; seed += 1) {
    seeds.push(seed);
  }
  return seeds;
}

function parseBuildingId(value: string | undefined): BuildingId | undefined {
  if (value === undefined) {
    return undefined;
  }
  return BUILDING_IDS.find((id) => id === value);
}

export function parseLabArgs(
  argv: readonly string[],
  defaults?: { readonly outDir?: string },
): LabArgs {
  const policyIds: string[] = [];
  let seeds: number | undefined;
  let ci = false;
  let days = DEFAULT_MAX_DAYS;
  let outDir = defaults?.outDir ?? "reports";
  let explicitOut = false;
  let factors: Readonly<Record<string, number>> = {};
  let ledger: LedgerMode = "off";
  let jobs: number | undefined;
  let until: BuildingId | undefined;
  let noLog = false;
  let index = 0;
  while (index < argv.length) {
    const arg = argv[index];
    if (arg === undefined) {
      index += 1;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (arg === "--ci") {
      ci = true;
      index += 1;
      continue;
    }
    if (arg === "--no-log") {
      noLog = true;
      index += 1;
      continue;
    }
    if (arg === "--until") {
      const parsedBuilding = parseBuildingId(argv[index + 1]);
      if (parsedBuilding === undefined) {
        return {
          kind: "error",
          message: `--until needs one of: ${BUILDING_IDS.join(", ")}.`,
        };
      }
      until = parsedBuilding;
      index += 2;
      continue;
    }
    if (arg === "--policy") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-") || value.trim() === "") {
        return { kind: "error", message: "--policy needs a player-type id." };
      }
      policyIds.push(value);
      index += 2;
      continue;
    }
    if (arg === "--ledger") {
      const value = argv[index + 1];
      if (value !== "check" && value !== "write") {
        return { kind: "error", message: "--ledger needs check or write." };
      }
      ledger = value;
      index += 2;
      continue;
    }
    if (arg === "--factors") {
      const parsed = parseFactors(argv[index + 1]);
      if (parsed === undefined) {
        return {
          kind: "error",
          message: "--factors needs id=number pairs, split by commas.",
        };
      }
      // A second --factors adds to the first.
      factors = { ...factors, ...parsed };
      const gone = GONE_SWITCHES.find((name) => name in factors);
      if (gone !== undefined) {
        return { kind: "error", message: goneSwitch(gone) };
      }
      index += 2;
      continue;
    }
    if (
      arg === "--seeds" ||
      arg === "--days" ||
      arg === "--out" ||
      arg === "--jobs"
    ) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-") || value.trim() === "") {
        return { kind: "error", message: `${arg} needs a value.` };
      }
      if (arg === "--out") {
        outDir = value;
        explicitOut = true;
      } else {
        const parsed = positiveInt(value);
        if (parsed === undefined) {
          return {
            kind: "error",
            message: `${arg} must be a whole number, 1 or more.`,
          };
        }
        if (arg === "--seeds") {
          seeds = parsed;
        } else if (arg === "--days") {
          days = parsed;
        } else {
          jobs = parsed;
        }
      }
      index += 2;
      continue;
    }
    return { kind: "error", message: `Unknown argument ${arg}.` };
  }
  if (
    explicitOut &&
    until !== undefined &&
    path.resolve(outDir) === path.resolve("reports")
  ) {
    return {
      kind: "error",
      message:
        "--until cannot write into reports/; omit --out (writes to reports/until-<building>) or pick another directory.",
    };
  }
  const resolvedOutDir =
    !explicitOut && until !== undefined
      ? path.join(outDir, `until-${until}`)
      : outDir;
  const run: Extract<LabArgs, { kind: "run" }> = {
    kind: "run",
    policyIds,
    seeds: seeds ?? (ci ? CI_SEEDS : LOCAL_SEEDS),
    days,
    outDir: resolvedOutDir,
    factors,
    ledger,
    ...(jobs === undefined ? {} : { jobs }),
    ...(until === undefined ? {} : { until }),
    ...(noLog ? { noLog: true as const } : {}),
  };
  if (ledger !== "off" && !gateRun(run)) {
    return {
      kind: "error",
      message:
        "--ledger reads the gate's run only: --ci, every player type, no factors, no --until, and the default days.",
    };
  }
  return run;
}

/** The run the gate's lab step plays: the only one the committed ledger records. */
function gateRun(args: Extract<LabArgs, { kind: "run" }>): boolean {
  return (
    args.seeds === CI_SEEDS &&
    args.policyIds.length === 0 &&
    Object.keys(args.factors).length === 0 &&
    args.days === DEFAULT_MAX_DAYS &&
    args.until === undefined
  );
}

/**
 * The gate's verdict on a fresh ledger against the committed one: 0 when they
 * match; 1 with the moved rows and how to write it again when they differ.
 */
export function ledgerVerdict(
  committed: string | undefined,
  fresh: string,
): { readonly code: 0 | 1; readonly lines: readonly string[] } {
  const again =
    "If the move is meant, write it again with npm run lab:ledger, commit it, and say why in the PR.";
  if (committed === undefined) {
    return {
      code: 1,
      lines: [`No pacing ledger at ${LEDGER_PATH}.`, again],
    };
  }
  if (committed === fresh) {
    return { code: 0, lines: [`The pace matches ${LEDGER_PATH}.`] };
  }
  const diff = ledgerDiff(committed, fresh);
  if (diff.length === 0) {
    return {
      code: 1,
      lines: [
        `${LEDGER_PATH} holds this run's lines, but not as the lab writes them (order or blank lines).`,
        again,
      ],
    };
  }
  return {
    code: 1,
    lines: [
      `The pace moved: this run's ledger differs from ${LEDGER_PATH}.`,
      ...diff,
      again,
    ],
  };
}

type ScheduledTask = LabWorkerTask & {
  readonly policy: Policy;
  readonly weight: number;
};

/**
 * Runs `(policy, seed)` pairs across a worker pool using longest-job-first
 * dispatch, storing results back at each task's original index so judging
 * and report output stay byte-for-byte identical to single-threaded runs (#813).
 */
async function sampleRunsInPool({
  root,
  policiesDir,
  policies,
  seeds,
  days,
  factors,
  workers,
  untilBuilding,
}: {
  readonly root: string;
  readonly policiesDir: string;
  readonly policies: readonly Policy[];
  readonly seeds: readonly number[];
  readonly days: number;
  readonly factors: Readonly<Record<string, number>>;
  readonly workers: number;
  readonly untilBuilding?: BuildingId;
}): Promise<readonly PolicySeedRun[]> {
  const ordered: ScheduledTask[] = [];
  for (const policy of policies) {
    const weight =
      policy.params.sessionsPerDay * policy.params.minutesPerSession;
    for (const seed of seeds) {
      ordered.push({
        index: ordered.length,
        policyId: policy.id,
        seed,
        policy,
        weight,
      });
    }
  }
  const queue = [...ordered].sort(
    (left, right) => right.weight - left.weight || left.index - right.index,
  );
  const results = new Array<PolicySeedRun | undefined>(ordered.length);
  const workerFile = path.join(root, "tools/lab-worker.ts");
  const registerFile = path.join(root, "tools/lab-register.mjs");
  const init: LabWorkerInit = {
    policiesDir,
    factors,
    days,
    ...(untilBuilding === undefined ? {} : { untilBuilding }),
  };
  const pool: Worker[] = [];
  let cursor = 0;
  let completed = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        reject(error instanceof Error ? error : new Error(String(error)));
      };
      const dispatch = (worker: Worker) => {
        if (settled) return;
        const next = queue[cursor];
        if (next === undefined) return;
        cursor += 1;
        const task: LabWorkerTask = {
          index: next.index,
          policyId: next.policyId,
          seed: next.seed,
        };
        worker.postMessage(task);
      };
      for (let i = 0; i < workers; i += 1) {
        const worker = new Worker(workerFile, {
          workerData: init,
          execArgv: ["--import", registerFile],
        });
        pool.push(worker);
        worker.on("message", (message: LabWorkerMessage) => {
          if (settled) return;
          if (message.kind === "ready") {
            dispatch(worker);
            return;
          }
          const task = ordered[message.index];
          if (task === undefined) {
            fail(new Error(`Unexpected worker index ${String(message.index)}`));
            return;
          }
          results[message.index] = {
            policy: task.policy,
            seed: task.seed,
            samples: message.samples,
            ...(message.ledger === undefined ? {} : { ledger: message.ledger }),
            ...(message.log === undefined ? {} : { log: message.log }),
          };
          completed += 1;
          if (completed === ordered.length) {
            settled = true;
            resolve();
            return;
          }
          dispatch(worker);
        });
        worker.on("error", fail);
        worker.on("exit", (code) => {
          if (!settled) {
            fail(new Error(`lab-worker exited with code ${String(code)}`));
          }
        });
      }
    });
  } finally {
    await Promise.all(pool.map((worker) => worker.terminate()));
  }
  return results.map((run) => {
    if (run === undefined) {
      throw new Error("Missing worker result in strategy-lab pool.");
    }
    return run;
  });
}

function currentGitSha(root: string): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

export async function executeLab(
  args: Extract<LabArgs, { kind: "run" }>,
  dirs?: { readonly policies: string; readonly measures: string },
): Promise<{
  readonly markdown: string;
  readonly elapsedMs: number;
  readonly checks: readonly GuardrailCheck[];
  readonly ledger: string;
  readonly result: TournamentResult;
}> {
  const root = repoRoot();
  // The whole slice, part 3 on, with --factors on top (#737, #675).
  const factors = { ...LAB_FACTORS, ...args.factors };
  const policiesDir =
    dirs?.policies ?? path.join(root, "src/lab/fresh-policies");
  const measuresDir = dirs?.measures ?? path.join(root, "src/lab/measures");
  const loaded = await discover(policiesDir, parsePolicyExport);
  const policies =
    args.policyIds.length === 0
      ? loaded
      : loaded.filter((policy) => args.policyIds.includes(policy.id));
  const missing = args.policyIds.filter(
    (id) => !loaded.some((policy) => policy.id === id),
  );
  if (missing.length > 0) {
    throw new Error(`Unknown policy "${missing.join(", ")}".`);
  }
  const measures = await discover(measuresDir, parseMeasureExport, {
    targets: TARGETS,
  });
  const seeds = seedsFromCount(args.seeds);
  const taskCount = policies.length * seeds.length;
  const workerCount = Math.min(
    taskCount,
    args.jobs ?? Math.max(1, availableParallelism()),
  );
  const untilBuilding = args.until;
  const activeTargets = untilBuilding === undefined ? TARGETS : [];
  const started = performance.now();
  let played: TournamentResult;
  if (workerCount > 1) {
    const runs = await sampleRunsInPool({
      root,
      policiesDir,
      policies,
      seeds,
      days: args.days,
      factors,
      workers: workerCount,
      ...(untilBuilding === undefined ? {} : { untilBuilding }),
    });
    played = withFactors(factors, () =>
      judgeTournament({
        policies,
        measures,
        targets: activeTargets,
        seeds,
        days: args.days,
        runs,
      }),
    );
  } else {
    played = withFactors(factors, () =>
      runTournament({
        policies,
        measures,
        targets: activeTargets,
        seeds,
        days: args.days,
        ...(untilBuilding === undefined
          ? {}
          : { until: untilBuildingOperational(untilBuilding) }),
      }),
    );
  }
  // The run and the report read the factors (#534); the checks read none.
  const { result, markdown, json, ledger } = withFactors(factors, () => ({
    result: played,
    markdown: withUntilLine(
      withFactorLine(renderReport(played), args.factors),
      untilBuilding,
    ),
    json: reportJson(played),
    ledger: renderLedger(played.ledger),
  }));
  const elapsedMs = performance.now() - started;
  const checks = guardrailChecks(activeTargets, result.rows);
  const outDir = path.resolve(args.outDir);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "strategy-lab.md"), markdown);
  const jsonPayload =
    untilBuilding === undefined
      ? json
      : { ...(json as Record<string, unknown>), until: untilBuilding };
  writeFileSync(
    path.join(outDir, "strategy-lab.json"),
    `${JSON.stringify(jsonPayload, null, 2)}\n`,
  );
  if (untilBuilding === undefined) {
    writeFileSync(path.join(outDir, "pacing-ledger.md"), ledger);
  }
  const logDir = path.join(outDir, "lab-log");
  if (existsSync(logDir)) {
    for (const name of readdirSync(logDir)) {
      if (name.endsWith(".ndjson")) {
        rmSync(path.join(logDir, name), { force: true });
      }
    }
  }
  if (args.noLog !== true && result.runLogs.length > 0) {
    mkdirSync(logDir, { recursive: true });
    const sha = currentGitSha(root);
    const date = new Date().toISOString().slice(0, 10);
    for (const entry of result.runLogs) {
      const ndjson = formatRunLogNdjson(
        {
          sha,
          date,
          policy: entry.policyId,
          seed: entry.seed,
          factors: args.factors,
          days: args.days,
          until: untilBuilding ?? null,
          finishDay:
            entry.finishDay !== undefined && Number.isFinite(entry.finishDay)
              ? Math.round(entry.finishDay * 1000) / 1000
              : null,
        },
        entry.log,
      );
      writeFileSync(
        path.join(logDir, `${entry.policyId}-seed${String(entry.seed)}.ndjson`),
        ndjson,
      );
    }
  }
  return { markdown, elapsedMs, checks, ledger, result };
}

/** Checks or writes the committed ledger. 0 unless a check finds the pace moved. */
function settleLedger(mode: LedgerMode, ledger: string): number {
  const file = path.join(repoRoot(), LEDGER_PATH);
  if (mode === "write") {
    writeFileSync(file, ledger);
    console.log(`Wrote ${LEDGER_PATH}.`);
    return 0;
  }
  if (mode === "off") {
    return 0;
  }
  const committed = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const verdict = ledgerVerdict(committed, ledger);
  const print = verdict.code === 0 ? console.log : console.error;
  for (const line of verdict.lines) {
    print(line);
  }
  return verdict.code;
}

/** Names the factors under the report's title, so a swept report says so. */
function withFactorLine(
  markdown: string,
  factors: Readonly<Record<string, number>>,
): string {
  const pairs = Object.entries(factors).map(
    ([id, value]) => `${id}=${String(value)}`,
  );
  if (pairs.length === 0) {
    return markdown;
  }
  const [title = "", ...rest] = markdown.split("\n");
  return [title, "", `Factors: ${pairs.join(", ")}`, ...rest].join("\n");
}

function withUntilLine(
  markdown: string,
  untilBuilding: BuildingId | undefined,
): string {
  if (untilBuilding === undefined) {
    return markdown;
  }
  const [title = "", ...rest] = markdown.split("\n");
  return [
    title,
    "",
    `Stopped early at ${untilBuilding}; guardrails not judged.`,
    ...rest,
  ].join("\n");
}

function positiveInt(text: string): number | undefined {
  if (!/^[1-9]\d*$/.test(text)) {
    return undefined;
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    return undefined;
  }
  return value;
}

function repoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  const href = import.meta.url;
  try {
    return pathToFileURL(realpathSync(entry)).href === href;
  } catch {
    return pathToFileURL(entry).href === href;
  }
}

async function main(): Promise<number> {
  const parsed = parseLabArgs(process.argv.slice(2));
  if (parsed.kind === "help") {
    console.log(HELP);
    return 0;
  }
  if (parsed.kind === "error") {
    console.error(parsed.message);
    console.error(HELP);
    return 1;
  }
  try {
    const { elapsedMs, checks, ledger } = await executeLab(parsed);
    const seconds = (elapsedMs / 1000).toFixed(1);
    console.log(
      `Wrote ${path.join(parsed.outDir, "strategy-lab.md")} and ${path.join(parsed.outDir, "strategy-lab.json")} in ${seconds}s.`,
    );
    const status = labStatusCode(checks, process.env, (line) => {
      console.warn(line);
    });
    return Math.max(status, settleLedger(parsed.ledger, ledger));
  } catch (error: unknown) {
    console.error(
      error instanceof Error ? error.message : "strategy lab failed",
    );
    return 1;
  }
}

if (isDirectRun()) {
  void main().then(
    (code) => {
      process.exit(code);
    },
    (error: unknown) => {
      console.error(
        error instanceof Error ? error.message : "strategy lab failed",
      );
      process.exit(1);
    },
  );
}
