import { freshShare, ordered } from "./fresh-view";
import type { DecisionSample } from "./measure";
import { neverBest } from "./measures/typeEverBest";
import {
  ERA_IDS,
  type BuyLogRecord,
  type EraId,
  type MinuteLogRecord,
  type RunLogData,
} from "./run-log";
import { mean, median } from "./stats";
import { longestDeadHours } from "./stretch";
import { DAY_MS, HOUR_MS } from "./targets";

export { ERA_IDS, type EraId } from "./run-log";

/**
 * Era cuts, `horse-stretch` diagnostics, and deterministic O(N) sitting-aligned
 * weak-stretch / rut finder (#806). Pure module: zero filesystem I/O.
 */

const RUT_MIN_SITTINGS = 2;
const RUT_MIN_HOURS_MS = 4 * HOUR_MS;
const RUT_MONOCULTURE_SHARE = 0.8;
const RUT_MONOCULTURE_MIN_BUYS = 3;
const RUT_COLLAPSE_SHARE = 0.8;
const RUT_BOTTLENECK_SHARE = 0.85;

const BOTTLENECK_LIMITS = ["transport", "builders", "good"] as const;
type BottleneckLimit = (typeof BOTTLENECK_LIMITS)[number];

export type EraMetrics = {
  readonly era: EraId;
  readonly minutes: number;
  readonly days: number;
  readonly liveMedian: number;
  readonly dominantShare: number;
  readonly dominantId: string;
  readonly longestDeadStretch: number;
  readonly typeEverBest: readonly string[];
  readonly transportLimit: number;
  readonly topSpendId: string;
  readonly topSpendShare: number;
};

export type HorseStretchMetrics = {
  readonly startDay: number;
  readonly endDay: number;
  readonly days: number;
  readonly minutes: number;
  readonly buys: number;
  readonly wagonStoneShare: number;
  readonly mineAheadOfCarryShare: number;
  readonly medianCarryToRock: number;
};

type WeakStretchFlagKind = "monoculture" | "collapse" | "bottleneck";

export type WeakStretch = {
  readonly policyId: string;
  readonly label: string;
  readonly seed: number;
  readonly era: EraId;
  readonly flagKind: WeakStretchFlagKind;
  readonly subject: string;
  readonly startDay: number;
  readonly endDay: number;
  readonly sittings: number;
  readonly share: number;
};

export type PolicyEraRow = EraMetrics & {
  readonly policyId: string;
  readonly label: string;
};

export type PolicyHorseStretchRow = HorseStretchMetrics & {
  readonly policyId: string;
  readonly label: string;
};

/** Stable identity key for `lab:compare` added/resolved rut diffs (#806). */
export function weakStretchKey(
  stretch: Pick<WeakStretch, "policyId" | "era" | "flagKind" | "subject">,
): string {
  return `${stretch.policyId}|${stretch.era}|${stretch.flagKind}|${stretch.subject}`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function topCount(counts: ReadonlyMap<string, number>): {
  readonly id: string;
  readonly count: number;
} {
  let bestId = "";
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount || (count === bestCount && id < bestId)) {
      bestId = id;
      bestCount = count;
    }
  }
  return { id: bestId, count: bestCount };
}

function dominantMoveOf(samples: readonly DecisionSample[]): {
  readonly id: string;
  readonly share: number;
} {
  const counts = new Map<string, number>();
  let total = 0;
  for (const sample of samples) {
    const id = sample.stretch.payback.bestId;
    if (id === "") {
      continue;
    }
    total += 1;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  if (total === 0) {
    return { id: "", share: 0 };
  }
  const best = topCount(counts);
  return { id: best.id, share: best.count / total };
}

function topSpendOf(buys: readonly BuyLogRecord[]): {
  readonly id: string;
  readonly share: number;
} {
  const weights = new Map<string, number>();
  let total = 0;
  for (const buy of buys) {
    if (buy.earnSec === null || !(buy.earnSec > 0)) {
      continue;
    }
    total += buy.earnSec;
    weights.set(buy.actionId, (weights.get(buy.actionId) ?? 0) + buy.earnSec);
  }
  if (!(total > 0)) {
    return { id: "", share: 0 };
  }
  const best = topCount(weights);
  return { id: best.id, share: best.count / total };
}

function eraSamplesByEra(
  samples: readonly DecisionSample[],
  minutes: readonly MinuteLogRecord[],
): ReadonlyMap<EraId, readonly DecisionSample[]> {
  const byAtMs = new Map<number, EraId>(
    minutes.map((minute) => [minute.atMs, minute.era]),
  );
  const grouped = new Map<EraId, DecisionSample[]>();
  for (const [index, sample] of samples.entries()) {
    const era =
      minutes[index]?.atMs === sample.atMs
        ? minutes[index].era
        : byAtMs.get(sample.atMs);
    if (era === undefined) {
      continue;
    }
    const list = grouped.get(era) ?? [];
    list.push(sample);
    grouped.set(era, list);
  }
  return grouped;
}

function groupByEra<T extends { readonly era: EraId }>(
  items: readonly T[],
): ReadonlyMap<EraId, readonly T[]> {
  const grouped = new Map<EraId, T[]>();
  for (const item of items) {
    const list = grouped.get(item.era) ?? [];
    list.push(item);
    grouped.set(item.era, list);
  }
  return grouped;
}

/** Per-era summary for every non-empty era present in one run (#806). */
export function summarizeEras(
  samples: readonly DecisionSample[],
  log: RunLogData,
): readonly EraMetrics[] {
  const minutesByEra = groupByEra(log.minutes);
  const buysByEra = groupByEra(log.buys);
  const samplesByEra = eraSamplesByEra(samples, log.minutes);
  const summaries: EraMetrics[] = [];
  for (const era of ERA_IDS) {
    const eraMinutes = minutesByEra.get(era);
    if (eraMinutes === undefined || eraMinutes.length === 0) {
      continue;
    }
    const eraSamples = samplesByEra.get(era) ?? [];
    const eraBuys = buysByEra.get(era) ?? [];
    const first = eraMinutes[0];
    const last = eraMinutes[eraMinutes.length - 1];
    const days =
      first === undefined || last === undefined
        ? 0
        : round2((last.atMs - first.atMs) / DAY_MS);
    const dominant = dominantMoveOf(eraSamples);
    const topSpend = topSpendOf(eraBuys);
    summaries.push({
      era,
      minutes: eraMinutes.length,
      days,
      liveMedian: median(
        eraSamples.map((sample) => sample.stretch.payback.liveCount),
      ),
      dominantShare: round3(dominant.share),
      dominantId: dominant.id,
      longestDeadStretch: round2(longestDeadHours(eraSamples, "payback")),
      typeEverBest: neverBest(eraSamples),
      transportLimit: freshShare(
        eraSamples,
        ordered,
        (view) => view.limit === "transport",
      ),
      topSpendId: topSpend.id,
      topSpendShare: round3(topSpend.share),
    });
  }
  return summaries;
}

/** Whether a minute record falls inside the named `horse-stretch` window (#806). */
export function isHorseStretchMinute(
  minute: MinuteLogRecord,
  log: Pick<RunLogData, "horseStretch">,
): boolean {
  const window = log.horseStretch;
  return (
    window !== undefined &&
    minute.era === "horses" &&
    minute.atMs >= window.startMs &&
    minute.atMs <= window.endMs
  );
}

/** Whether a buy record falls inside the named `horse-stretch` window (#806). */
export function isHorseStretchBuy(
  buy: BuyLogRecord,
  log: Pick<RunLogData, "horseStretch">,
): boolean {
  const window = log.horseStretch;
  return (
    window !== undefined &&
    buy.era === "horses" &&
    buy.actionId !== "buyVehicle:truck" &&
    buy.atMs >= window.startMs &&
    buy.atMs <= window.endMs
  );
}

/** Report-only metrics over the `horse-stretch` window (>= 250k wagon to first truck, #806). */
export function summarizeHorseStretch(
  log: RunLogData,
): HorseStretchMetrics | undefined {
  const window = log.horseStretch;
  if (window === undefined) {
    return undefined;
  }
  const minutes = log.minutes.filter((minute) =>
    isHorseStretchMinute(minute, log),
  );
  const buys = log.buys.filter((buy) => isHorseStretchBuy(buy, log));
  let wagonStones = 0;
  let totalStones = 0;
  for (const buy of buys) {
    const stones = buy.deducted.stones ?? 0;
    if (stones > 0) {
      totalStones += stones;
      if (buy.actionId === "buyVehicle:horseWagon") {
        wagonStones += stones;
      }
    }
  }
  let aheadMinutes = 0;
  const ratios: number[] = [];
  for (const minute of minutes) {
    if (minute.mineRockPerSec > minute.carryPerSec) {
      aheadMinutes += 1;
    }
    if (minute.mineRockPerSec > 0) {
      ratios.push(minute.carryPerSec / minute.mineRockPerSec);
    }
  }
  return {
    startDay: window.startDay,
    endDay: window.endDay,
    days: round2(window.endDay - window.startDay),
    minutes: minutes.length,
    buys: buys.length,
    wagonStoneShare: totalStones > 0 ? round3(wagonStones / totalStones) : 0,
    mineAheadOfCarryShare:
      minutes.length > 0 ? round3(aheadMinutes / minutes.length) : 0,
    medianCarryToRock: ratios.length > 0 ? round3(median(ratios)) : Number.NaN,
  };
}

type SittingBucket = {
  readonly sitting: number;
  readonly era: EraId;
  readonly startMs: number;
  readonly endMs: number;
  readonly startDay: number;
  readonly endDay: number;
  readonly minutes: number;
  readonly collapseMinutes: number;
  readonly limitCounts: Readonly<Record<BottleneckLimit, number>>;
  readonly mineAheadMinutes: number;
  readonly buys: number;
  readonly totalEarnSec: number;
  readonly earnByAction: ReadonlyMap<string, number>;
};

type MutableBucket = {
  readonly sitting: number;
  startMs: number;
  endMs: number;
  startDay: number;
  endDay: number;
  minutes: number;
  collapseMinutes: number;
  readonly limitCounts: Record<BottleneckLimit, number>;
  mineAheadMinutes: number;
  buys: number;
  totalEarnSec: number;
  readonly earnByAction: Map<string, number>;
  readonly eraMinuteCounts: Map<EraId, number>;
  readonly eraBuyCounts: Map<EraId, number>;
};

function emptyBucket(
  sitting: number,
  atMs: number,
  day: number,
): MutableBucket {
  return {
    sitting,
    startMs: atMs,
    endMs: atMs,
    startDay: day,
    endDay: day,
    minutes: 0,
    collapseMinutes: 0,
    limitCounts: { transport: 0, builders: 0, good: 0 },
    mineAheadMinutes: 0,
    buys: 0,
    totalEarnSec: 0,
    earnByAction: new Map(),
    eraMinuteCounts: new Map(),
    eraBuyCounts: new Map(),
  };
}

function stretchBounds(bucket: MutableBucket, atMs: number, day: number): void {
  if (atMs < bucket.startMs) {
    bucket.startMs = atMs;
    bucket.startDay = day;
  }
  if (atMs > bucket.endMs) {
    bucket.endMs = atMs;
    bucket.endDay = day;
  }
}

function dominantEra(
  minuteCounts: ReadonlyMap<EraId, number>,
  buyCounts: ReadonlyMap<EraId, number>,
): EraId {
  const source = minuteCounts.size > 0 ? minuteCounts : buyCounts;
  let best: EraId = "horses";
  let bestCount = -1;
  for (const era of ERA_IDS) {
    const count = source.get(era) ?? 0;
    if (count > bestCount) {
      best = era;
      bestCount = count;
    }
  }
  return best;
}

function buildSittingBuckets(log: RunLogData): readonly SittingBucket[] {
  const map = new Map<number, MutableBucket>();
  const get = (sitting: number, atMs: number, day: number): MutableBucket => {
    const existing = map.get(sitting);
    if (existing !== undefined) {
      stretchBounds(existing, atMs, day);
      return existing;
    }
    const created = emptyBucket(sitting, atMs, day);
    map.set(sitting, created);
    return created;
  };
  for (const minute of log.minutes) {
    const bucket = get(minute.sitting, minute.atMs, minute.day);
    bucket.minutes += 1;
    if (minute.liveCount <= 1) {
      bucket.collapseMinutes += 1;
    }
    if (
      minute.limit === "transport" ||
      minute.limit === "builders" ||
      minute.limit === "good"
    ) {
      bucket.limitCounts[minute.limit] += 1;
    }
    if (minute.mineRockPerSec > minute.carryPerSec) {
      bucket.mineAheadMinutes += 1;
    }
    bucket.eraMinuteCounts.set(
      minute.era,
      (bucket.eraMinuteCounts.get(minute.era) ?? 0) + 1,
    );
  }
  for (const buy of log.buys) {
    const bucket = get(buy.sitting, buy.atMs, buy.day);
    bucket.eraBuyCounts.set(
      buy.era,
      (bucket.eraBuyCounts.get(buy.era) ?? 0) + 1,
    );
    if (buy.earnSec !== null && buy.earnSec > 0) {
      bucket.buys += 1;
      bucket.totalEarnSec += buy.earnSec;
      bucket.earnByAction.set(
        buy.actionId,
        (bucket.earnByAction.get(buy.actionId) ?? 0) + buy.earnSec,
      );
    }
  }
  return [...map.values()]
    .sort((left, right) => left.sitting - right.sitting)
    .map((bucket) => ({
      sitting: bucket.sitting,
      era: dominantEra(bucket.eraMinuteCounts, bucket.eraBuyCounts),
      startMs: bucket.startMs,
      endMs: bucket.endMs,
      startDay: bucket.startDay,
      endDay: bucket.endDay,
      minutes: bucket.minutes,
      collapseMinutes: bucket.collapseMinutes,
      limitCounts: bucket.limitCounts,
      mineAheadMinutes: bucket.mineAheadMinutes,
      buys: bucket.buys,
      totalEarnSec: bucket.totalEarnSec,
      earnByAction: bucket.earnByAction,
    }));
}

type WindowTotals = {
  minutes: number;
  collapseMinutes: number;
  readonly limitCounts: Record<BottleneckLimit, number>;
  mineAheadMinutes: number;
  buys: number;
  totalEarnSec: number;
  readonly earnByAction: Map<string, number>;
};

function createWindowTotals(): WindowTotals {
  return {
    minutes: 0,
    collapseMinutes: 0,
    limitCounts: { transport: 0, builders: 0, good: 0 },
    mineAheadMinutes: 0,
    buys: 0,
    totalEarnSec: 0,
    earnByAction: new Map(),
  };
}

function applyBucket(
  totals: WindowTotals,
  bucket: SittingBucket,
  sign: 1 | -1,
): void {
  totals.minutes += sign * bucket.minutes;
  totals.collapseMinutes += sign * bucket.collapseMinutes;
  for (const limit of BOTTLENECK_LIMITS) {
    totals.limitCounts[limit] += sign * bucket.limitCounts[limit];
  }
  totals.mineAheadMinutes += sign * bucket.mineAheadMinutes;
  totals.buys += sign * bucket.buys;
  totals.totalEarnSec =
    totals.buys === 0
      ? 0
      : Math.max(0, totals.totalEarnSec + sign * bucket.totalEarnSec);
  for (const [id, earn] of bucket.earnByAction) {
    const next = (totals.earnByAction.get(id) ?? 0) + sign * earn;
    if (next > 1e-6) {
      totals.earnByAction.set(id, next);
    } else {
      totals.earnByAction.delete(id);
    }
  }
}

type RutHit = {
  readonly flagKind: WeakStretchFlagKind;
  readonly subject: string;
};

function evaluateWindow(totals: WindowTotals): readonly RutHit[] {
  const hits: RutHit[] = [];
  if (totals.buys >= RUT_MONOCULTURE_MIN_BUYS && totals.totalEarnSec > 0) {
    const top = topCount(totals.earnByAction);
    if (
      top.id !== "" &&
      top.count / totals.totalEarnSec >= RUT_MONOCULTURE_SHARE
    ) {
      hits.push({ flagKind: "monoculture", subject: top.id });
    }
  }
  if (totals.minutes > 0) {
    if (totals.collapseMinutes / totals.minutes >= RUT_COLLAPSE_SHARE) {
      hits.push({ flagKind: "collapse", subject: "live<=1" });
    }
    for (const limit of BOTTLENECK_LIMITS) {
      if (totals.limitCounts[limit] / totals.minutes >= RUT_BOTTLENECK_SHARE) {
        hits.push({ flagKind: "bottleneck", subject: limit });
      }
    }
    if (totals.mineAheadMinutes / totals.minutes >= RUT_BOTTLENECK_SHARE) {
      hits.push({ flagKind: "bottleneck", subject: "mine>carry" });
    }
  }
  return hits;
}

function spanShare(
  buckets: readonly SittingBucket[],
  left: number,
  right: number,
  flagKind: WeakStretchFlagKind,
  subject: string,
): number {
  const totals = createWindowTotals();
  for (let index = left; index <= right; index += 1) {
    const bucket = buckets[index];
    if (bucket !== undefined) {
      applyBucket(totals, bucket, 1);
    }
  }
  if (flagKind === "monoculture") {
    return totals.totalEarnSec > 0
      ? (totals.earnByAction.get(subject) ?? 0) / totals.totalEarnSec
      : 0;
  }
  if (totals.minutes === 0) {
    return 0;
  }
  if (flagKind === "collapse") {
    return totals.collapseMinutes / totals.minutes;
  }
  if (subject === "mine>carry") {
    return totals.mineAheadMinutes / totals.minutes;
  }
  return totals.limitCounts[subject as BottleneckLimit] / totals.minutes;
}

type IndexRange = { left: number; right: number };

type RangeEntry = {
  readonly flagKind: WeakStretchFlagKind;
  readonly subject: string;
  readonly spans: IndexRange[];
};

function windowReady(
  buckets: readonly SittingBucket[],
  left: number,
  right: number,
): boolean {
  const start = buckets[left];
  const end = buckets[right];
  return (
    start !== undefined &&
    end !== undefined &&
    right - left + 1 >= RUT_MIN_SITTINGS &&
    end.endMs - start.startMs >= RUT_MIN_HOURS_MS
  );
}

function recordHits(
  ranges: Map<string, RangeEntry>,
  hits: readonly RutHit[],
  left: number,
  right: number,
): void {
  for (const hit of hits) {
    const key = `${hit.flagKind}|${hit.subject}`;
    const entry = ranges.get(key) ?? { ...hit, spans: [] };
    const last = entry.spans[entry.spans.length - 1];
    if (last !== undefined && left <= last.right + 1) {
      last.right = Math.max(last.right, right);
    } else {
      entry.spans.push({ left, right });
    }
    ranges.set(key, entry);
  }
}

function materializeStretches(
  era: EraId,
  buckets: readonly SittingBucket[],
  ranges: ReadonlyMap<string, RangeEntry>,
  meta: {
    readonly policyId: string;
    readonly label: string;
    readonly seed: number;
  },
): readonly WeakStretch[] {
  const stretches: WeakStretch[] = [];
  for (const entry of ranges.values()) {
    for (const span of entry.spans) {
      const first = buckets[span.left];
      const last = buckets[span.right];
      if (first === undefined || last === undefined) {
        continue;
      }
      stretches.push({
        ...meta,
        era,
        flagKind: entry.flagKind,
        subject: entry.subject,
        startDay: first.startDay,
        endDay: last.endDay,
        sittings: span.right - span.left + 1,
        share: round3(
          spanShare(
            buckets,
            span.left,
            span.right,
            entry.flagKind,
            entry.subject,
          ),
        ),
      });
    }
  }
  return stretches;
}

function scanEraBuckets(
  era: EraId,
  buckets: readonly SittingBucket[],
  meta: {
    readonly policyId: string;
    readonly label: string;
    readonly seed: number;
  },
): readonly WeakStretch[] {
  const ranges = new Map<string, RangeEntry>();
  const totals = createWindowTotals();
  let right = -1;
  for (let left = 0; left < buckets.length; left += 1) {
    while (right + 1 < buckets.length && !windowReady(buckets, left, right)) {
      right += 1;
      const added = buckets[right];
      if (added !== undefined) {
        applyBucket(totals, added, 1);
      }
    }
    if (!windowReady(buckets, left, right)) {
      break;
    }
    recordHits(ranges, evaluateWindow(totals), left, right);
    const removed = buckets[left];
    if (removed !== undefined) {
      applyBucket(totals, removed, -1);
    }
  }
  return materializeStretches(era, buckets, ranges, meta);
}

/** Deterministic O(N) sitting-aligned rut finder for one run (#806). */
export function findWeakStretches(
  meta: {
    readonly policyId: string;
    readonly label: string;
    readonly seed: number;
  },
  log: RunLogData,
): readonly WeakStretch[] {
  const buckets = buildSittingBuckets(log);
  const byEra = groupByEra(buckets);
  const found: WeakStretch[] = [];
  for (const era of ERA_IDS) {
    const eraBuckets = byEra.get(era);
    if (eraBuckets === undefined || eraBuckets.length < RUT_MIN_SITTINGS) {
      continue;
    }
    found.push(...scanEraBuckets(era, eraBuckets, meta));
  }
  return found.sort(
    (left, right) =>
      left.startDay - right.startDay ||
      left.era.localeCompare(right.era) ||
      left.flagKind.localeCompare(right.flagKind) ||
      left.subject.localeCompare(right.subject),
  );
}

function finiteMean(values: readonly number[]): number {
  const valid = values.filter((value) => Number.isFinite(value));
  return valid.length === 0 ? Number.NaN : mean(valid);
}

function modeId(ids: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const id of ids) {
    if (id !== "") {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return topCount(counts).id;
}

/** Averages per-era summaries across seeds for one policy, pooling samples for `typeEverBest` (#806). */
export function aggregatePolicyEras(
  policy: { readonly id: string; readonly label: string },
  runs: readonly {
    readonly samples: readonly DecisionSample[];
    readonly log: RunLogData;
  }[],
): readonly PolicyEraRow[] {
  const perRun = runs.map((run) => summarizeEras(run.samples, run.log));
  const pooledSamplesByEra = new Map<EraId, DecisionSample[]>();
  for (const run of runs) {
    const grouped = eraSamplesByEra(run.samples, run.log.minutes);
    for (const [era, list] of grouped) {
      const target = pooledSamplesByEra.get(era) ?? [];
      target.push(...list);
      pooledSamplesByEra.set(era, target);
    }
  }
  const rows: PolicyEraRow[] = [];
  for (const era of ERA_IDS) {
    const entries = perRun.flatMap((list) =>
      list.filter((item) => item.era === era),
    );
    if (entries.length === 0) {
      continue;
    }
    rows.push({
      policyId: policy.id,
      label: policy.label,
      era,
      minutes: Math.round(mean(entries.map((entry) => entry.minutes))),
      days: round2(mean(entries.map((entry) => entry.days))),
      liveMedian: round2(mean(entries.map((entry) => entry.liveMedian))),
      dominantShare: round3(mean(entries.map((entry) => entry.dominantShare))),
      dominantId: modeId(entries.map((entry) => entry.dominantId)),
      longestDeadStretch: round2(
        mean(entries.map((entry) => entry.longestDeadStretch)),
      ),
      typeEverBest: neverBest(pooledSamplesByEra.get(era) ?? []),
      transportLimit: round3(
        finiteMean(entries.map((entry) => entry.transportLimit)),
      ),
      topSpendId: modeId(entries.map((entry) => entry.topSpendId)),
      topSpendShare: round3(mean(entries.map((entry) => entry.topSpendShare))),
    });
  }
  return rows;
}

/** Averages `horse-stretch` summaries across seeds for one policy (#806). */
export function aggregatePolicyHorseStretch(
  policy: { readonly id: string; readonly label: string },
  perRun: readonly (HorseStretchMetrics | undefined)[],
): PolicyHorseStretchRow | undefined {
  const entries = perRun.filter(
    (entry): entry is HorseStretchMetrics => entry !== undefined,
  );
  if (entries.length === 0) {
    return undefined;
  }
  return {
    policyId: policy.id,
    label: policy.label,
    startDay: round2(mean(entries.map((entry) => entry.startDay))),
    endDay: round2(mean(entries.map((entry) => entry.endDay))),
    days: round2(mean(entries.map((entry) => entry.days))),
    minutes: Math.round(mean(entries.map((entry) => entry.minutes))),
    buys: Math.round(mean(entries.map((entry) => entry.buys))),
    wagonStoneShare: round3(
      mean(entries.map((entry) => entry.wagonStoneShare)),
    ),
    mineAheadOfCarryShare: round3(
      mean(entries.map((entry) => entry.mineAheadOfCarryShare)),
    ),
    medianCarryToRock: round3(
      finiteMean(entries.map((entry) => entry.medianCarryToRock)),
    ),
  };
}
