import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { BUILDING_IDS, type BuildingId } from "../src/city";
import {
  ERA_IDS,
  isHorseStretchBuy,
  isHorseStretchMinute,
  weakStretchKey,
  type EraId,
  type WeakStretch,
} from "../src/lab/eras";
import type {
  BuyLogRecord,
  HorseStretchWindow,
  MinuteLogRecord,
  RunLogRecord,
} from "../src/lab/run-log";
import { DEFAULT_MAX_DAYS, LOCAL_SEEDS } from "../src/lab/targets";
import { parseFactors } from "./lab-factors";
import { executeLab } from "./strategy-lab";

/**
 * Zero-dependency strategy-lab diff and NDJSON slice CLI (`npm run lab:compare`, #806).
 * Supports factor experiments, saved report directory diffs, and streaming NDJSON slices.
 */

const HELP = `Compare two strategy-lab runs or inspect a window slice from NDJSON logs.

Usage:
  npm run lab:compare -- --factors <id=val,...> [--policy <id>] [--seeds <n>] [--days <n>] [--until <buildingId>] [--jobs <n>] [--json]
  npm run lab:compare -- --base <dir> --head <dir> [--json]
  npm run lab:compare -- --slice <spec> --in <dir> [--policy <id>] [--json]
  npm run lab:compare -- --slice <spec> --base <dir> --head <dir> [--policy <id>] [--json]

Slice specs:
  horse-stretch      >= 250k horse-wagon window until first truck
  era:<name>         one era (${ERA_IDS.join(", ")})
  days:<a>..<b>      inclusive day range (e.g. days:2..8)`;

export type SliceSpec =
  | { readonly kind: "horse-stretch" }
  | { readonly kind: "era"; readonly era: EraId }
  | {
      readonly kind: "days";
      readonly startDay: number;
      readonly endDay: number;
    };

export type CompareArgs =
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "experiment";
      readonly policyIds: readonly string[];
      readonly seeds: number;
      readonly days: number;
      readonly factors: Readonly<Record<string, number>>;
      readonly until?: BuildingId;
      readonly jobs?: number;
      readonly json: boolean;
    }
  | {
      readonly kind: "dirs";
      readonly baseDir: string;
      readonly headDir: string;
      readonly json: boolean;
    }
  | {
      readonly kind: "slice";
      readonly slice: SliceSpec;
      readonly inDir?: string;
      readonly baseDir?: string;
      readonly headDir?: string;
      readonly policyIds: readonly string[];
      readonly json: boolean;
    };

export type StoredReportJson = {
  readonly seeds: readonly number[];
  readonly days: number;
  readonly until?: BuildingId;
  readonly rows: readonly {
    readonly id: string;
    readonly label: string;
    readonly finishDay: number | string | null;
  }[];
  readonly eras?: readonly {
    readonly policyId: string;
    readonly label: string;
    readonly era: EraId;
    readonly days: number;
    readonly liveMedian: number | null;
    readonly dominantShare: number | null;
    readonly dominantId: string;
    readonly longestDeadStretch: number | null;
    readonly transportLimit: number | null;
    readonly topSpendId: string;
    readonly topSpendShare: number | null;
  }[];
  readonly horseStretch?: readonly {
    readonly policyId: string;
    readonly label: string;
    readonly startDay: number;
    readonly endDay: number;
    readonly days: number;
    readonly wagonStoneShare: number | null;
    readonly mineAheadOfCarryShare: number | null;
    readonly medianCarryToRock: number | null;
  }[];
  readonly weakStretches?: readonly WeakStretch[];
  readonly ledger?: readonly {
    readonly policyId: string;
    readonly seed: number;
    readonly finishDay: number | string | null;
    readonly buildings: Readonly<Record<string, number | string | null>>;
  }[];
};

export type MilestoneDelta = {
  readonly policyId: string;
  readonly milestone: string;
  readonly base: number | null;
  readonly head: number | null;
  readonly delta: number | null;
};

export type EraDelta = {
  readonly policyId: string;
  readonly era: EraId;
  readonly daysDelta: number | null;
  readonly liveMedianDelta: number | null;
  readonly dominantShareDelta: number | null;
  readonly deadStretchDelta: number | null;
  readonly transportLimitDelta: number | null;
  readonly topSpendBase: string;
  readonly topSpendHead: string;
};

export type HorseStretchDelta = {
  readonly policyId: string;
  readonly daysDelta: number | null;
  readonly wagonStoneShareDelta: number | null;
  readonly mineAheadDelta: number | null;
  readonly medianCarryToRockDelta: number | null;
};

export type RutDiff = {
  readonly added: readonly WeakStretch[];
  readonly resolved: readonly WeakStretch[];
  readonly shortened: readonly {
    readonly key: string;
    readonly policyId: string;
    readonly era: EraId;
    readonly flagKind: WeakStretch["flagKind"];
    readonly subject: string;
    readonly baseDays: number;
    readonly headDays: number;
    readonly deltaDays: number;
  }[];
};

export type ReportDiff = {
  readonly milestones: readonly MilestoneDelta[];
  readonly eras: readonly EraDelta[];
  readonly horseStretch: readonly HorseStretchDelta[];
  readonly weakStretches: RutDiff;
};

export type SliceSummary = {
  readonly slice: string;
  readonly files: number;
  readonly until?: string;
  readonly minutes: number;
  readonly buys: number;
  readonly totalDeductedStones: number;
  readonly totalEarnSec: number;
  readonly bottlenecks: Readonly<Record<string, number>>;
  readonly mineAheadOfCarryShare: number;
  readonly liveAtLeastTwoShare: number;
  readonly liveAtMostOneShare: number;
  readonly topCloseOptions: readonly {
    readonly id: string;
    readonly share: number;
  }[];
  readonly topBuys: readonly {
    readonly actionId: string;
    readonly count: number;
    readonly stones: number;
    readonly stoneShare: number;
    readonly earnShare: number;
  }[];
};

function positiveInt(value: string | undefined): number | undefined {
  if (value === undefined || !/^[1-9]\d*$/.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function parseSliceSpec(raw: string | undefined): SliceSpec | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === "horse-stretch") {
    return { kind: "horse-stretch" };
  }
  if (raw.startsWith("era:")) {
    const name = raw.slice(4);
    const era = ERA_IDS.find((id) => id === name);
    return era === undefined ? undefined : { kind: "era", era };
  }
  if (raw.startsWith("days:")) {
    const match = /^days:(\d+(?:\.\d+)?)\.\.(\d+(?:\.\d+)?)$/.exec(raw);
    if (match === null) {
      return undefined;
    }
    const startDay = Number(match[1]);
    const endDay = Number(match[2]);
    if (
      !Number.isFinite(startDay) ||
      !Number.isFinite(endDay) ||
      endDay < startDay
    ) {
      return undefined;
    }
    return { kind: "days", startDay, endDay };
  }
  return undefined;
}

export function formatSliceSpec(slice: SliceSpec): string {
  if (slice.kind === "horse-stretch") {
    return "horse-stretch";
  }
  if (slice.kind === "era") {
    return `era:${slice.era}`;
  }
  return `days:${String(slice.startDay)}..${String(slice.endDay)}`;
}

type ParsedFlags = {
  readonly policyIds: string[];
  seeds: number | undefined;
  days: number | undefined;
  factors: Readonly<Record<string, number>>;
  until: BuildingId | undefined;
  jobs: number | undefined;
  baseDir: string | undefined;
  headDir: string | undefined;
  inDir: string | undefined;
  slice: SliceSpec | undefined;
  json: boolean;
};

function missingValue(value: string | undefined): boolean {
  return value === undefined || value.startsWith("-") || value.trim() === "";
}

function applyCompareFlag(
  state: ParsedFlags,
  arg: string,
  value: string | undefined,
): string | undefined {
  if (arg === "--policy") {
    if (missingValue(value)) return "--policy needs a player-type id.";
    state.policyIds.push(value as string);
    return undefined;
  }
  if (arg === "--factors") {
    const parsed = parseFactors(value);
    if (parsed === undefined) {
      return "--factors needs id=number pairs, split by commas.";
    }
    state.factors = { ...state.factors, ...parsed };
    return undefined;
  }
  if (arg === "--until") {
    const building = BUILDING_IDS.find((id) => id === value);
    if (building === undefined) {
      return `--until needs one of: ${BUILDING_IDS.join(", ")}.`;
    }
    state.until = building;
    return undefined;
  }
  if (arg === "--slice") {
    const parsed = parseSliceSpec(value);
    if (parsed === undefined) {
      return "--slice must be horse-stretch, era:<horses|trucks|factory|research>, or days:<a>..<b>.";
    }
    state.slice = parsed;
    return undefined;
  }
  if (arg === "--base" || arg === "--head" || arg === "--in") {
    if (missingValue(value)) return `${arg} needs a directory path.`;
    if (arg === "--base") state.baseDir = value;
    else if (arg === "--head") state.headDir = value;
    else state.inDir = value;
    return undefined;
  }
  if (arg === "--seeds" || arg === "--days" || arg === "--jobs") {
    const parsed = positiveInt(value);
    if (parsed === undefined) {
      return `${arg} must be a whole number, 1 or more.`;
    }
    if (arg === "--seeds") state.seeds = parsed;
    else if (arg === "--days") state.days = parsed;
    else state.jobs = parsed;
    return undefined;
  }
  return `Unknown argument ${arg}.`;
}

function hasExperimentFlags(state: ParsedFlags): boolean {
  return (
    Object.keys(state.factors).length > 0 ||
    state.until !== undefined ||
    state.seeds !== undefined ||
    state.days !== undefined ||
    state.jobs !== undefined
  );
}

function finalizeCompareArgs(state: ParsedFlags): CompareArgs {
  if (state.slice !== undefined) {
    if (hasExperimentFlags(state)) {
      return {
        kind: "error",
        message:
          "--slice cannot be combined with --factors, --until, --seeds, --days, or --jobs.",
      };
    }
    const hasPair = state.baseDir !== undefined || state.headDir !== undefined;
    if (state.inDir !== undefined && hasPair) {
      return {
        kind: "error",
        message:
          "Use either --in <dir> or --base <dir> --head <dir> with --slice.",
      };
    }
    if (
      state.inDir === undefined &&
      (state.baseDir === undefined || state.headDir === undefined)
    ) {
      return {
        kind: "error",
        message:
          "--slice needs --in <dir> or both --base <dir> and --head <dir>.",
      };
    }
    return {
      kind: "slice",
      slice: state.slice,
      ...(state.inDir === undefined ? {} : { inDir: state.inDir }),
      ...(state.baseDir === undefined ? {} : { baseDir: state.baseDir }),
      ...(state.headDir === undefined ? {} : { headDir: state.headDir }),
      policyIds: state.policyIds,
      json: state.json,
    };
  }
  if (state.inDir !== undefined) {
    return { kind: "error", message: "--in requires --slice <spec>." };
  }
  if (state.baseDir !== undefined || state.headDir !== undefined) {
    if (state.baseDir === undefined || state.headDir === undefined) {
      return {
        kind: "error",
        message:
          "Directory comparison requires both --base <dir> and --head <dir>.",
      };
    }
    if (hasExperimentFlags(state) || state.policyIds.length > 0) {
      return {
        kind: "error",
        message:
          "--base/--head directory comparison cannot be combined with --factors, --until, --policy, --seeds, --days, or --jobs.",
      };
    }
    return {
      kind: "dirs",
      baseDir: state.baseDir,
      headDir: state.headDir,
      json: state.json,
    };
  }
  if (Object.keys(state.factors).length === 0) {
    return {
      kind: "error",
      message:
        "Specify --factors <id=val,...>, --base/--head <dirs>, or --slice <spec>.",
    };
  }
  return {
    kind: "experiment",
    policyIds: state.policyIds,
    seeds: state.seeds ?? LOCAL_SEEDS,
    days: state.days ?? DEFAULT_MAX_DAYS,
    factors: state.factors,
    ...(state.until === undefined ? {} : { until: state.until }),
    ...(state.jobs === undefined ? {} : { jobs: state.jobs }),
    json: state.json,
  };
}

export function parseCompareArgs(argv: readonly string[]): CompareArgs {
  const state: ParsedFlags = {
    policyIds: [],
    seeds: undefined,
    days: undefined,
    factors: {},
    until: undefined,
    jobs: undefined,
    baseDir: undefined,
    headDir: undefined,
    inDir: undefined,
    slice: undefined,
    json: false,
  };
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
    if (arg === "--json") {
      state.json = true;
      index += 1;
      continue;
    }
    const err = applyCompareFlag(state, arg, argv[index + 1]);
    if (err !== undefined) {
      return { kind: "error", message: err };
    }
    index += 2;
  }
  return finalizeCompareArgs(state);
}

function asFinite(value: number | string | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function diffNum(
  base: number | string | null | undefined,
  head: number | string | null | undefined,
): number | null {
  const b = asFinite(base);
  const h = asFinite(head);
  return b === null || h === null ? null : round3(h - b);
}

function averageMilestones(
  report: StoredReportJson,
): ReadonlyMap<string, number | null> {
  const buckets = new Map<string, number[]>();
  const keys = new Set<string>();
  const add = (
    policyId: string,
    milestone: string,
    raw: number | string | null | undefined,
  ) => {
    const key = `${policyId}|${milestone}`;
    keys.add(key);
    const num = asFinite(raw);
    if (num !== null) {
      const list = buckets.get(key) ?? [];
      list.push(num);
      buckets.set(key, list);
    }
  };
  for (const row of report.rows) {
    add(row.id, "finishDay", row.finishDay);
  }
  for (const entry of report.ledger ?? []) {
    for (const [building, day] of Object.entries(entry.buildings)) {
      add(entry.policyId, building, day);
    }
  }
  const averaged = new Map<string, number | null>();
  for (const key of keys) {
    const list = buckets.get(key);
    if (list === undefined || list.length === 0) {
      averaged.set(key, null);
    } else {
      averaged.set(
        key,
        round3(list.reduce((sum, item) => sum + item, 0) / list.length),
      );
    }
  }
  return averaged;
}

function groupWeakByKey(
  stretches: readonly WeakStretch[],
  seedCount: number,
): ReadonlyMap<
  string,
  { readonly sample: WeakStretch; readonly days: number }
> {
  const denom = Math.max(1, seedCount);
  const perKey = new Map<
    string,
    { readonly sample: WeakStretch; readonly bySeed: Map<number, number> }
  >();
  for (const stretch of stretches) {
    const key = weakStretchKey(stretch);
    const span = Math.max(0, stretch.endDay - stretch.startDay);
    const entry = perKey.get(key) ?? {
      sample: stretch,
      bySeed: new Map<number, number>(),
    };
    entry.bySeed.set(
      stretch.seed,
      (entry.bySeed.get(stretch.seed) ?? 0) + span,
    );
    perKey.set(key, entry);
  }
  const out = new Map<
    string,
    { readonly sample: WeakStretch; readonly days: number }
  >();
  for (const [key, entry] of perKey) {
    let totalDays = 0;
    for (const seedDays of entry.bySeed.values()) {
      totalDays += seedDays;
    }
    out.set(key, {
      sample: entry.sample,
      days: round3(totalDays / denom),
    });
  }
  return out;
}

/** Pure diff between two `strategy-lab.json` reports (#806). */
export function compareReports(
  base: StoredReportJson,
  head: StoredReportJson,
): ReportDiff {
  const baseMilestones = averageMilestones(base);
  const headMilestones = averageMilestones(head);
  const milestoneKeys = [
    ...new Set([...baseMilestones.keys(), ...headMilestones.keys()]),
  ].sort();
  const milestones: MilestoneDelta[] = milestoneKeys.map((key) => {
    const [policyId = "", milestone = ""] = key.split("|");
    const b = baseMilestones.get(key) ?? null;
    const h = headMilestones.get(key) ?? null;
    return { policyId, milestone, base: b, head: h, delta: diffNum(b, h) };
  });

  const baseEras = new Map(
    (base.eras ?? []).map((row) => [`${row.policyId}|${row.era}`, row]),
  );
  const headEras = new Map(
    (head.eras ?? []).map((row) => [`${row.policyId}|${row.era}`, row]),
  );
  const eraKeys = [...new Set([...baseEras.keys(), ...headEras.keys()])].sort();
  const eras: EraDelta[] = eraKeys.map((key) => {
    const [policyId = "", era = "horses"] = key.split("|");
    const b = baseEras.get(key);
    const h = headEras.get(key);
    return {
      policyId,
      era: era as EraId,
      daysDelta: diffNum(b?.days, h?.days),
      liveMedianDelta: diffNum(b?.liveMedian, h?.liveMedian),
      dominantShareDelta: diffNum(b?.dominantShare, h?.dominantShare),
      deadStretchDelta: diffNum(b?.longestDeadStretch, h?.longestDeadStretch),
      transportLimitDelta: diffNum(b?.transportLimit, h?.transportLimit),
      topSpendBase: b?.topSpendId ?? "",
      topSpendHead: h?.topSpendId ?? "",
    };
  });

  const baseHorse = new Map(
    (base.horseStretch ?? []).map((row) => [row.policyId, row]),
  );
  const headHorse = new Map(
    (head.horseStretch ?? []).map((row) => [row.policyId, row]),
  );
  const horseIds = [
    ...new Set([...baseHorse.keys(), ...headHorse.keys()]),
  ].sort();
  const horseStretch: HorseStretchDelta[] = horseIds.map((policyId) => {
    const b = baseHorse.get(policyId);
    const h = headHorse.get(policyId);
    return {
      policyId,
      daysDelta: diffNum(b?.days, h?.days),
      wagonStoneShareDelta: diffNum(b?.wagonStoneShare, h?.wagonStoneShare),
      mineAheadDelta: diffNum(
        b?.mineAheadOfCarryShare,
        h?.mineAheadOfCarryShare,
      ),
      medianCarryToRockDelta: diffNum(
        b?.medianCarryToRock,
        h?.medianCarryToRock,
      ),
    };
  });

  const baseRuts = groupWeakByKey(base.weakStretches ?? [], base.seeds.length);
  const headRuts = groupWeakByKey(head.weakStretches ?? [], head.seeds.length);
  const added: WeakStretch[] = [];
  const resolved: WeakStretch[] = [];
  const shortened: RutDiff["shortened"][number][] = [];
  for (const [key, entry] of headRuts) {
    const prev = baseRuts.get(key);
    if (prev === undefined) {
      added.push(entry.sample);
    } else if (entry.days < prev.days - 0.05) {
      shortened.push({
        key,
        policyId: entry.sample.policyId,
        era: entry.sample.era,
        flagKind: entry.sample.flagKind,
        subject: entry.sample.subject,
        baseDays: prev.days,
        headDays: entry.days,
        deltaDays: round3(entry.days - prev.days),
      });
    }
  }
  for (const [key, entry] of baseRuts) {
    if (!headRuts.has(key)) {
      resolved.push(entry.sample);
    }
  }

  return {
    milestones,
    eras,
    horseStretch,
    weakStretches: { added, resolved, shortened },
  };
}

function fmtSigned(value: number | null): string {
  if (value === null) {
    return "n/a";
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}`;
}

function fmtNum(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(2);
}

/** Compact Markdown rendering for a two-report comparison (#806). */
export function renderCompareMarkdown(diff: ReportDiff, title: string): string {
  const lines = [`# ${title}`, ""];
  if (diff.milestones.length > 0) {
    lines.push(
      "## Milestones",
      "",
      "| Policy | Milestone | Base | Head | Delta |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const row of diff.milestones) {
      lines.push(
        `| ${row.policyId} | ${row.milestone} | ${fmtNum(row.base)} | ${fmtNum(row.head)} | ${fmtSigned(row.delta)} |`,
      );
    }
    lines.push("");
  }
  if (diff.eras.length > 0) {
    lines.push(
      "## By era (deltas)",
      "",
      "| Policy | Era | Days Δ | Live median Δ | Dominant Δ | Dead stretch Δ | Transport limit Δ | Top spend |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const row of diff.eras) {
      const spend =
        row.topSpendBase === row.topSpendHead
          ? row.topSpendHead || "none"
          : `${row.topSpendBase || "none"} → ${row.topSpendHead || "none"}`;
      lines.push(
        `| ${row.policyId} | ${row.era} | ${fmtSigned(row.daysDelta)} | ${fmtSigned(row.liveMedianDelta)} | ${fmtSigned(row.dominantShareDelta)} | ${fmtSigned(row.deadStretchDelta)} | ${fmtSigned(row.transportLimitDelta)} | ${spend} |`,
      );
    }
    lines.push("");
  }
  if (diff.horseStretch.length > 0) {
    lines.push(
      "## Horse stretch (deltas)",
      "",
      "| Policy | Days Δ | Wagon stone share Δ | Mine ahead Δ | Median carry/rock Δ |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const row of diff.horseStretch) {
      lines.push(
        `| ${row.policyId} | ${fmtSigned(row.daysDelta)} | ${fmtSigned(row.wagonStoneShareDelta)} | ${fmtSigned(row.mineAheadDelta)} | ${fmtSigned(row.medianCarryToRockDelta)} |`,
      );
    }
    lines.push("");
  }
  lines.push("## Weak stretches diff", "");
  lines.push(
    `- Added: ${String(diff.weakStretches.added.length)}`,
    `- Resolved: ${String(diff.weakStretches.resolved.length)}`,
    `- Shortened: ${String(diff.weakStretches.shortened.length)}`,
  );
  for (const item of diff.weakStretches.added) {
    lines.push(
      `  - added: ${item.policyId} [${item.era}] ${item.flagKind}:${item.subject} (${String(item.startDay)}–${String(item.endDay)}d)`,
    );
  }
  for (const item of diff.weakStretches.resolved) {
    lines.push(
      `  - resolved: ${item.policyId} [${item.era}] ${item.flagKind}:${item.subject} (${String(item.startDay)}–${String(item.endDay)}d)`,
    );
  }
  for (const item of diff.weakStretches.shortened) {
    lines.push(
      `  - shortened: ${item.policyId} [${item.era}] ${item.flagKind}:${item.subject} (${String(item.baseDays)}d → ${String(item.headDays)}d, ${fmtSigned(item.deltaDays)}d)`,
    );
  }
  lines.push("");
  return `${lines.join("\n").trim()}\n`;
}

function minuteMatchesSlice(
  minute: MinuteLogRecord,
  slice: SliceSpec,
  horseStretch: HorseStretchWindow | undefined,
): boolean {
  if (slice.kind === "horse-stretch") {
    return isHorseStretchMinute(minute, {
      ...(horseStretch === undefined ? {} : { horseStretch }),
    });
  }
  if (slice.kind === "era") {
    return minute.era === slice.era;
  }
  return minute.day >= slice.startDay && minute.day <= slice.endDay;
}

function buyMatchesSlice(
  buy: BuyLogRecord,
  slice: SliceSpec,
  horseStretch: HorseStretchWindow | undefined,
): boolean {
  if (slice.kind === "horse-stretch") {
    return isHorseStretchBuy(buy, {
      ...(horseStretch === undefined ? {} : { horseStretch }),
    });
  }
  if (slice.kind === "era") {
    return buy.era === slice.era;
  }
  return buy.day >= slice.startDay && buy.day <= slice.endDay;
}

function resolveLogFiles(
  dir: string,
  policyIds: readonly string[],
): readonly string[] {
  if (!existsSync(dir)) {
    throw new Error(`Missing log directory ${dir}`);
  }
  const candidate = path.join(dir, "lab-log");
  const logDir = existsSync(candidate) ? candidate : dir;
  const wanted = new Set(policyIds);
  const allLogs = readdirSync(logDir)
    .filter((name) => name.endsWith(".ndjson"))
    .sort();
  if (allLogs.length === 0) {
    throw new Error(`No .ndjson logs found in ${dir} (run without --no-log).`);
  }
  const matched =
    wanted.size === 0
      ? allLogs
      : allLogs.filter((name) =>
          wanted.has(name.replace(/-seed\d+\.ndjson$/, "")),
        );
  if (matched.length === 0) {
    throw new Error(
      `No .ndjson logs for --policy ${policyIds.join(", ")} in ${dir}.`,
    );
  }
  return matched.map((name) => path.join(logDir, name));
}

/** Streams `lab-log/*.ndjson` in `dir` and aggregates metrics over `slice` (#806). */
export async function summarizeSliceDir(
  dir: string,
  slice: SliceSpec,
  policyIds: readonly string[] = [],
): Promise<SliceSummary> {
  const files = resolveLogFiles(dir, policyIds);
  let minutes = 0;
  let buys = 0;
  let totalDeductedStones = 0;
  let totalEarnSec = 0;
  let mineAhead = 0;
  let liveAtLeastTwo = 0;
  let liveAtMostOne = 0;
  const limitCounts = new Map<string, number>();
  const closeCounts = new Map<string, number>();
  const buyStats = new Map<
    string,
    { count: number; stones: number; earn: number }
  >();

  const untils = new Set<string | null>();
  for (const file of files) {
    let horseStretch: HorseStretchWindow | undefined;
    const rl = createInterface({
      input: createReadStream(file, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const rawLine of rl) {
      const line = rawLine.trim();
      if (line === "") continue;
      const record = JSON.parse(line) as RunLogRecord;
      if (record.type === "run") {
        horseStretch = record.horseStretch;
        untils.add(record.until ?? null);
      } else if (record.type === "minute") {
        if (!minuteMatchesSlice(record, slice, horseStretch)) continue;
        minutes += 1;
        limitCounts.set(record.limit, (limitCounts.get(record.limit) ?? 0) + 1);
        if (record.mineRockPerSec > record.carryPerSec) mineAhead += 1;
        if (record.liveCount >= 2) liveAtLeastTwo += 1;
        if (record.liveCount <= 1) liveAtMostOne += 1;
        for (const id of record.close) {
          closeCounts.set(id, (closeCounts.get(id) ?? 0) + 1);
        }
      } else {
        if (!buyMatchesSlice(record, slice, horseStretch)) continue;
        buys += 1;
        const stones = record.deducted.stones ?? 0;
        const earn =
          record.earnSec !== null && record.earnSec > 0 ? record.earnSec : 0;
        totalDeductedStones += stones;
        totalEarnSec += earn;
        const stat = buyStats.get(record.actionId) ?? {
          count: 0,
          stones: 0,
          earn: 0,
        };
        stat.count += 1;
        stat.stones += stones;
        stat.earn += earn;
        buyStats.set(record.actionId, stat);
      }
    }
  }

  const bottlenecks: Record<string, number> = {};
  if (minutes > 0) {
    for (const [limit, count] of [...limitCounts.entries()].sort()) {
      bottlenecks[limit] = round3(count / minutes);
    }
  }
  const topCloseOptions = [...closeCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([id, count]) => ({
      id,
      share: minutes > 0 ? round3(count / minutes) : 0,
    }));
  const topBuys = [...buyStats.entries()]
    .sort(
      (a, b) =>
        b[1].earn - a[1].earn ||
        b[1].stones - a[1].stones ||
        a[0].localeCompare(b[0]),
    )
    .slice(0, 10)
    .map(([actionId, stat]) => ({
      actionId,
      count: stat.count,
      stones: Math.round(stat.stones),
      stoneShare:
        totalDeductedStones > 0 ? round3(stat.stones / totalDeductedStones) : 0,
      earnShare: totalEarnSec > 0 ? round3(stat.earn / totalEarnSec) : 0,
    }));

  if (untils.size > 1) {
    throw new Error(
      `${dir} mixes logs with different --until settings; not comparable.`,
    );
  }
  const singleUntil =
    untils.size === 1 ? ([...untils][0] ?? undefined) : undefined;

  return {
    slice: formatSliceSpec(slice),
    files: files.length,
    ...(singleUntil === undefined ? {} : { until: singleUntil }),
    minutes,
    buys,
    totalDeductedStones: Math.round(totalDeductedStones),
    totalEarnSec: Math.round(totalEarnSec),
    bottlenecks,
    mineAheadOfCarryShare: minutes > 0 ? round3(mineAhead / minutes) : 0,
    liveAtLeastTwoShare: minutes > 0 ? round3(liveAtLeastTwo / minutes) : 0,
    liveAtMostOneShare: minutes > 0 ? round3(liveAtMostOne / minutes) : 0,
    topCloseOptions,
    topBuys,
  };
}

/** Markdown summary for one NDJSON slice (#806). */
export function renderSliceMarkdown(summary: SliceSummary): string {
  const lines = [
    `# Slice: ${summary.slice}`,
    "",
    `Files: ${String(summary.files)} | Minutes: ${String(summary.minutes)} | Buys: ${String(summary.buys)} | Mine > carry: ${summary.mineAheadOfCarryShare.toFixed(3)} | Live >= 2: ${summary.liveAtLeastTwoShare.toFixed(3)} | Live <= 1: ${summary.liveAtMostOneShare.toFixed(3)}`,
    "",
    "## Bottlenecks",
    "",
    "| Limit | Share |",
    "| --- | --- |",
    ...Object.entries(summary.bottlenecks).map(
      ([limit, share]) => `| ${limit} | ${share.toFixed(3)} |`,
    ),
    "",
    "## Top buys",
    "",
    "| Action | Count | Stones | Stone share | Earn-time share |",
    "| --- | --- | --- | --- | --- |",
    ...summary.topBuys.map(
      (row) =>
        `| ${row.actionId} | ${String(row.count)} | ${String(row.stones)} | ${row.stoneShare.toFixed(3)} | ${row.earnShare.toFixed(3)} |`,
    ),
    "",
    "## Close-option frequency",
    "",
    "| Option | Share of minutes |",
    "| --- | --- |",
    ...summary.topCloseOptions.map(
      (row) => `| ${row.id} | ${row.share.toFixed(3)} |`,
    ),
    "",
  ];
  return `${lines.join("\n").trim()}\n`;
}

/** Markdown diff between two NDJSON slices (#806). */
export function renderSliceDiffMarkdown(
  base: SliceSummary,
  head: SliceSummary,
): string {
  const limitKeys = [
    ...new Set([
      ...Object.keys(base.bottlenecks),
      ...Object.keys(head.bottlenecks),
    ]),
  ].sort();
  const baseBuys = new Map(base.topBuys.map((row) => [row.actionId, row]));
  const headBuys = new Map(head.topBuys.map((row) => [row.actionId, row]));
  const buyIds = [...new Set([...headBuys.keys(), ...baseBuys.keys()])];
  const baseClose = new Map(
    base.topCloseOptions.map((row) => [row.id, row.share]),
  );
  const headClose = new Map(
    head.topCloseOptions.map((row) => [row.id, row.share]),
  );
  const closeIds = [...new Set([...headClose.keys(), ...baseClose.keys()])];

  const lines = [
    `# Slice diff: ${base.slice}`,
    "",
    "| Metric | Base | Head | Delta |",
    "| --- | --- | --- | --- |",
    `| Minutes | ${String(base.minutes)} | ${String(head.minutes)} | ${fmtSigned(head.minutes - base.minutes)} |`,
    `| Buys | ${String(base.buys)} | ${String(head.buys)} | ${fmtSigned(head.buys - base.buys)} |`,
    `| Mine > carry | ${base.mineAheadOfCarryShare.toFixed(3)} | ${head.mineAheadOfCarryShare.toFixed(3)} | ${fmtSigned(head.mineAheadOfCarryShare - base.mineAheadOfCarryShare)} |`,
    `| Live >= 2 | ${base.liveAtLeastTwoShare.toFixed(3)} | ${head.liveAtLeastTwoShare.toFixed(3)} | ${fmtSigned(head.liveAtLeastTwoShare - base.liveAtLeastTwoShare)} |`,
    `| Live <= 1 | ${base.liveAtMostOneShare.toFixed(3)} | ${head.liveAtMostOneShare.toFixed(3)} | ${fmtSigned(head.liveAtMostOneShare - base.liveAtMostOneShare)} |`,
    "",
    "## Bottlenecks (base vs head)",
    "",
    "| Limit | Base | Head | Delta |",
    "| --- | --- | --- | --- |",
    ...limitKeys.map((limit) => {
      const b = base.bottlenecks[limit] ?? 0;
      const h = head.bottlenecks[limit] ?? 0;
      return `| ${limit} | ${b.toFixed(3)} | ${h.toFixed(3)} | ${fmtSigned(h - b)} |`;
    }),
    "",
    "## Top buys (base vs head)",
    "",
    "| Action | Base stone | Head stone | Stone Δ | Base earn | Head earn | Earn Δ |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...buyIds.map((actionId) => {
      const bStone = baseBuys.get(actionId)?.stoneShare ?? 0;
      const hStone = headBuys.get(actionId)?.stoneShare ?? 0;
      const bEarn = baseBuys.get(actionId)?.earnShare ?? 0;
      const hEarn = headBuys.get(actionId)?.earnShare ?? 0;
      return `| ${actionId} | ${bStone.toFixed(3)} | ${hStone.toFixed(3)} | ${fmtSigned(hStone - bStone)} | ${bEarn.toFixed(3)} | ${hEarn.toFixed(3)} | ${fmtSigned(hEarn - bEarn)} |`;
    }),
    "",
    "## Close-option frequency (base vs head)",
    "",
    "| Option | Base | Head | Delta |",
    "| --- | --- | --- | --- |",
    ...closeIds.map((id) => {
      const b = baseClose.get(id) ?? 0;
      const h = headClose.get(id) ?? 0;
      return `| ${id} | ${b.toFixed(3)} | ${h.toFixed(3)} | ${fmtSigned(h - b)} |`;
    }),
    "",
  ];
  return `${lines.join("\n").trim()}\n`;
}

function readStoredReport(dir: string): StoredReportJson {
  const file = path.join(path.resolve(dir), "strategy-lab.json");
  if (!existsSync(file)) {
    throw new Error(`Missing strategy-lab.json in ${dir}`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as StoredReportJson;
}

function assertComparableUntil(
  baseUntil: string | undefined,
  headUntil: string | undefined,
  baseDir: string,
  headDir: string,
): void {
  if (baseUntil === headUntil) {
    return;
  }
  if (baseUntil !== undefined && headUntil === undefined) {
    throw new Error(
      `${baseDir} stopped early at ${baseUntil}; not comparable to a full run (${headDir}).`,
    );
  }
  if (baseUntil === undefined && headUntil !== undefined) {
    throw new Error(
      `${headDir} stopped early at ${headUntil}; not comparable to a full run (${baseDir}).`,
    );
  }
  throw new Error(
    `${baseDir} stopped early at ${String(baseUntil)}, while ${headDir} stopped early at ${String(headUntil)}; not comparable.`,
  );
}

function readOptionalReportUntil(dir: string): string | undefined {
  const file = path.join(path.resolve(dir), "strategy-lab.json");
  if (!existsSync(file)) {
    return undefined;
  }
  return (JSON.parse(readFileSync(file, "utf8")) as StoredReportJson).until;
}

/** Executes one `lab:compare` command and returns formatted output (#806). */
export async function executeCompare(
  args: Exclude<CompareArgs, { kind: "help" | "error" }>,
): Promise<string> {
  if (args.kind === "dirs") {
    const base = readStoredReport(args.baseDir);
    const head = readStoredReport(args.headDir);
    assertComparableUntil(base.until, head.until, args.baseDir, args.headDir);
    const diff = compareReports(base, head);
    return args.json
      ? `${JSON.stringify(diff, null, 2)}\n`
      : renderCompareMarkdown(
          diff,
          `Lab compare: ${args.baseDir} → ${args.headDir}`,
        );
  }
  if (args.kind === "slice") {
    if (args.inDir !== undefined) {
      const summary = await summarizeSliceDir(
        path.resolve(args.inDir),
        args.slice,
        args.policyIds,
      );
      return args.json
        ? `${JSON.stringify(summary, null, 2)}\n`
        : renderSliceMarkdown(summary);
    }
    const baseDir = args.baseDir ?? "";
    const headDir = args.headDir ?? "";
    assertComparableUntil(
      readOptionalReportUntil(baseDir),
      readOptionalReportUntil(headDir),
      baseDir,
      headDir,
    );
    const base = await summarizeSliceDir(
      path.resolve(baseDir),
      args.slice,
      args.policyIds,
    );
    const head = await summarizeSliceDir(
      path.resolve(headDir),
      args.slice,
      args.policyIds,
    );
    assertComparableUntil(base.until, head.until, baseDir, headDir);
    return args.json
      ? `${JSON.stringify({ base, head }, null, 2)}\n`
      : renderSliceDiffMarkdown(base, head);
  }
  const baseDir = mkdtempSync(path.join(tmpdir(), "lab-compare-base-"));
  const headDir = mkdtempSync(path.join(tmpdir(), "lab-compare-head-"));
  try {
    const common = {
      kind: "run" as const,
      policyIds: args.policyIds,
      seeds: args.seeds,
      days: args.days,
      ledger: "off" as const,
      noLog: true as const,
      ...(args.until === undefined ? {} : { until: args.until }),
      ...(args.jobs === undefined ? {} : { jobs: args.jobs }),
    };
    await executeLab({ ...common, outDir: baseDir, factors: {} });
    await executeLab({ ...common, outDir: headDir, factors: args.factors });
    const diff = compareReports(
      readStoredReport(baseDir),
      readStoredReport(headDir),
    );
    const factorLabel = Object.entries(args.factors)
      .map(([id, value]) => `${id}=${String(value)}`)
      .join(", ");
    return args.json
      ? `${JSON.stringify(diff, null, 2)}\n`
      : renderCompareMarkdown(diff, `Lab compare: baseline → ${factorLabel}`);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
    rmSync(headDir, { recursive: true, force: true });
  }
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
  const parsed = parseCompareArgs(process.argv.slice(2));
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
    const output = await executeCompare(parsed);
    process.stdout.write(output);
    return 0;
  } catch (error: unknown) {
    console.error(
      error instanceof Error ? error.message : "lab:compare failed",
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
        error instanceof Error ? error.message : "lab:compare failed",
      );
      process.exit(1);
    },
  );
}
