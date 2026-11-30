import {
  buildingById,
  nextBuilding,
  placeOrder,
  resumeOrder,
} from "../city";
import { activeFactors } from "./factors";
import { makerRate } from "../makers";
import { openLevels, type MineLevelId } from "../mine-levels";
import { steadyIncome, steadyLevels } from "../mine-piles";
import type { Mountain } from "../mountain";
import { slice2Part1On } from "../part-switch";
import {
  slice2GrossRockRate,
  slice2OrderRates,
  slice2SteadyIncome,
} from "../slice2-flow";
import { GOOD_IDS, type GoodId, type Price, type Stock } from "../stock";
import { secondsToFinish } from "../transport";

/**
 * Shared steady-state economy valuation helpers (#805). Imported by
 * `src/economy/actions.ts` (`valueOf`) and re-exported by `src/lab/fresh-kit.ts`
 * so simulated play and lab spend scoring read the same steady-state model
 * without an import cycle.
 */

/** How a player spends the horizon. The player type's schedule supplies it. */
export type ValueContext = {
  /** Seconds at the mountain in one cycle of the schedule. */
  readonly liveSeconds: number;
  /** Seconds away in that same cycle, before the away cap. */
  readonly awaySeconds: number;
};

/** What `valueOf` says a move is worth. Payback is seconds. */
export type ActionValue = {
  /** Extra income, stones a second (or equivalent rate for multi-good spends). */
  readonly gainPerSec: number;
  /** Stones to pay (or total good units for multi-good spends). */
  readonly cost: number;
  /**
   * Cookie Monster: wait-to-afford + earn-back time.
   * Infinite when the move does not improve throughput or building finish.
   */
  readonly paybackSec: number;
  /** Full multi-good price including hired workers needed to run the buy. */
  readonly price?: Price;
  /** Multi-good wait until pocket covers `price` at current steady income. */
  readonly waitToAffordSec?: number;
  /** Full-price multi-good earn time (`priceEarnSeconds`) at current steady income. */
  readonly earnSec?: number;
  /** True when current pocket covers every good in `price`. */
  readonly affordable?: boolean;
};

/** Float-dust floor matching `FRESH_DUST` in `src/lab/targets.ts`. */
const RATE_DUST = 1e-9;

/** Goods a second for an idle level's good in `madeSeconds`, matching `AT_ONCE`. */
const AT_ONCE = 1e12;

/** As much of every good as anything costs. */
const RICH = Number.MAX_SAFE_INTEGER;

/** The level whose rock makes a good, for the goods a level's maker makes. */
const GOOD_LEVEL: Readonly<Partial<Record<GoodId, MineLevelId>>> = {
  brick: "topsoil",
  cutStone: "granite",
  glass: "crystal",
};

/**
 * A reading of a mountain, kept per mountain: a mountain is never changed in
 * place, and the lab weighs the same one many times a second (#675). The
 * sweep's factors are part of the answer, so another map reads again.
 */
function perMountain<T>(
  read: (mountain: Mountain) => T,
): (mountain: Mountain) => T {
  const kept = new WeakMap<
    Mountain,
    { readonly factors: ReturnType<typeof activeFactors>; readonly value: T }
  >();
  return (mountain) => {
    const factors = activeFactors();
    const hit = kept.get(mountain);
    if (hit !== undefined && hit.factors === factors) {
      return hit.value;
    }
    const value = read(mountain);
    kept.set(mountain, { factors, value });
    return value;
  };
}

/**
 * What the mine brings of each good a second at full output: the running
 * makers take their rock/goods and make their good of it, and the rest is
 * stone. Under Slice 2 Part 1 (#767), physical transport carries rock from
 * the pitheads into stockyard and makers.
 */
export const goodsIncome: (mountain: Mountain) => Partial<Stock> = perMountain(
  (mountain) =>
    slice2Part1On() ? slice2SteadyIncome(mountain) : steadyIncome(mountain),
);

/** Production income and City delivery carry rate for the current order. */
export const orderRates: (mountain: Mountain) => {
  readonly income: Partial<Stock>;
  readonly cityCarry: number | undefined;
} = perMountain((mountain) =>
  slice2Part1On()
    ? slice2OrderRates(mountain)
    : { income: goodsIncome(mountain), cityCarry: undefined },
);

/** Each level's stages at full output (`steadyLevels`), read once a mountain. */
export const levelsRates: typeof steadyLevels = perMountain(steadyLevels);

/**
 * Gross rock/s carried off all open pitheads (under Slice 2 Part 1, via
 * `slice2GrossRockRate`), or total steady rock lifted across open levels
 * before Slice 2.
 */
export const grossRockThroughput: (mountain: Mountain) => number = perMountain(
  (mountain) => {
    if (slice2Part1On()) {
      return slice2GrossRockRate(mountain);
    }
    const levels = levelsRates(mountain);
    let total = 0;
    for (const level of openLevels(mountain)) {
      const rates = levels[level];
      total += Math.min(rates.face, rates.haul, rates.lift);
    }
    return total;
  },
);

/** Seconds until the building is up if the order delivered from now, at what the mine brings of each good. */
export const buildingSeconds: (mountain: Mountain) => number = perMountain(
  (mountain) => {
    const resumed = resumeOrder(mountain);
    const rates = orderRates(resumed);
    return secondsToFinish(resumed, 1, rates.income, rates.cityCarry);
  },
);

/**
 * When no City order is active yet and a next building exists, place its order
 * so valuation evaluates against the building the player is building toward
 * (e.g., while waiting to sink the Granite shaft before The Foundry).
 */
export function forBuilding(mountain: Mountain): Mountain {
  if (
    mountain.project.kind === "unordered" &&
    nextBuilding(mountain) !== undefined
  ) {
    return placeOrder(mountain);
  }
  return mountain;
}

/** A copy with a pocket that pays for anything, to try a plan on. */
export function funded(mountain: Mountain): Mountain {
  const stock: Record<GoodId, number> = { ...mountain.stock };
  for (const good of GOOD_IDS) {
    stock[good] = RICH;
  }
  return { ...mountain, stock };
}

/** The mountain with `price` added to its pocket. */
export function withPocket(mountain: Mountain, price: Price): Mountain {
  const stock: Record<GoodId, number> = { ...mountain.stock };
  for (const line of price) {
    stock[line.good] += line.amount;
  }
  return { ...mountain, stock };
}

/** The pocket holds `hoardK` times each good of the price. */
export function coversPrice(
  mountain: Mountain,
  price: Price,
  hoardK: number,
): boolean {
  return price.every(
    (line) => mountain.stock[line.good] >= line.amount * Math.max(1, hoardK),
  );
}

/**
 * Goods the building in hand (or the next) still requires in its steps to
 * come. A good it does not require is spare: what the pocket holds of it
 * buys at no cost to the order (#675).
 */
export function goodsAhead(mountain: Mountain): ReadonlySet<GoodId> {
  const project = mountain.project;
  const building =
    project.kind === "unordered"
      ? nextBuilding(mountain)
      : buildingById(project.site.building);
  if (building === undefined) {
    return new Set();
  }
  const from = project.kind === "unordered" ? 0 : project.site.step;
  return new Set(
    building.steps
      .slice(from)
      .flatMap((price) =>
        price.filter((line) => line.amount > 0).map((line) => line.good),
      ),
  );
}

/**
 * Seconds the mine takes to make a price at what it brings now, good by
 * good, added up: Infinity when it makes none of a good the price asks for.
 * A spare good (`goodsAhead`), or one the mine makes none of now, counts
 * only what the pocket lacks of it (used exclusively by `fresh-dad.ts`).
 */
export function earnSeconds(mountain: Mountain, price: Price): number {
  const income = goodsIncome(mountain);
  const ahead = goodsAhead(mountain);
  let seconds = 0;
  for (const line of price) {
    const rate = income[line.good] ?? 0;
    const made = rate > RATE_DUST;
    const amount =
      ahead.has(line.good) && made
        ? line.amount
        : Math.max(0, line.amount - mountain.stock[line.good]);
    if (amount <= 0) {
      continue;
    }
    seconds += made ? amount / rate : Infinity;
  }
  return seconds;
}

/**
 * Full-price production time across all positive lines of `price`, never
 * subtracting current `mountain.stock`: returns `Infinity` if any required
 * good has zero steady income (#805).
 */
export function priceEarnSeconds(mountain: Mountain, price: Price): number {
  const income = goodsIncome(mountain);
  let seconds = 0;
  for (const line of price) {
    if (line.amount <= 0) {
      continue;
    }
    const rate = income[line.good] ?? 0;
    if (!(rate > RATE_DUST)) {
      return Infinity;
    }
    seconds += line.amount / rate;
  }
  return seconds;
}

/**
 * Seconds until `mountain.stock` covers every line of `price` at current
 * steady income (`0` when already covered, `Infinity` if any lacking good has
 * zero steady income).
 */
export function waitSeconds(mountain: Mountain, price: Price): number {
  if (coversPrice(mountain, price, 1)) {
    return 0;
  }
  const income = goodsIncome(mountain);
  let wait = 0;
  for (const line of price) {
    const short = line.amount - mountain.stock[line.good];
    if (short <= 0) {
      continue;
    }
    const rate = income[line.good] ?? 0;
    if (!(rate > RATE_DUST)) {
      return Infinity;
    }
    wait = Math.max(wait, short / rate);
  }
  return wait;
}

/** Seconds sooner: Infinity when only `after` can finish, none when neither can. */
export function secondsSooner(before: number, after: number): number {
  if (before === Infinity) {
    return after === Infinity ? 0 : Infinity;
  }
  return Math.max(0, before - after);
}

/** Seconds until the building is up as `buildingSeconds`, with the goods of a level that lifts nothing coming at once. */
export function madeSeconds(mountain: Mountain): number {
  const resumed = resumeOrder(mountain);
  const rates = orderRates(resumed);
  const income: Partial<Record<GoodId, number>> = { ...rates.income };
  const levels = levelsRates(mountain);
  const ahead = goodsAhead(mountain);
  let idleLevel = false;
  for (const good of ahead) {
    const level = GOOD_LEVEL[good];
    const levelRate = level === undefined ? undefined : levels[level];
    if (
      levelRate !== undefined &&
      Math.min(levelRate.face, levelRate.haul, levelRate.lift) <= RATE_DUST
    ) {
      income[good] = AT_ONCE;
      idleLevel = true;
    }
  }
  if (idleLevel && ahead.has("parts") && (income.parts ?? 0) <= RATE_DUST) {
    const factory =
      makerRate(mountain, "partsPress") +
      (mountain.makers.glassworks > 0
        ? makerRate(mountain, "precisionAssembly")
        : 0);
    if (factory > RATE_DUST) {
      income.parts = factory;
    }
  }
  return secondsToFinish(resumed, 1, income, rates.cityCarry);
}

/** Merges multiple `Price` arrays by good, preserving first-seen order and dropping zero lines. */
export function combinePrices(...prices: readonly Price[]): Price {
  const totals = new Map<GoodId, number>();
  const order: GoodId[] = [];
  for (const price of prices) {
    for (const line of price) {
      if (line.amount <= 0) {
        continue;
      }
      if (!totals.has(line.good)) {
        order.push(line.good);
      }
      totals.set(line.good, (totals.get(line.good) ?? 0) + line.amount);
    }
  }
  return order.map((good) => ({ good, amount: totals.get(good) ?? 0 }));
}
