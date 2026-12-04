import type { BuildingId } from "../city";
import { nextBuilding } from "../city";
import type { Action } from "../economy/actions";
import type { Mountain } from "../mountain";
import { activeFactors } from "../economy/factors";
import { PART_TWO_OFF, PLAY_FACTORS, SLICE_2_PART_3_OFF } from "../part-switch";
import { createWorld, step, type World } from "./world";
import { sticker } from "./decide";
import { playFresh, resetAssignmentWeighing } from "./fresh-dad";
import { fixDelayMs, type Policy, type PolicyParams } from "./policy";
import { dayNumber } from "./sittings";
import {
  DEFAULT_MAX_DAYS,
  MS_PER_SECOND,
  SAMPLE_INTERVAL_SEC,
} from "./targets";

type PolicyPurchase = {
  readonly day: number;
  readonly id: string;
  readonly price: number;
};

export type PolicyRun = {
  readonly finishDay: number | undefined;
  readonly buys: readonly PolicyPurchase[];
  readonly world: World;
};

export type RunMoveEvent = {
  readonly before: Mountain;
  readonly after: Mountain;
  readonly action: Action;
  readonly day: number;
  readonly atMs: number;
  readonly sitting: number;
};

export type RunOptions = {
  readonly policy: Policy;
  readonly seed: number;
  readonly maxDays?: number;
  /** Stop after this many live seconds. The gap after them is not played. */
  readonly maxLiveSeconds?: number;
  readonly mountain?: Mountain;
  /** Called at the end of each live second, after the dad's moves. */
  readonly observe?: (world: World) => void;
  /** Called before each non-empty `freshPlan` bundle executes, with the clean pre-bundle mountain (#806). */
  readonly onBundleStart?: (mountain: Mountain) => void;
  /** Called for every applied move inside `playFresh` (#806). */
  readonly onMove?: (event: RunMoveEvent) => void;
  /** Called after an away gap completes, with its duration in ms (#806). */
  readonly onAway?: (world: World, awayMs: number) => void;
  /** Stop after the second or gap where this becomes true. */
  readonly until?: (world: World) => boolean;
};

/** Shared `--until <buildingId>` stop predicate used by both in-process and worker runs (#806). */
export function untilBuildingOperational(
  buildingId: BuildingId,
): (world: World) => boolean {
  return (world) => world.mountain.operational.includes(buildingId);
}

/**
 * The mine the strategy lab plays (#772, #780, #782): the live game's
 * `PLAY_FACTORS` plus Slice 2 Part 3 (manual transport assignment, The Rail
 * Depot, and Trains), one part ahead of play until the Part 3 switch-on (#786).
 */
export const LAB_FACTORS: Readonly<Record<string, 0>> = Object.freeze({
  ...PLAY_FACTORS,
  [SLICE_2_PART_3_OFF]: 0,
});

/** What a run says when its caller forgot the game's factors (#737). */
export const NOT_FRESH =
  "runPolicy plays only the game's mine: wrap the run in withFactors(PLAY_FACTORS, ...), or name part2.off to play part 1 alone (#737, #739).";

/**
 * Plays one policy on the shared clock. Live seconds tick and the dad
 * plays his plans. The gap pays away time. The same seed replays the same
 * run. Only the game's mine is played (#737): a caller who names no part 2
 * switch forgot `PLAY_FACTORS`, and it throws. Naming it 1 plays part 1
 * alone, as `--factors part2.off=1` does (#739).
 */
export function runPolicy(options: RunOptions): PolicyRun {
  if (activeFactors()?.[PART_TWO_OFF] === undefined) {
    throw new Error(NOT_FRESH);
  }
  resetAssignmentWeighing();
  const { policy, seed } = options;
  const params = policy.params;
  const maxDays = options.maxDays ?? DEFAULT_MAX_DAYS;
  let world = createWorld(seed, options.mountain);
  const buys: PolicyPurchase[] = [];
  let finishDay: number | undefined;
  let live = 0;
  const note = () => {
    if (finishDay === undefined && runDone(world.mountain)) {
      finishDay = dayNumber(world.clock);
    }
  };
  const stop = (): boolean => {
    options.observe?.(world);
    return options.until?.(world) === true;
  };
  const spent = (): boolean =>
    options.maxLiveSeconds !== undefined && live >= options.maxLiveSeconds;

  for (
    let session = 0;
    session < maxDays * params.sessionsPerDay;
    session += 1
  ) {
    const seconds = params.minutesPerSession * SAMPLE_INTERVAL_SEC;
    for (let second = 0; second < seconds; second += 1) {
      if (spent()) {
        return { finishDay, buys, world };
      }
      world = playSecond(world, policy, buys, session, options);
      live += 1;
      note();
      if (stop()) {
        return { finishDay, buys, world };
      }
    }
    if (spent()) {
      return { finishDay, buys, world };
    }
    const gapMs = policy.schedule.gapMs(session, seed);
    world = step(world, gapMs, "away");
    options.onAway?.(world, gapMs);
    note();
    if (stop() || runDone(world.mountain)) {
      break;
    }
  }
  return { finishDay, buys, world };
}

/**
 * The run's end: the last building built so far is operational (slice 1,
 * Lab: the Warehouse's roof with part 2 on, the Foundry's with part 3).
 */
export function runDone(mountain: Mountain): boolean {
  return nextBuilding(mountain) === undefined;
}

/** One live second of the mine, with the dad's way of fixing trouble. */
function liveSecond(world: World, params: PolicyParams): World {
  const fix = fixDelayMs(params.trouble);
  return step(
    world,
    MS_PER_SECOND,
    "live",
    fix === undefined ? undefined : { playerFixMs: fix },
  );
}

/** The moves that spend stones, which the run records with their price. */
const BUY_KINDS: ReadonlySet<Action["kind"]> = new Set([
  "buyTier",
  "buyUpgrade",
  "buyVehicle",
  "buyMaker",
]);

type Buy = Extract<
  Action,
  { kind: "buyTier" | "buyUpgrade" | "buyVehicle" | "buyMaker" }
>;

function isBuy(action: Action): action is Buy {
  return BUY_KINDS.has(action.kind);
}

/**
 * A second in a fresh mine (#655): the mine works, then the dad plays his
 * plans. No engineers or tunnels: the fresh mine has none.
 */
function playSecond(
  world: World,
  policy: Policy,
  buys: PolicyPurchase[],
  sitting: number,
  options: Pick<RunOptions, "onBundleStart" | "onMove">,
): World {
  const worked = liveSecond(world, policy.params);
  const day = dayNumber(worked.clock);
  const played = playFresh(
    worked.mountain,
    worked.clock,
    policy.fresh,
    policy.params.hoardK,
    (before, action, after) => {
      if (isBuy(action)) {
        buys.push({ day, id: action.id, price: sticker(before, action) });
      }
      options.onMove?.({
        before,
        after,
        action,
        day,
        atMs: worked.clock,
        sitting,
      });
    },
    options.onBundleStart,
  );
  return { ...worked, mountain: played };
}
