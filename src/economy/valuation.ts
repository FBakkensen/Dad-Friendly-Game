import { unassignHoists } from "../cages";
import { buildingById, nextBuilding, placeOrder, resumeOrder } from "../city";
import { buyCrew, tierLocked } from "../crew";
import { activeFactors } from "./factors";
import {
  buyMaker,
  makerJob,
  makerOpen,
  makerPrice,
  makerRate,
  makerWorkersPerUnit,
  type MakerId,
} from "../makers";
import {
  crystalOpen,
  graniteOpen,
  openDeeperLevel,
  openLevels,
  shaftOpen,
  shaftPrice,
  sinkShaft,
  withLevelMachine,
  type DeeperLevelId,
  type LevelMachineId,
  type MineLevelId,
} from "../mine-levels";
import { steadyIncome, steadyLevels } from "../mine-piles";
import type { Mountain } from "../mountain";
import { slice2Part1On } from "../part-switch";
import { effectiveRates, paidAwayMs } from "../rates";
import {
  researchAvailable,
  researchDone,
  researchPrice,
  type ResearchId,
} from "../research";
import { slice2IncomeRates, slice2OrderRates } from "../slice2-flow";
import {
  GOOD_IDS,
  pay as payStock,
  priceAmount,
  priceTotal,
  type GoodId,
  type Price,
  type Stock,
} from "../stock";
import {
  MAX_STOCKYARD_LEVEL,
  expandPrice,
  expandStockyard,
  stockpileRoom,
  stockyardOpen,
} from "../stockyard";
import {
  machineStaff,
  tierById,
  tierCost,
  tierGood,
  type TierId,
} from "../tiers";
import {
  buyVehicle,
  fleetRate,
  secondsToFinish,
  vehicleOpen,
  vehiclePrice,
  type VehicleId,
} from "../transport";
import {
  JOB_IDS,
  LEVEL_JOBS,
  STAGE_JOB,
  freeWorkers,
  jobOpen,
  jobRoom,
  placeWorker,
  type JobId,
} from "../workforce";

/**
 * Shared steady-state economy valuation helpers and unified multi-good spend
 * scoring (#805). Imported by `src/economy/actions.ts` (`valueOf`) and
 * re-exported by `src/lab/fresh-kit.ts` so simulated play and lab spend
 * scoring read the same steady-state model without an import cycle.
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

/** Float-dust floor shared with `src/lab/targets.ts` (`FRESH_DUST`). */
export const RATE_DUST = 1e-9;

/** Goods a second for an idle level's good in `madeSeconds`. */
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

const steadySlice2Rates = /* @__PURE__ */ perMountain((mountain: Mountain) =>
  slice2IncomeRates(mountain),
);

/**
 * What the mine brings of each good a second at full output: the running
 * makers take their rock/goods and make their good of it, and the rest is
 * stone. Under Slice 2 Part 1 (#767), physical transport carries rock from
 * the pitheads into stockyard and makers.
 */
export const goodsIncome: (mountain: Mountain) => Partial<Stock> =
  /* @__PURE__ */ perMountain((mountain) =>
    slice2Part1On()
      ? steadySlice2Rates(mountain).income
      : steadyIncome(mountain),
  );

/** Gross steady-state production/s before downstream maker/Factory consumption (#821). */
export const grossGoodsIncome: (mountain: Mountain) => Partial<Stock> =
  /* @__PURE__ */ perMountain((mountain) =>
    slice2Part1On() ? steadySlice2Rates(mountain).gross : goodsIncome(mountain),
  );

/** Production income and City delivery carry rate for the current order. */
export const orderRates: (mountain: Mountain) => {
  readonly income: Partial<Stock>;
  readonly cityCarry: number | undefined;
} = /* @__PURE__ */ perMountain((mountain) =>
  slice2Part1On()
    ? slice2OrderRates(mountain)
    : { income: goodsIncome(mountain), cityCarry: undefined },
);

/** Each level's stages at full output (`steadyLevels`), read once a mountain. */
export const levelsRates: typeof steadyLevels =
  /* @__PURE__ */ perMountain(steadyLevels);

/**
 * Gross rock/s carried off all open pitheads (under Slice 2 Part 1, via
 * `slice2IncomeRates`), or total steady rock lifted across open levels
 * before Slice 2.
 */
export const grossRockThroughput: (mountain: Mountain) => number =
  /* @__PURE__ */ perMountain((mountain) => {
    if (slice2Part1On()) {
      return steadySlice2Rates(mountain).grossRock;
    }
    const levels = levelsRates(mountain);
    let total = 0;
    for (const level of openLevels(mountain)) {
      const rates = levels[level];
      total += Math.min(rates.face, rates.haul, rates.lift);
    }
    return total;
  });

/** Seconds until the building is up if the order delivered from now, at what the mine brings of each good. */
export const buildingSeconds: (mountain: Mountain) => number =
  /* @__PURE__ */ perMountain((mountain) => {
    const resumed = resumeOrder(mountain);
    const rates = orderRates(resumed);
    return secondsToFinish(resumed, 1, rates.income, rates.cityCarry);
  });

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

function goodProductionRate(
  mountain: Mountain,
  gross: Partial<Stock>,
  good: GoodId,
): number {
  return good === "stones"
    ? Math.max(gross.stones ?? 0, grossRockThroughput(mountain))
    : (gross[good] ?? 0);
}

function goodEarnSeconds(
  mountain: Mountain,
  income: Partial<Stock>,
  gross: Partial<Stock>,
  good: GoodId,
  amount: number,
): number {
  if (amount <= 0) {
    return 0;
  }
  const held = Math.min(amount, mountain.stock[good]);
  const short = amount - held;
  const rate = held > 0 ? goodProductionRate(mountain, gross, good) : 0;
  const heldSec = rate > RATE_DUST ? held / rate : 0;
  if (short <= 0) {
    return heldSec;
  }
  const net = income[good] ?? 0;
  return net > RATE_DUST ? heldSec + short / net : Infinity;
}

/**
 * Production time across `price` without double-charging held stock as free:
 * charges held stock (`min(amount, stock)`) at gross production (or gross rock
 * throughput for `stones`) and any shortfall at steady net income (`Infinity`
 * if net income is zero), falling back to `0` held cost only when both net
 * and gross production are zero (#821).
 */
export function productionEarnSeconds(
  mountain: Mountain,
  price: Price,
): number {
  const income = goodsIncome(mountain);
  const gross = grossGoodsIncome(mountain);
  let seconds = 0;
  for (const line of price) {
    const lineSec = goodEarnSeconds(
      mountain,
      income,
      gross,
      line.good,
      line.amount,
    );
    if (!Number.isFinite(lineSec)) {
      return Infinity;
    }
    seconds += lineSec;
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

// ---------------------------------------------------------------------------
// Unified multi-good spend valuation (#805)

/** What the next `count` workers cost, hired one after another. */
export function helperBill(mountain: Mountain, count: number): number {
  const helper = tierById("helper");
  let cost = 0;
  for (let extra = 0; extra < count; extra += 1) {
    cost += tierCost(helper, mountain.owned.helper + extra);
  }
  return cost;
}

/** Multi-good price for `count` units of `id` bought one after another. */
export function tierUnitPrice(
  mountain: Mountain,
  id: TierId,
  count = 1,
): Price {
  const tier = tierById(id);
  let amount = 0;
  for (let i = 0; i < count; i += 1) {
    amount += tierCost(tier, mountain.owned[id] + i);
  }
  return amount > 0 ? [{ good: tierGood(id), amount }] : [];
}

/** The pay fraction `accrueAway` applies. */
export function awayFactor(mountain: Mountain): number {
  return Math.round(effectiveRates(mountain).awayPay * 1e9) / 1e9;
}

/** Paid away seconds in one schedule cycle, clamped at the away cap. */
function paidAwaySeconds(awaySeconds: number): number {
  return awaySeconds <= 0 ? 0 : paidAwayMs(awaySeconds * 1000) / 1000;
}

/**
 * Rate averaged across one live/away schedule cycle: live time earns
 * `liveRate`, paid away time earns `awayRate * awayPay`, and unpaid away time
 * earns 0. Returns `liveRate` when the cycle is zero.
 */
export function scheduleWeighted(
  liveRate: number,
  awayRate: number,
  context: ValueContext,
  awayPay: number,
): number {
  const { liveSeconds, awaySeconds } = context;
  const cycle = liveSeconds + awaySeconds;
  if (!(cycle > 0)) {
    return liveRate;
  }
  const paidAway = paidAwaySeconds(awaySeconds);
  return (liveSeconds * liveRate + paidAway * awayRate * awayPay) / cycle;
}

/**
 * Fraction of wall-clock time the mine produces at live speed under `context`,
 * sharing the exact schedule weighting used by `incomePerSecond`.
 */
export function scheduleShare(
  mountain: Mountain,
  context: ValueContext,
): number {
  return scheduleWeighted(1, 1, context, awayFactor(mountain));
}

function scaleTime(liveSec: number, scale: number): number {
  if (liveSec <= 0) {
    return 0;
  }
  return scale > RATE_DUST ? liveSec / scale : Infinity;
}

function hireAndPlace(
  state: Mountain,
  job: JobId,
  needed: number,
  toHire: number,
): Mountain {
  let next = state;
  for (let i = 0; i < toHire; i += 1) {
    next = buyCrew(next, "helper");
  }
  return needed > 0 ? placeWorker(next, job, needed) : next;
}

function staffPlan(
  mountain: Mountain,
  needed: number,
): { readonly toHire: number; readonly staffPrice: Price } {
  const toHire = Math.max(0, needed - freeWorkers(mountain));
  const stones = helperBill(mountain, toHire);
  return {
    toHire,
    staffPrice: stones > 0 ? [{ good: "stones", amount: stones }] : [],
  };
}

function zeroSpendValue(
  mountain: Mountain,
  price: Price,
  context: ValueContext,
  waitOverrideSec?: number,
  earnOverrideSec?: number,
): ActionValue {
  const scale = scheduleShare(mountain, context);
  return {
    gainPerSec: 0,
    cost: priceTotal(price),
    paybackSec: Infinity,
    price,
    waitToAffordSec:
      waitOverrideSec ?? scaleTime(waitSeconds(mountain, price), scale),
    earnSec:
      earnOverrideSec ?? scaleTime(priceEarnSeconds(mountain, price), scale),
    affordable: coversPrice(mountain, price, 1),
  };
}

function isStoneOnly(price: Price): boolean {
  return price.length > 0 && price.every((line) => line.good === "stones");
}

function throughputPaybackSec(
  evalPrice: Price,
  scaledBase: number,
  scaledGain: number,
  waitSec: number,
  earnSec: number,
): number {
  if (!(scaledGain > RATE_DUST)) {
    return Infinity;
  }
  if (isStoneOnly(evalPrice)) {
    const stones = priceAmount(evalPrice, "stones");
    return stones > 0 ? waitSec + stones / scaledGain : Infinity;
  }
  if (scaledBase > RATE_DUST && Number.isFinite(earnSec) && earnSec > 0) {
    return waitSec + earnSec * (scaledBase / scaledGain);
  }
  return Infinity;
}

function buildingPaybackSec(
  rich: Mountain,
  bought: Mountain,
  waitSec: number,
  earnSec: number,
  affordable: boolean,
): number {
  const tBefore = buildingSeconds(rich);
  const tAfter = buildingSeconds(bought);
  const bothInf = tBefore === Infinity && tAfter === Infinity;
  const saved = bothInf
    ? secondsSooner(madeSeconds(rich), madeSeconds(bought))
    : secondsSooner(tBefore, tAfter);
  if (saved === Infinity) {
    if (!affordable && !Number.isFinite(earnSec)) {
      return Infinity;
    }
    return waitSec + Math.max(1, Number.isFinite(earnSec) ? earnSec : 0);
  }
  if (!(saved > RATE_DUST) || !Number.isFinite(earnSec) || !(earnSec > 0)) {
    return Infinity;
  }
  const effectiveAfter = bothInf ? madeSeconds(bought) : tAfter;
  const paybackAfterBuy =
    effectiveAfter > 0
      ? earnSec * (effectiveAfter / saved)
      : Math.max(1, earnSec);
  return waitSec + paybackAfterBuy;
}

type ChannelEval = {
  readonly mountain: Mountain;
  readonly context: ValueContext;
  readonly actionPrice: Price;
  readonly evalPrice: Price;
  readonly applyBundle: (base: Mountain) => Mountain;
  readonly waitOverrideSec?: number;
  readonly earnOverrideSec?: number;
};

function evaluateChannels(input: ChannelEval): ActionValue {
  const { mountain, context, actionPrice, evalPrice, applyBundle } = input;
  const scale = scheduleShare(mountain, context);
  const cost = priceTotal(actionPrice);
  const affordable = coversPrice(mountain, actionPrice, 1);
  const waitSec = scaleTime(
    input.waitOverrideSec ?? waitSeconds(mountain, actionPrice),
    scale,
  );
  const earnSec = scaleTime(
    input.earnOverrideSec ?? priceEarnSeconds(mountain, evalPrice),
    scale,
  );
  const base = grossRockThroughput(mountain);
  const gain = grossRockThroughput(applyBundle(funded(mountain))) - base;
  const scaledBase = base * scale;
  const scaledGain = gain * scale;
  const tPayback = throughputPaybackSec(
    evalPrice,
    scaledBase,
    scaledGain,
    waitSec,
    earnSec,
  );
  const target = forBuilding(mountain);
  const rich = withPocket(target, evalPrice);
  const bPayback = buildingPaybackSec(
    rich,
    applyBundle(rich),
    waitSec,
    earnSec,
    affordable,
  );
  const paybackSec = Math.min(tPayback, bPayback);
  if (!Number.isFinite(paybackSec)) {
    return {
      gainPerSec: 0,
      cost,
      paybackSec: Infinity,
      price: actionPrice,
      waitToAffordSec: waitSec,
      earnSec,
      affordable,
    };
  }
  const paybackAfterBuy = Math.max(0, paybackSec - waitSec);
  const gainPerSec =
    tPayback <= bPayback && scaledGain > RATE_DUST
      ? scaledGain
      : paybackAfterBuy > 0
        ? cost / paybackAfterBuy
        : cost;
  return {
    gainPerSec,
    cost,
    paybackSec,
    price: actionPrice,
    waitToAffordSec: waitSec,
    earnSec,
    affordable,
  };
}

function levelLineRate(mountain: Mountain, level: MineLevelId): number {
  const rates = levelsRates(mountain)[level];
  return Math.min(rates.face, rates.haul, rates.lift);
}

function levelWithMostHoists(
  state: Mountain,
  exclude: DeeperLevelId,
): MineLevelId | undefined {
  let best: MineLevelId | undefined;
  let bestCount = 0;
  for (const other of openLevels(state)) {
    const count = state.cages.assigned[other];
    if (other !== exclude && count > bestCount) {
      best = other;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Starter drilling + haulage workers (1 each) on a deeper level with 0 rock flow,
 * plus freeing one assigned hoist (free move) or adding a hoisting worker when
 * no cage currently serves `level`.
 */
function starterLevelStep(
  state: Mountain,
  level: DeeperLevelId,
): { readonly next: Mountain; readonly price: Price } {
  const jobs = [LEVEL_JOBS[level].face, LEVEL_JOBS[level].haul] as const;
  let next = state;
  let price: Price = [];
  for (const job of jobs) {
    if (next.jobs[job] > 0) {
      continue;
    }
    const { toHire, staffPrice } = staffPlan(next, 1);
    price = combinePrices(price, staffPrice);
    next = hireAndPlace(next, job, 1, toHire);
  }
  if (levelsRates(next)[level].lift <= RATE_DUST) {
    const donor = levelWithMostHoists(next, level);
    if (donor !== undefined) {
      next = unassignHoists(next, donor, 1);
    }
  }
  if (levelsRates(next)[level].lift <= RATE_DUST) {
    const { toHire, staffPrice } = staffPlan(next, 1);
    price = combinePrices(price, staffPrice);
    next = hireAndPlace(next, "hoisting", 1, toHire);
  }
  return { next, price };
}

/** Staffed maker step applied on a rich state, returning the next state and its price. */
function makerStep(
  state: Mountain,
  id: MakerId,
): { readonly next: Mountain; readonly price: Price } {
  const needed = makerWorkersPerUnit(id);
  const { toHire, staffPrice } = staffPlan(state, needed);
  const price = combinePrices(makerPrice(state, id), staffPrice);
  const bought = buyMaker(state, id);
  const next = hireAndPlace(bought, makerJob(id), needed, toHire);
  return { next, price };
}

/** Evaluates `buyTier` under Slice 2 Part 1 (machines + best open job for `helper`). */
export function valueTierSlice2(
  mountain: Mountain,
  id: TierId,
  context: ValueContext,
): ActionValue {
  const tier = tierById(id);
  const basePrice = tierUnitPrice(mountain, id);
  if (tierLocked(mountain, tier)) {
    return zeroSpendValue(mountain, basePrice, context);
  }
  if (tier.staff === 0) {
    return valueHelperSlice2(mountain, basePrice, context);
  }
  const stage = tier.stage;
  if (stage === undefined) {
    return zeroSpendValue(mountain, basePrice, context);
  }
  const needed = machineStaff(tier);
  const { toHire, staffPrice } = staffPlan(mountain, needed);
  const fullPrice = combinePrices(basePrice, staffPrice);
  const job = STAGE_JOB[stage];
  return evaluateChannels({
    mountain,
    context,
    actionPrice: fullPrice,
    evalPrice: fullPrice,
    applyBundle: (state) =>
      hireAndPlace(buyCrew(state, id), job, needed, toHire),
  });
}

function valueHelperSlice2(
  mountain: Mountain,
  price: Price,
  context: ValueContext,
): ActionValue {
  const scale = scheduleShare(mountain, context);
  const cost = priceTotal(price);
  const affordable = coversPrice(mountain, price, 1);
  const waitSec = scaleTime(waitSeconds(mountain, price), scale);
  const earnSec = scaleTime(priceEarnSeconds(mountain, price), scale);
  const base = grossRockThroughput(mountain);
  const scaledBase = base * scale;
  const target = forBuilding(mountain);
  const rich = withPocket(target, price);
  const fundedStart = funded(mountain);
  let best: ActionValue = zeroSpendValue(
    mountain,
    price,
    context,
    waitSec,
    earnSec,
  );
  for (const job of JOB_IDS) {
    if (!jobOpen(mountain, job) || jobRoom(mountain, job) <= 0) {
      continue;
    }
    const applyJob = (state: Mountain): Mountain =>
      placeWorker(buyCrew(state, "helper"), job, 1);
    const scaledGain =
      (grossRockThroughput(applyJob(fundedStart)) - base) * scale;
    const tPay = throughputPaybackSec(
      price,
      scaledBase,
      scaledGain,
      waitSec,
      earnSec,
    );
    const bPay = buildingPaybackSec(
      rich,
      applyJob(rich),
      waitSec,
      earnSec,
      affordable,
    );
    const paybackSec = Math.min(tPay, bPay);
    if (paybackSec < best.paybackSec) {
      const afterBuy = Math.max(0, paybackSec - waitSec);
      const gainPerSec =
        tPay <= bPay && scaledGain > RATE_DUST
          ? scaledGain
          : afterBuy > 0
            ? cost / afterBuy
            : cost;
      best = {
        gainPerSec,
        cost,
        paybackSec,
        price,
        waitToAffordSec: waitSec,
        earnSec,
        affordable,
      };
    }
  }
  return best;
}

/** Evaluates `buyVehicle` (1 driver, free worker first else hired). */
export function valueVehicle(
  mountain: Mountain,
  id: VehicleId,
  context: ValueContext,
): ActionValue {
  const basePrice = vehiclePrice(mountain, id);
  const { toHire, staffPrice } = staffPlan(mountain, 1);
  const fullPrice = combinePrices(basePrice, staffPrice);
  if (!vehicleOpen(mountain, id)) {
    return zeroSpendValue(mountain, fullPrice, context);
  }
  return evaluateChannels({
    mountain,
    context,
    actionPrice: fullPrice,
    evalPrice: fullPrice,
    applyBundle: (state) =>
      hireAndPlace(buyVehicle(state, id), "driving", 1, toHire),
  });
}

function glassworksBootstrapValue(
  mountain: Mountain,
  context: ValueContext,
  actionPrice: Price,
  needCrystal: boolean,
  needPrec: boolean,
): ActionValue {
  const richBase = funded(mountain);
  const step1 = makerStep(richBase, "glassworks");
  const withCrystal = needCrystal
    ? starterLevelStep(step1.next, "crystal")
    : { next: step1.next, price: [] as Price };
  const step1Price = combinePrices(step1.price, withCrystal.price);
  const step2 = needPrec
    ? makerStep(withCrystal.next, "precisionAssembly")
    : { next: withCrystal.next, price: [] as Price };
  const evalPrice = combinePrices(step1Price, step2.price);
  const totalEarn = needPrec
    ? priceEarnSeconds(mountain, step1Price) +
      priceEarnSeconds(withCrystal.next, step2.price)
    : priceEarnSeconds(mountain, step1Price);
  return evaluateChannels({
    mountain,
    context,
    actionPrice,
    evalPrice,
    earnOverrideSec: totalEarn,
    applyBundle: (state) => {
      const a = makerStep(state, "glassworks").next;
      const b = needCrystal ? starterLevelStep(a, "crystal").next : a;
      return needPrec ? makerStep(b, "precisionAssembly").next : b;
    },
  });
}

/** Evaluates `buyMaker` (standalone or with bootstrap unlock chain for saw/glassworks). */
export function valueMaker(
  mountain: Mountain,
  id: MakerId,
  context: ValueContext,
): ActionValue {
  const needed = makerWorkersPerUnit(id);
  const { toHire, staffPrice } = staffPlan(mountain, needed);
  const actionPrice = combinePrices(makerPrice(mountain, id), staffPrice);
  if (!makerOpen(mountain, id)) {
    return zeroSpendValue(mountain, actionPrice, context);
  }
  if (
    id === "saw" &&
    graniteOpen(mountain) &&
    levelLineRate(mountain, "granite") <= RATE_DUST
  ) {
    const richBase = funded(mountain);
    const s1 = makerStep(richBase, "saw");
    const s2 = starterLevelStep(s1.next, "granite");
    const evalPrice = combinePrices(s1.price, s2.price);
    return evaluateChannels({
      mountain,
      context,
      actionPrice,
      evalPrice,
      applyBundle: (state) =>
        starterLevelStep(makerStep(state, "saw").next, "granite").next,
    });
  }
  if (id === "glassworks") {
    const needCrystal =
      crystalOpen(mountain) && levelLineRate(mountain, "crystal") <= RATE_DUST;
    const needPrec =
      mountain.makers.glassworks === 0 &&
      mountain.makers.precisionAssembly === 0 &&
      goodsAhead(forBuilding(mountain)).has("parts");
    if (needCrystal || needPrec) {
      return glassworksBootstrapValue(
        mountain,
        context,
        actionPrice,
        needCrystal,
        needPrec,
      );
    }
  }
  return evaluateChannels({
    mountain,
    context,
    actionPrice,
    evalPrice: actionPrice,
    applyBundle: (state) =>
      hireAndPlace(buyMaker(state, id), makerJob(id), needed, toHire),
  });
}

function awayLiftForStockyard(
  mountain: Mountain,
  expanded: Mountain,
  context: ValueContext,
): number {
  const cycle = context.liveSeconds + context.awaySeconds;
  if (!(cycle > 0) || !(context.awaySeconds > 0)) {
    return 0;
  }
  const paidAwaySec = paidAwaySeconds(context.awaySeconds);
  const awayPay = awayFactor(mountain);
  if (!(paidAwaySec > 0) || !(awayPay > 0)) {
    return 0;
  }
  const income = goodsIncome(mountain);
  const ahead = goodsAhead(forBuilding(mountain));
  let savedProdSec = 0;
  for (const good of ahead) {
    const rate = income[good] ?? 0;
    if (!(rate > RATE_DUST)) {
      continue;
    }
    const awayProduced = rate * awayPay * paidAwaySec;
    const oldRoom = Math.max(
      0,
      stockpileRoom(mountain, good) - mountain.stock[good],
    );
    const newRoom = Math.max(
      0,
      stockpileRoom(expanded, good) - mountain.stock[good],
    );
    const extra = Math.max(
      0,
      Math.min(awayProduced, newRoom) - Math.min(awayProduced, oldRoom),
    );
    savedProdSec += extra / rate;
  }
  return savedProdSec / cycle;
}

/** Evaluates `expandStockyard` via away-cap relief on needed goods or unblocking a capped spend. */
export function valueExpandStockyard(
  mountain: Mountain,
  context: ValueContext,
  unblocksSpend: (expanded: Mountain) => boolean,
): ActionValue {
  const price = expandPrice(mountain);
  if (!stockyardOpen(mountain) || mountain.stockyard >= MAX_STOCKYARD_LEVEL) {
    return zeroSpendValue(mountain, price, context);
  }
  const scale = scheduleShare(mountain, context);
  const cost = priceTotal(price);
  const affordable = coversPrice(mountain, price, 1);
  const liveEarnSec = priceEarnSeconds(mountain, price);
  const waitSec = scaleTime(waitSeconds(mountain, price), scale);
  const earnSec = scaleTime(liveEarnSec, scale);
  const expanded = expandStockyard(funded(mountain));
  const lift = awayLiftForStockyard(mountain, expanded, context);
  const awayPayback =
    lift > RATE_DUST && Number.isFinite(liveEarnSec) && liveEarnSec > 0
      ? waitSec + liveEarnSec / lift
      : Infinity;
  const unblockPayback =
    (affordable || Number.isFinite(earnSec)) && unblocksSpend(expanded)
      ? waitSec + Math.max(1, Number.isFinite(earnSec) ? earnSec : 0)
      : Infinity;
  const paybackSec = Math.min(awayPayback, unblockPayback);
  if (!Number.isFinite(paybackSec)) {
    return zeroSpendValue(mountain, price, context, waitSec, earnSec);
  }
  const afterBuy = Math.max(0, paybackSec - waitSec);
  return {
    gainPerSec: afterBuy > 0 ? cost / afterBuy : cost,
    cost,
    paybackSec,
    price,
    waitToAffordSec: waitSec,
    earnSec,
    affordable,
  };
}

/** Evaluates `sinkShaft` (Granite or Crystal) using its immediate unlock bootstrap chain. */
export function valueSinkShaft(
  mountain: Mountain,
  context: ValueContext,
  level: DeeperLevelId = "granite",
): ActionValue {
  const actionPrice = shaftPrice(level);
  if (!shaftOpen(mountain, level)) {
    return zeroSpendValue(mountain, actionPrice, context);
  }
  const ahead = goodsAhead(forBuilding(mountain));
  if (level === "granite") {
    if (!ahead.has("cutStone") && !ahead.has("parts")) {
      return zeroSpendValue(mountain, actionPrice, context);
    }
    const richBase = funded(mountain);
    const sunk = sinkShaft(richBase, "granite");
    const staffed = starterLevelStep(sunk, "granite");
    const withSaw = makerStep(staffed.next, "saw");
    const evalPrice = combinePrices(actionPrice, staffed.price, withSaw.price);
    return evaluateChannels({
      mountain,
      context,
      actionPrice,
      evalPrice,
      applyBundle: (state) => {
        const a = sinkShaft(state, "granite");
        const b = starterLevelStep(a, "granite").next;
        return makerStep(b, "saw").next;
      },
    });
  }
  if (!ahead.has("parts") && !ahead.has("glass")) {
    return zeroSpendValue(mountain, actionPrice, context);
  }
  const richBase = funded(mountain);
  const sunk = sinkShaft(richBase, "crystal");
  const staffed = starterLevelStep(sunk, "crystal");
  const withGlass = makerStep(staffed.next, "glassworks");
  const step1Price = combinePrices(actionPrice, staffed.price, withGlass.price);
  const needPrec =
    ahead.has("parts") && mountain.makers.precisionAssembly === 0;
  const withPrec = needPrec
    ? makerStep(withGlass.next, "precisionAssembly")
    : { next: withGlass.next, price: [] as Price };
  const evalPrice = combinePrices(step1Price, withPrec.price);
  const totalEarn = needPrec
    ? priceEarnSeconds(mountain, step1Price) +
      priceEarnSeconds(withGlass.next, withPrec.price)
    : priceEarnSeconds(mountain, step1Price);
  return evaluateChannels({
    mountain,
    context,
    actionPrice,
    evalPrice,
    earnOverrideSec: totalEarn,
    applyBundle: (state) => {
      const a = sinkShaft(state, "crystal");
      const b = starterLevelStep(a, "crystal").next;
      const c = makerStep(b, "glassworks").next;
      return needPrec ? makerStep(c, "precisionAssembly").next : c;
    },
  });
}

/** Evaluates `buyGraniteMachine` (Granite or Crystal level machine + required staff). */
export function valueGraniteMachine(
  mountain: Mountain,
  id: LevelMachineId,
  count: number,
  context: ValueContext,
  level: DeeperLevelId = "granite",
): ActionValue {
  const tier = tierById(id);
  const basePrice = tierUnitPrice(mountain, id, count);
  const needed = machineStaff(tier) * count;
  const { toHire, staffPrice } = staffPlan(mountain, needed);
  const fullPrice = combinePrices(basePrice, staffPrice);
  if (
    openDeeperLevel(mountain, level) === undefined ||
    tierLocked(mountain, tier) ||
    tier.stage === undefined ||
    tier.stage === "lift"
  ) {
    return zeroSpendValue(mountain, fullPrice, context);
  }
  const job = LEVEL_JOBS[level][tier.stage];
  return evaluateChannels({
    mountain,
    context,
    actionPrice: fullPrice,
    evalPrice: fullPrice,
    applyBundle: (state) => {
      let next = state;
      for (let i = 0; i < count; i += 1) {
        const bought = buyCrew(next, id);
        if (bought.owned[id] > next.owned[id]) {
          next = withLevelMachine(bought, level, id);
        }
      }
      return hireAndPlace(next, job, needed, toHire);
    },
  });
}

/** Evaluates `startResearch` (transport delivery wait + installed steady-state delta). */
export function valueStartResearch(
  mountain: Mountain,
  id: ResearchId,
  context: ValueContext,
): ActionValue {
  const price = researchPrice(id);
  const fleet = fleetRate(mountain);
  const deliverySec = fleet > RATE_DUST ? priceTotal(price) / fleet : Infinity;
  const liveWaitSec = Math.max(waitSeconds(mountain, price), deliverySec);
  if (!researchAvailable(mountain, id) || researchDone(mountain, id)) {
    const scale = scheduleShare(mountain, context);
    return zeroSpendValue(
      mountain,
      price,
      context,
      scaleTime(liveWaitSec, scale),
    );
  }
  return evaluateChannels({
    mountain,
    context,
    actionPrice: price,
    evalPrice: price,
    waitOverrideSec: liveWaitSec,
    applyBundle: (state) => {
      const paid = payStock(state, price);
      return {
        ...paid,
        research: {
          ...paid.research,
          done: [...paid.research.done, id],
        },
      };
    },
  });
}
