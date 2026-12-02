import type { BuildingId } from "../city";
import {
  actionPrice,
  type Action,
  type ValueContext,
} from "../economy/actions";
import { levelsRates, priceEarnSeconds } from "../economy/valuation";
import { openLevels } from "../mine-levels";
import type { Mountain } from "../mountain";
import {
  GOOD_IDS,
  priceAmount,
  type GoodId,
  type Price,
  type Stock,
} from "../stock";
import { fleetRate, orderNumbers, vehiclePrice } from "../transport";
import { actionsOnTable } from "./decide";
import { orderRates } from "./fresh-kit";
import type { FreshView } from "./fresh-view";
import type { RunMoveEvent } from "./run";
import {
  actionId,
  scoreSpendTable,
  type CompactTableEntry,
  type SpendTableSnapshot,
} from "./score";
import { dayNumber } from "./sittings";
import {
  HORSE_STRETCH_WAGON_MIN_STONES,
  LOG_EPSILON,
  LOG_ROUND_1,
  LOG_ROUND_2,
  LOG_ROUND_3,
} from "./targets";

export { HORSE_STRETCH_WAGON_MIN_STONES } from "./targets";

/**
 * Pure whole-run NDJSON log collector and serializer (#806). Disk writes stay
 * in `tools/strategy-lab.ts` under `reports/lab-log/`.
 */

export const ERA_IDS = ["horses", "trucks", "factory", "research"] as const;
export type EraId = (typeof ERA_IDS)[number];

type StockAmounts = Readonly<Partial<Record<GoodId, number>>>;

export type HorseStretchWindow = {
  readonly startMs: number;
  readonly endMs: number;
  readonly startDay: number;
  readonly endDay: number;
  readonly endedByTruck: boolean;
};

export type RunHeaderRecord = {
  readonly type: "run";
  readonly v: 1;
  readonly sha: string;
  readonly date: string;
  readonly policy: string;
  readonly seed: number;
  readonly factors: Readonly<Record<string, number>>;
  readonly days: number;
  readonly until: BuildingId | null;
  readonly finishDay: number | null;
  readonly horseStretch?: HorseStretchWindow;
};

export type MinuteLogRecord = {
  readonly type: "minute";
  readonly atMs: number;
  readonly day: number;
  readonly sitting: number;
  readonly era: EraId;
  readonly awayBeforeMs?: number;
  readonly limit: FreshView["limit"];
  readonly mineRockPerSec: number;
  readonly carryPerSec: number;
  readonly cityDeliverPerSec: number;
  readonly spent: StockAmounts;
  readonly spentBy: Readonly<Record<string, StockAmounts>>;
  readonly bestId: string;
  readonly liveCount: number;
  readonly close: readonly string[];
  readonly table: readonly CompactTableEntry[];
};

export type BuyLogRecord = {
  readonly type: "buy";
  readonly atMs: number;
  readonly day: number;
  readonly sitting: number;
  readonly era: EraId;
  readonly bundleId: number;
  readonly actionId: string;
  readonly kind: Action["kind"];
  readonly deducted: StockAmounts;
  readonly stickerPrice: StockAmounts;
  readonly earnSec: number | null;
  readonly bestId: string;
  readonly close: readonly string[];
  readonly table?: readonly CompactTableEntry[];
};

export type RunLogRecord = RunHeaderRecord | MinuteLogRecord | BuyLogRecord;

export type RunLogData = {
  readonly minutes: readonly MinuteLogRecord[];
  readonly buys: readonly BuyLogRecord[];
  readonly horseStretch?: HorseStretchWindow;
};

export type ParsedRunLog = RunLogData & {
  readonly header?: RunHeaderRecord;
};

/** Open-ended progression era driven by game state (#806). */
export function eraOf(mountain: Mountain): EraId {
  if (mountain.operational.includes("researchLab")) {
    return "research";
  }
  if (mountain.operational.includes("foundry")) {
    return "factory";
  }
  if (mountain.fleet.truck > 0) {
    return "trucks";
  }
  return "horses";
}

function round1(value: number): number {
  return Math.round(value * LOG_ROUND_1) / LOG_ROUND_1;
}

function round2(value: number): number {
  return Math.round(value * LOG_ROUND_2) / LOG_ROUND_2;
}

function round3(value: number): number {
  return Math.round(value * LOG_ROUND_3) / LOG_ROUND_3;
}

function compactPrice(price: Price): StockAmounts {
  const out: Partial<Record<GoodId, number>> = {};
  for (const { good, amount } of price) {
    if (amount > 0) {
      out[good] = round2((out[good] ?? 0) + amount);
    }
  }
  return out;
}

function hasPositivePrice(price: Price): boolean {
  return price.some(({ amount }) => amount > 0);
}

function stockDeducted(before: Stock, after: Stock): StockAmounts {
  const out: Partial<Record<GoodId, number>> = {};
  for (const good of GOOD_IDS) {
    const diff = before[good] - after[good];
    if (diff > LOG_EPSILON) {
      out[good] = round2(diff);
    }
  }
  return out;
}

function addAmounts(
  target: Partial<Record<GoodId, number>>,
  delta: StockAmounts,
): void {
  for (const good of GOOD_IDS) {
    const amount = delta[good];
    if (amount !== undefined && amount > 0) {
      target[good] = round2((target[good] ?? 0) + amount);
    }
  }
}

function hasAnyAmount(amounts: StockAmounts): boolean {
  return Object.keys(amounts).length > 0;
}

function mineRockRate(mountain: Mountain): number {
  const rates = levelsRates(mountain);
  let total = 0;
  for (const level of openLevels(mountain)) {
    const rate = rates[level];
    total += Math.min(rate.face, rate.haul, rate.lift);
  }
  return round2(total);
}

function cityDeliverRate(mountain: Mountain): number {
  const order = orderRates(mountain);
  const numbers = orderNumbers(mountain, order.income, order.cityCarry);
  return numbers.kind === "unordered" ? 0 : round2(numbers.brings);
}

export type RunLogCollector = {
  readonly onBundleStart: (mountain: Mountain) => void;
  readonly onMove: (event: RunMoveEvent) => void;
  readonly onAway: (awayMs: number) => void;
  readonly onMinute: (input: {
    readonly mountain: Mountain;
    readonly atMs: number;
    readonly sitting: number;
    readonly fresh: FreshView;
    readonly table: SpendTableSnapshot;
  }) => void;
  readonly finish: () => RunLogData;
};

/**
 * Collects compact minute and buy records during one `samplePolicy` run (#806).
 * Captures the clean pre-bundle mountain on `onBundleStart` and scores its
 * choice table once on the bundle's first good-costing buy.
 */
export function createRunLogCollector(context: ValueContext): RunLogCollector {
  const minutes: MinuteLogRecord[] = [];
  const buys: BuyLogRecord[] = [];
  let bundleId = 0;
  let bundleStartMountain: Mountain | undefined;
  let bundleTable: SpendTableSnapshot | undefined;
  let pendingAwayMs = 0;
  let minuteSpent: Partial<Record<GoodId, number>> = {};
  let minuteSpentBy: Record<string, Partial<Record<GoodId, number>>> = {};
  let horseStartMs: number | undefined;
  let horseStartDay: number | undefined;
  let horseEndMs: number | undefined;
  let horseEndDay: number | undefined;
  let endedByTruck = false;
  let lastAtMs = 0;
  let lastDay = 0;

  const noteTruck = (mountain: Mountain, atMs: number, day: number): void => {
    if (
      horseStartMs !== undefined &&
      !endedByTruck &&
      mountain.fleet.truck > 0
    ) {
      horseEndMs = atMs;
      horseEndDay = day;
      endedByTruck = true;
    }
  };

  return {
    onBundleStart(mountain) {
      bundleId += 1;
      bundleStartMountain = mountain;
      bundleTable = undefined;
    },
    onAway(awayMs) {
      if (awayMs > 0) {
        pendingAwayMs += awayMs;
      }
    },
    onMove(event) {
      const { before, after, action, day, atMs, sitting } = event;
      lastAtMs = atMs;
      lastDay = day;
      noteTruck(after, atMs, day);
      if (after === before) {
        return;
      }
      const price = actionPrice(before, action);
      if (!hasPositivePrice(price)) {
        return;
      }
      const id = actionId(action);
      const deducted = stockDeducted(before.stock, after.stock);
      if (hasAnyAmount(deducted)) {
        addAmounts(minuteSpent, deducted);
        const byAction = minuteSpentBy[id] ?? {};
        addAmounts(byAction, deducted);
        minuteSpentBy[id] = byAction;
      }
      const firstInBundle = bundleTable === undefined;
      if (bundleTable === undefined) {
        const cleanBefore = bundleStartMountain ?? before;
        bundleTable = scoreSpendTable(
          cleanBefore,
          atMs,
          context,
          actionsOnTable(cleanBefore, atMs),
        );
      }
      const rawEarn = priceEarnSeconds(before, price);
      const earnSec = Number.isFinite(rawEarn) ? round1(rawEarn) : null;
      buys.push({
        type: "buy",
        atMs,
        day: round3(day),
        sitting,
        era: eraOf(before),
        bundleId,
        actionId: id,
        kind: action.kind,
        deducted,
        stickerPrice: compactPrice(price),
        earnSec,
        bestId: bundleTable.bestId,
        close: bundleTable.close,
        ...(firstInBundle ? { table: bundleTable.table } : {}),
      });
    },
    onMinute({ mountain, atMs, sitting, fresh, table }) {
      const day = dayNumber(atMs);
      lastAtMs = atMs;
      lastDay = day;
      if (
        horseStartMs === undefined &&
        mountain.fleet.truck === 0 &&
        priceAmount(vehiclePrice(mountain, "horseWagon"), "stones") >=
          HORSE_STRETCH_WAGON_MIN_STONES
      ) {
        horseStartMs = atMs;
        horseStartDay = day;
      }
      noteTruck(mountain, atMs, day);
      const awayBeforeMs = pendingAwayMs;
      pendingAwayMs = 0;
      minutes.push({
        type: "minute",
        atMs,
        day: round3(day),
        sitting,
        era: eraOf(mountain),
        ...(awayBeforeMs > 0 ? { awayBeforeMs } : {}),
        limit: fresh.limit,
        mineRockPerSec: mineRockRate(mountain),
        carryPerSec: round2(fleetRate(mountain)),
        cityDeliverPerSec: cityDeliverRate(mountain),
        spent: minuteSpent,
        spentBy: minuteSpentBy,
        bestId: table.bestId,
        liveCount: table.liveCount,
        close: table.close,
        table: table.table,
      });
      minuteSpent = {};
      minuteSpentBy = {};
    },
    finish() {
      const horseStretch =
        horseStartMs === undefined || horseStartDay === undefined
          ? undefined
          : {
              startMs: horseStartMs,
              endMs: horseEndMs ?? lastAtMs,
              startDay: round3(horseStartDay),
              endDay: round3(horseEndDay ?? lastDay),
              endedByTruck,
            };
      return {
        minutes,
        buys,
        ...(horseStretch === undefined ? {} : { horseStretch }),
      };
    },
  };
}

/** Merges header, buy, and minute records in chronological order into NDJSON text (#806). */
export function formatRunLogNdjson(
  header: Omit<RunHeaderRecord, "type" | "v" | "horseStretch">,
  log: RunLogData,
): string {
  const fullHeader: RunHeaderRecord = {
    type: "run",
    v: 1,
    ...header,
    ...(log.horseStretch === undefined
      ? {}
      : { horseStretch: log.horseStretch }),
  };
  const lines: string[] = [JSON.stringify(fullHeader)];
  let buyIndex = 0;
  let minuteIndex = 0;
  while (buyIndex < log.buys.length || minuteIndex < log.minutes.length) {
    const buy = log.buys[buyIndex];
    const minute = log.minutes[minuteIndex];
    if (
      buy !== undefined &&
      (minute === undefined || buy.atMs <= minute.atMs)
    ) {
      lines.push(JSON.stringify(buy));
      buyIndex += 1;
    } else if (minute !== undefined) {
      lines.push(JSON.stringify(minute));
      minuteIndex += 1;
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Parses an NDJSON run log written by `formatRunLogNdjson` (#806). */
export function parseRunLogNdjson(text: string): ParsedRunLog {
  let header: RunHeaderRecord | undefined;
  const minutes: MinuteLogRecord[] = [];
  const buys: BuyLogRecord[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "") {
      continue;
    }
    const parsed = JSON.parse(line) as RunLogRecord;
    if (parsed.type === "run") {
      header = parsed;
    } else if (parsed.type === "minute") {
      minutes.push(parsed);
    } else {
      buys.push(parsed);
    }
  }
  const horseStretch = header?.horseStretch;
  return {
    ...(header === undefined ? {} : { header }),
    minutes,
    buys,
    ...(horseStretch === undefined ? {} : { horseStretch }),
  };
}
