import { applyAction, helperBill, type Action } from "../economy/actions";
import {
  buildingSeconds,
  coversPrice,
  earnSeconds,
  funded,
  goodsAhead,
  goodsIncome,
  levelsRates,
  madeSeconds,
  orderRates,
  productionEarnSeconds,
  secondsSooner,
  withPocket,
} from "../economy/valuation";
import { narrowStage, type Stage } from "../line";
import type { Mountain } from "../mountain";
import { slice2Part1On } from "../part-switch";
import { GOOD_IDS, type Price } from "../stock";
import type { JobId } from "../workforce";
import { FRESH_DUST, RAISE_STEPS } from "./targets";

export {
  buildingSeconds,
  coversPrice,
  earnSeconds,
  funded,
  goodsAhead,
  goodsIncome,
  levelsRates,
  orderRates,
  productionEarnSeconds,
  secondsSooner,
  withPocket,
};

/**
 * What every fresh dad's planner works with (slice 1, Lab, #655, #675): a
 * plan, a mine to try it on, what it costs in each good, and what it does
 * for the building in hand. `fresh-dad` plays parts 1 and 2 with these, and
 * `fresh-levels` the levels of part 3.
 */

/** Moves that go together, applied in order. Empty: nothing to do now. */
export type Plan = readonly Action[];

/** One buy with its stones: a plan and what it costs. */
export type Priced = { readonly plan: Plan; readonly cost: number };

/**
 * A plan tried on a copy, to weigh what it does. The copy counts staffing as
 * taught: a hire asks whether a machine stands idle for the teach dot, which
 * reads the rates of every mine between the plan's moves, and a tried plan's
 * dot is never shown (#675). The moves he plays keep the dot.
 */
export function applied(mountain: Mountain, plan: Plan): Mountain {
  let next =
    plan.length === 0 || mountain.taught.includes("staffing")
      ? mountain
      : { ...mountain, taught: [...mountain.taught, "staffing" as const] };
  for (const action of plan) {
    next = applyAction(next, action, 0);
  }
  return next;
}

/** What a raise chain reads off a mine: its line and each stage's rate. */
export type LineReading = {
  readonly line: number;
  readonly stages: Readonly<Record<Stage, number>>;
};

/** A plan that raises a line, what it costs, and what the line gains. */
export type Raise = Priced & { readonly gain: number };

/**
 * The cheapest way to raise a line: the slowest stage's best buy (what it
 * adds to that stage for what it costs), then the next slowest, until the
 * line moves. Stages tied at the slowest each need one before the line
 * rises. Part 1's line and each level's in part 3 (ruling 7, #675) read
 * their own line and offer their own buys.
 */
export function raiseChain(
  mountain: Mountain,
  read: (mountain: Mountain) => LineReading,
  buys: (state: Mountain, stage: Stage) => readonly Priced[],
): Raise | undefined {
  const start = read(mountain);
  let state = funded(mountain);
  let now = start;
  const plan: Action[] = [];
  let cost = 0;
  for (let step = 0; step < RAISE_STEPS; step += 1) {
    if (now.line > start.line + FRESH_DUST) {
      break;
    }
    const stage = narrowStage(now.stages);
    let best:
      | { buy: Priced; after: Mountain; now: LineReading; worth: number }
      | undefined;
    for (const buy of buys(state, stage)) {
      const after = applied(state, buy.plan);
      const next = read(after);
      const denom = slice2Part1On() ? Math.max(1, buy.cost) : buy.cost;
      const worth = (next.stages[stage] - now.stages[stage]) / denom;
      if (worth > 0 && (best === undefined || worth > best.worth)) {
        best = { buy, after, now: next, worth };
      }
    }
    if (best === undefined) {
      return undefined;
    }
    plan.push(...best.buy.plan);
    cost += best.buy.cost;
    state = best.after;
    now = best.now;
  }
  const gain = now.line - start.line;
  return gain > FRESH_DUST ? { plan, cost, gain } : undefined;
}

/** What the next worker costs. */
export function hirePrice(mountain: Mountain): number {
  return helperBill(mountain, 1);
}

/** Hire one and put him on `job`, or put a free one there. */
export function staffed(mountain: Mountain, job: JobId, free: number): Priced {
  return free > 0
    ? { plan: [{ kind: "placeWorker", job, count: 1 }], cost: 0 }
    : {
        plan: [
          { kind: "buyTier", id: "helper" },
          { kind: "placeWorker", job, count: 1 },
        ],
        cost: hirePrice(mountain),
      };
}

/**
 * What a plan costs in each good (#675): what it takes from a pocket that
 * pays for anything, applied move by move, so each machine is priced after
 * the one before it. A move the rules refuse costs nothing.
 */
export function planPrice(mountain: Mountain, plan: Plan): Price {
  const rich = funded(mountain);
  const after = applied(rich, plan);
  return GOOD_IDS.flatMap((good) => {
    const amount = rich.stock[good] - after.stock[good];
    return amount > 0 ? [{ good, amount }] : [];
  });
}

/**
 * A plan weighed for the building (#675): the seconds sooner the building is
 * up if he buys it out of the pocket (its price added to the pocket first,
 * so buying it must beat keeping the goods for the order), and the seconds
 * the mine takes to make its price. Infinity saved when the building cannot
 * finish without it and can with it. `covered` when the pocket holds its
 * price now.
 */
export type Weighed = {
  readonly plan: Plan;
  readonly price: Price;
  readonly saved: number;
  readonly earn: number;
  readonly covered: boolean;
};

export function weighed(mountain: Mountain, plan: Plan): Weighed {
  const price = planPrice(mountain, plan);
  const rich = withPocket(mountain, price);
  const bought = applied(rich, plan);
  const before = buildingSeconds(rich);
  const after = buildingSeconds(bought);
  // While the building cannot finish as the mine stands (a level nobody
  // works), what a plan can bring sooner is the goods the mine makes.
  const saved =
    before === Infinity && after === Infinity
      ? secondsSooner(madeSeconds(rich), madeSeconds(bought))
      : secondsSooner(before, after);
  return {
    plan,
    price,
    saved,
    earn: productionEarnSeconds(mountain, price),
    covered: coversPrice(mountain, price, 1),
  };
}

/**
 * It brings the building sooner by more than the mine takes to make its
 * price; or the building cannot finish without it and the pocket holds its
 * price, though the mine makes none of a good it costs (a saw's brick with
 * nobody on the Topsoil).
 */
export function pays(weigh: Weighed): boolean {
  if (weigh.saved === Infinity) {
    return weigh.covered || Number.isFinite(weigh.earn);
  }
  return (
    Number.isFinite(weigh.earn) &&
    weigh.saved > FRESH_DUST &&
    weigh.saved >= weigh.earn
  );
}

/** Seconds saved per second of income spent, a second at least: what the dad ranks plans by. Infinity for a plan the building cannot finish without. */
export function worth(weigh: Weighed): number {
  return weigh.saved === Infinity
    ? Infinity
    : weigh.saved / Math.max(1, weigh.earn);
}
