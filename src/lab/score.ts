import type { Trouble } from "../hazards";
import type { Mountain } from "../mountain";
import { effectiveRates } from "../rates";
import { onTrip, station } from "../engineers";
import { lineOf, lineView } from "../line";
import { TIERS } from "../tiers";
import {
  listActions,
  valueOf,
  type Action,
  type ValueContext,
} from "../economy/actions";
import { MOVE_KINDS, type DecisionSample } from "./measure";
import {
  COMPARE_LESS,
  CRAFTED_SOURCE,
  HORIZON_SEC,
  LIVE_RATIO,
  LOG_ROUND_1,
  TENDING_SOURCE,
  VALUE_TIE,
} from "./targets";

export type ScoreInput = {
  readonly mountain: Mountain;
  readonly now: number;
  readonly context: ValueContext;
  /** The table this dad is weighing. Defaults to every legal move. */
  readonly actions?: readonly Action[];
  readonly atMs: number;
  readonly trouble?: Trouble;
  /**
   * Spends this dad weighs. When omitted, the stretch uses `actions`
   * (or the whole legal list, when that was omitted too).
   */
  readonly stretchActions?: readonly Action[];
};

type Priced = {
  readonly id: string;
  readonly kind: Action["kind"];
  readonly paybackSec: number;
  readonly perStone: number;
  readonly waitSec: number;
  readonly affordable: boolean;
};

type Summary = {
  readonly liveCount: number;
  readonly affordableLive: number;
  readonly bestId: string;
  readonly bestKind: Action["kind"] | "";
  readonly waitToAffordSec: number;
};

export type CompactTableEntry = readonly [
  id: string,
  paybackSec: number | null,
  affordable: boolean,
];

export type SpendTableSnapshot = {
  readonly bestId: string;
  readonly liveCount: number;
  readonly close: readonly string[];
  readonly table: readonly CompactTableEntry[];
};

const EMPTY: Summary = {
  liveCount: 0,
  affordableLive: 0,
  bestId: "",
  bestKind: "",
  waitToAffordSec: 0,
};

export function actionId(action: Action): string {
  switch (action.kind) {
    case "buyTier":
    case "buyUpgrade":
      return `${action.kind}:${action.id}`;
    case "promote":
      return "promote";
    case "station":
      return `station:${String(action.index)}:${action.post}`;
    case "send":
      return `send:${String(action.index)}:${action.tunnel}`;
    case "recall":
      return `recall:${String(action.index)}`;
    case "fixTrouble":
      return `fixTrouble:${action.tier}`;
    case "placeOrder":
    case "holdOrder":
    case "resumeOrder":
      return action.kind;
    case "buyVehicle":
      return `buyVehicle:${action.id}`;
    case "buyMaker":
      return `buyMaker:${action.id}`;
    case "expandStockyard":
      return action.kind;
    case "placeWorker":
    case "freeWorker":
      return `${action.kind}:${action.job}`;
    case "sinkShaft":
      return action.level === "crystal"
        ? `${action.kind}:${action.level}`
        : action.kind;
    case "buyGraniteMachine":
      return action.level === "crystal"
        ? `buyGraniteMachine:${action.level}:${action.id}`
        : `buyGraniteMachine:${action.id}`;
    case "assignHoist":
    case "unassignHoist":
      return `${action.kind}:${action.level}`;
    case "startResearch":
      return `startResearch:${action.id}`;
    case "cancelResearch":
    case "installResearch":
      return action.kind;
    case "assignRunVehicle":
    case "unassignRunVehicle":
      return `${action.kind}:${action.run}`;
  }
}

function waitToAfford(
  pocket: number,
  cost: number,
  gain: number,
  payback: number,
): number {
  if (!(cost > pocket)) {
    return 0;
  }
  if (!(gain > 0)) {
    return Number.POSITIVE_INFINITY;
  }
  const afford = payback - cost / gain;
  return afford > 0 ? afford : 0;
}

function valueScoreOf(
  cost: number,
  gain: number,
  paybackSec: number,
  waitSec: number,
  hasMultiGoodPrice: boolean,
): number {
  if (cost === 0) {
    return gain > 0 ? Number.POSITIVE_INFINITY : 0;
  }
  if (hasMultiGoodPrice) {
    const paybackAfterBuy = paybackSec - waitSec;
    return paybackAfterBuy > 0 && Number.isFinite(paybackAfterBuy)
      ? 1 / paybackAfterBuy
      : 0;
  }
  return gain / cost;
}

function price(
  mountain: Mountain,
  action: Action,
  context: ValueContext,
  now: number,
): Priced {
  const priced = valueOf(mountain, action, HORIZON_SEC, context, now);
  const gain = priced.gainPerSec;
  const cost = priced.cost;
  const waitSec =
    priced.waitToAffordSec ??
    waitToAfford(mountain.stock.stones, cost, gain, priced.paybackSec);
  const affordable = priced.affordable ?? !(cost > mountain.stock.stones);
  return {
    id: actionId(action),
    kind: action.kind,
    paybackSec: priced.paybackSec,
    perStone: valueScoreOf(
      cost,
      gain,
      priced.paybackSec,
      waitSec,
      priced.price !== undefined,
    ),
    waitSec,
    affordable,
  };
}

/** Lower payback wins. An equal payback keeps the earlier offer. */
function betterPayback(move: Priced, best: Priced): boolean {
  const scale = Math.max(
    Math.abs(move.paybackSec),
    Math.abs(best.paybackSec),
    1,
  );
  return (best.paybackSec - move.paybackSec) / scale > VALUE_TIE;
}

function evaluatePayback(moves: readonly Priced[]): {
  readonly summary: Summary;
  readonly close: readonly string[];
} {
  let best: Priced | undefined;
  for (const move of moves) {
    if (!Number.isFinite(move.paybackSec)) {
      continue;
    }
    if (best === undefined || betterPayback(move, best)) {
      best = move;
    }
  }
  if (best === undefined) {
    return { summary: EMPTY, close: [] };
  }
  const ceiling = best.paybackSec * LIVE_RATIO;
  const closeMoves: Priced[] = [];
  let affordableLive = 0;
  for (const move of moves) {
    if (!(move.paybackSec <= ceiling)) {
      continue;
    }
    closeMoves.push(move);
    if (move.affordable) {
      affordableLive += 1;
    }
  }
  closeMoves.sort(comparePayback);
  return {
    summary: {
      liveCount: closeMoves.length,
      affordableLive,
      bestId: best.id,
      bestKind: best.kind,
      waitToAffordSec: best.waitSec,
    },
    close: closeMoves.map((move) => move.id),
  };
}

/**
 * Next finite payback over the best one. The dead-stretch report uses it
 * to say how far the second buy sits from the one the dad is saving for.
 */
function nextPaybackRatio(moves: readonly Priced[]): number {
  let best: number | undefined;
  let next: number | undefined;
  for (const move of moves) {
    if (!Number.isFinite(move.paybackSec)) {
      continue;
    }
    if (best === undefined || move.paybackSec < best) {
      next = best;
      best = move.paybackSec;
      continue;
    }
    if (next === undefined || move.paybackSec < next) {
      next = move.paybackSec;
    }
  }
  if (best === undefined || next === undefined || !(best > 0)) {
    return Number.POSITIVE_INFINITY;
  }
  return next / best;
}

function byValue(moves: readonly Priced[]): Summary {
  let best: Priced | undefined;
  for (const move of moves) {
    if (best === undefined || move.perStone > best.perStone) {
      best = move;
    }
  }
  if (best === undefined || !(best.perStone > 0)) {
    return EMPTY;
  }
  const floor = best.perStone / LIVE_RATIO;
  let liveCount = 0;
  let affordableLive = 0;
  for (const move of moves) {
    if (!(move.perStone >= floor)) {
      continue;
    }
    liveCount += 1;
    if (move.affordable) {
      affordableLive += 1;
    }
  }
  return {
    liveCount,
    affordableLive,
    bestId: best.id,
    bestKind: best.kind,
    waitToAffordSec: best.waitSec,
  };
}

function rested(mountain: Mountain): Mountain {
  let next = mountain;
  for (const [index, engineer] of mountain.engineers.entries()) {
    if (engineer.post !== "camp" && !onTrip(mountain, engineer.name)) {
      next = station(next, index, "camp");
    }
  }
  return next;
}

function outputShare(
  mountain: Mountain,
  now: number,
  trouble: Trouble | undefined,
): Readonly<Record<string, number>> {
  const posted = effectiveRates(mountain, now, trouble);
  const postedResting = effectiveRates(rested(mountain), now, trouble);
  const parts = new Map<string, number>();
  let total = 0;
  for (const tier of TIERS) {
    const amount =
      postedResting.running[tier.id] * postedResting.tierSpeed[tier.id];
    if (amount > 0) {
      parts.set(tier.id, amount);
      total += amount;
    }
  }
  // The crew moves what the line moves (#534), so the machines' parts are
  // scaled to it and stay in the units of the deltas.
  if (total > 0) {
    const line = lineOf(postedResting.tierSpeed, postedResting.running);
    for (const [id, amount] of parts) {
      parts.set(id, (amount * line) / total);
    }
    total = line;
  }
  const tending = posted.exactCrewPerSecond - postedResting.exactCrewPerSecond;
  if (tending > 0) {
    parts.set(TENDING_SOURCE, tending);
    total += tending;
  }
  if (!(total > 0)) {
    return {};
  }
  // Crafted gear retired in #769; CRAFTED_SOURCE stays wired at 0 share.
  const share: Record<string, number> = { [CRAFTED_SOURCE]: 0 };
  for (const [key, amount] of parts) {
    share[key] = amount / total;
  }
  return share;
}

function optionKinds(actions: readonly Action[]): readonly Action["kind"][] {
  const seen = new Set(actions.map((action) => action.kind));
  return MOVE_KINDS.filter((kind) => seen.has(kind));
}

function viewOf(summary: Summary): DecisionSample["stretch"]["payback"] {
  return {
    liveCount: summary.liveCount,
    affordableLive: summary.affordableLive,
    waitToAffordSec: summary.waitToAffordSec,
    bestId: summary.bestId,
    bestKind: summary.bestKind,
  };
}

function roundPayback(seconds: number): number | null {
  return Number.isFinite(seconds)
    ? Math.round(seconds * LOG_ROUND_1) / LOG_ROUND_1
    : null;
}

function comparePayback(left: Priced, right: Priced): number {
  const leftFinite = Number.isFinite(left.paybackSec);
  const rightFinite = Number.isFinite(right.paybackSec);
  if (leftFinite && rightFinite) {
    return left.paybackSec - right.paybackSec;
  }
  if (leftFinite) {
    return COMPARE_LESS;
  }
  return rightFinite ? 1 : 0;
}

function compactTable(
  moves: readonly Priced[],
  evaluated = evaluatePayback(moves),
): SpendTableSnapshot {
  const ordered = [...moves].sort(comparePayback);
  const table: CompactTableEntry[] = ordered.map((move) => [
    move.id,
    roundPayback(move.paybackSec),
    move.affordable,
  ]);
  return {
    bestId: evaluated.summary.bestId,
    liveCount: evaluated.summary.liveCount,
    close: evaluated.close,
    table,
  };
}

/** Compact spend-table snapshot for NDJSON logging (scored once per bundle or minute, #806). */
export function scoreSpendTable(
  mountain: Mountain,
  now: number,
  context: ValueContext,
  actions: readonly Action[],
): SpendTableSnapshot {
  return compactTable(
    actions.map((action) => price(mountain, action, context, now)),
  );
}

/** One decision sample plus its compact spend-table snapshot from a single pricing pass (#806). */
export function scoreDecisionWithTable(input: ScoreInput): {
  readonly sample: DecisionSample;
  readonly table: SpendTableSnapshot;
} {
  const actions =
    input.actions ?? listActions(input.mountain, input.now, input.trouble);
  const priced = actions.map((action) =>
    price(input.mountain, action, input.context, input.now),
  );
  const paybackEval = evaluatePayback(priced);
  const pricedById = new Map(priced.map((entry) => [entry.id, entry]));
  const stretchList = input.stretchActions ?? actions;
  const stretchPriced =
    input.stretchActions === undefined
      ? priced
      : input.stretchActions.map(
          (action) =>
            pricedById.get(actionId(action)) ??
            price(input.mountain, action, input.context, input.now),
        );
  const stretchEval =
    input.stretchActions === undefined
      ? paybackEval
      : evaluatePayback(stretchPriced);
  const stretchValue = byValue(stretchPriced);
  const rates = effectiveRates(input.mountain, input.now, input.trouble);
  return {
    table: compactTable(stretchPriced, stretchEval),
    sample: {
      atMs: input.atMs,
      liveCount: paybackEval.summary.liveCount,
      affordableLive: paybackEval.summary.affordableLive,
      bestId: paybackEval.summary.bestId,
      bestKind: paybackEval.summary.bestKind,
      waitToAffordSec: paybackEval.summary.waitToAffordSec,
      crewPerSec: rates.exactCrewPerSecond,
      pocket: input.mountain.stock.stones,
      outputShare: outputShare(input.mountain, input.now, input.trouble),
      line: lineView(rates.tierSpeed, rates.running),
      optionKinds: optionKinds(actions),
      stretchOptionKinds: optionKinds(stretchList),
      nextPaybackRatio: nextPaybackRatio(priced),
      stretch: {
        payback: viewOf(stretchEval.summary),
        value: viewOf(stretchValue),
        nextPaybackRatio: nextPaybackRatio(stretchPriced),
      },
    },
  };
}

/** One decision sample from the mountain the dad is looking at. */
export function scoreDecision(input: ScoreInput): DecisionSample {
  return scoreDecisionWithTable(input).sample;
}
