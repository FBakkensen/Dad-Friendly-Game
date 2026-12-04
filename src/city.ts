import type { Mountain } from "./mountain";
import {
  partThreeOn,
  partTwoOn,
  slice2Part2On,
  slice2Part3On,
} from "./part-switch";
import {
  EMPTY_STOCK,
  GOOD_IDS,
  addedStock,
  priceAmount,
  stonesPrice,
  type GoodId,
  type Price,
  type Stock,
} from "./stock";

/**
 * The city (slice 1, rule 6, #654): one project at a time. A project is a
 * building, and a building rises in three steps. He orders it once, and
 * transport (src/transport.ts) carries what each step requires. With its
 * roof on, a building is operational and gives its power.
 */

/** A building's three steps, in order: foundation, structure, roof. */
export type StepIndex = 0 | 1 | 2;

/** The last step: the building goes operational when it is built in. */
export const ROOF: StepIndex = 2;

/** What an operational building gives, read from its row. */
type Power = {
  /** The night shift output (share of the crew's speed) it lights the night to. */
  readonly nightShift?: number;
  /** What it multiplies every stockpile's room by (src/stockyard.ts). */
  readonly stockyard?: number;
};

type BuildingRow = {
  readonly id: string;
  readonly name: string;
  /** The part that puts it in play (#666, #771, #781): 1–3 are Slice 1, 4 is Slice 2 Part 2, 5 is Slice 2 Part 3. */
  readonly part: 1 | 2 | 3 | 4 | 5;
  /** What each step requires, as a short list of goods (#560). */
  readonly steps: readonly [Price, Price, Price];
  readonly power: Power;
};

/**
 * In the order he builds them. Part 1 has the Light Tower; the Warehouse
 * requires brick and comes with part 2 (#666), and the Foundry, with cut
 * stone, with part 3. The lab set the Light Tower's steps (#655): a casual
 * dad has its roof on in about two days. The Warehouse's are the spec's
 * starting numbers, for the lab (#667).
 */
const BUILDING_ROWS = [
  {
    id: "lightTower",
    name: "The Light Tower",
    part: 1,
    steps: [stonesPrice(25_000), stonesPrice(250_000), stonesPrice(1_000_000)],
    // "Lights the night: night shift output is 45%, up from 30%."
    power: { nightShift: 0.45 },
  },
  {
    id: "warehouse",
    name: "The Warehouse",
    part: 2,
    steps: [
      [
        { good: "stones", amount: 8_000_000 },
        { good: "brick", amount: 1_000_000 },
      ],
      [
        { good: "stones", amount: 15_000_000 },
        { good: "brick", amount: 4_000_000 },
      ],
      [{ good: "brick", amount: 12_000_000 }],
    ],
    // "The stockyard holds twice as much."
    power: { stockyard: 2 },
  },
  {
    // The spec's starting numbers, for the lab (#675). The slice ends at
    // its roof, and nothing opens with it (the winding engine is out of the
    // game, Flemming, 16 Nov 2026).
    id: "foundry",
    name: "The Foundry",
    part: 3,
    steps: [
      [
        { good: "brick", amount: 15_000_000 },
        { good: "cutStone", amount: 4_000_000 },
      ],
      [
        { good: "brick", amount: 20_000_000 },
        { good: "cutStone", amount: 15_000_000 },
      ],
      [
        { good: "brick", amount: 30_000_000 },
        { good: "cutStone", amount: 40_000_000 },
      ],
    ],
    power: {},
  },
  {
    // Slice 2 Part 2 (#771, #772; spec rule 4.1): lab-tuned so Parts is the
    // centerpiece and Crystal Caves + Glassworks + Precision Assembly pay back
    // over Parts Press alone while every player type finishes cleanly.
    id: "researchLab",
    name: "The Research Lab",
    part: 4,
    steps: [
      [
        { good: "brick", amount: 5_000_000 },
        { good: "cutStone", amount: 3_000_000 },
        { good: "parts", amount: 1_000_000 },
      ],
      [
        { good: "brick", amount: 8_000_000 },
        { good: "cutStone", amount: 5_000_000 },
        { good: "parts", amount: 3_000_000 },
      ],
      [
        { good: "brick", amount: 12_000_000 },
        { good: "cutStone", amount: 8_000_000 },
        { good: "parts", amount: 7_000_000 },
      ],
    ],
    power: {},
  },
  {
    // Slice 2 Part 3 (#781; spec rule 4.1): starting numbers for the Part 3
    // lab (#782). Opens Trains (`fleet.train`) and triggers Slice 2's end card.
    id: "railDepot",
    name: "The Rail Depot",
    part: 5,
    steps: [
      [
        { good: "cutStone", amount: 10_000_000 },
        { good: "glass", amount: 4_000_000 },
        { good: "parts", amount: 8_000_000 },
      ],
      [
        { good: "cutStone", amount: 18_000_000 },
        { good: "glass", amount: 8_000_000 },
        { good: "parts", amount: 16_000_000 },
      ],
      [
        { good: "cutStone", amount: 30_000_000 },
        { good: "glass", amount: 14_000_000 },
        { good: "parts", amount: 28_000_000 },
      ],
    ],
    power: {},
  },
] as const satisfies readonly BuildingRow[];

export type BuildingId = (typeof BUILDING_ROWS)[number]["id"];

export type Building = Omit<BuildingRow, "id"> & { readonly id: BuildingId };

export const BUILDINGS: readonly Building[] = BUILDING_ROWS;

export const BUILDING_IDS: readonly BuildingId[] = BUILDINGS.map(
  (building) => building.id,
);

const BUILDING_BY_ID = Object.fromEntries(
  BUILDINGS.map((building) => [building.id, building]),
) as Record<BuildingId, Building>;

export function buildingById(id: BuildingId): Building {
  return BUILDING_BY_ID[id];
}

/**
 * The building in hand: its step, what has arrived of each good for that
 * step, and what of it is on the building site, not yet built in (#690).
 * What is built in is the rest: `arrived` less `onSite`.
 */
export type Site = {
  readonly building: BuildingId;
  readonly step: StepIndex;
  readonly arrived: Stock;
  readonly onSite: Stock;
};

/** The first step of a building, with nothing arrived. */
function freshSite(building: BuildingId, step: StepIndex): Site {
  return { building, step, arrived: EMPTY_STOCK, onSite: EMPTY_STOCK };
}

/**
 * The city's project. Nothing starts without his order, and the next
 * building is the first one that is not operational.
 */
export type Project =
  | { readonly kind: "unordered" }
  | { readonly kind: "delivering"; readonly site: Site }
  | { readonly kind: "onHold"; readonly site: Site };

export const NO_PROJECT: Project = { kind: "unordered" };

/** Whether a building is in play: parts 1–3 on Slice 1 switches, 4–5 on Slice 2 Parts 2–3 (#666, #675, #771, #781). */
function buildingInPlay(building: Pick<Building, "part">): boolean {
  switch (building.part) {
    case 1:
      return true;
    case 2:
      return partTwoOn();
    case 3:
      return partThreeOn();
    case 4:
      return slice2Part2On();
    case 5:
      return slice2Part3On();
  }
}

/** The buildings in play, in the order he builds them (the pacing ledger's columns, #737). */
export function buildingsInPlay(): readonly Building[] {
  return BUILDINGS.filter(buildingInPlay);
}

/**
 * The next building to order, or none when every one in play is
 * operational (the end of the part, until the next part is switched on).
 */
export function nextBuilding(
  mountain: Pick<Mountain, "operational">,
): Building | undefined {
  return BUILDINGS.find(
    (building) =>
      buildingInPlay(building) && !mountain.operational.includes(building.id),
  );
}

/** He orders the next building: transport starts on its foundation. */
export function placeOrder(mountain: Mountain): Mountain {
  const next = nextBuilding(mountain);
  if (mountain.project.kind !== "unordered" || next === undefined) {
    return mountain;
  }
  return {
    ...mountain,
    project: { kind: "delivering", site: freshSite(next.id, 0) },
  };
}

/**
 * On hold: nothing leaves the pocket for it, and the builders still build
 * in what is on the site. Free and instant (rule 7.10).
 */
export function holdOrder(mountain: Mountain): Mountain {
  return mountain.project.kind === "delivering"
    ? { ...mountain, project: { kind: "onHold", site: mountain.project.site } }
    : mountain;
}

/** Deliveries start again where they stopped. Free and instant. */
export function resumeOrder(mountain: Mountain): Mountain {
  return mountain.project.kind === "onHold"
    ? {
        ...mountain,
        project: { kind: "delivering", site: mountain.project.site },
      }
    : mountain;
}

/** What the site's step requires in all. */
export function stepRequires(site: Site): Price {
  return buildingById(site.building).steps[site.step];
}

/** What the step in hand still requires transport to bring, good by good. */
export function stillRequired(site: Site): Stock {
  const requires = stepRequires(site);
  const left: Record<keyof Stock, number> = { ...EMPTY_STOCK };
  for (const good of GOOD_IDS) {
    left[good] = Math.max(0, priceAmount(requires, good) - site.arrived[good]);
  }
  return left;
}

/** The next step's empty site, or none after the roof. */
export function siteAfter(site: Site): Site | undefined {
  return site.step < ROOF
    ? freshSite(site.building, (site.step + 1) as StepIndex)
    : undefined;
}

/** What the step in hand still requires the builders to build in, good by good. */
export function stillToBuild(site: Site): Stock {
  const requires = stepRequires(site);
  const left: Record<keyof Stock, number> = { ...EMPTY_STOCK };
  for (const good of GOOD_IDS) {
    const built = site.arrived[good] - site.onSite[good];
    left[good] = Math.max(0, priceAmount(requires, good) - built);
  }
  return left;
}

/** A step is done when what it requires is built in (rule 7.8). */
export function stepDone(site: Site): boolean {
  const left = stillToBuild(site);
  return GOOD_IDS.every((good) => left[good] === 0);
}

const CITY_RUN_PREFIX = "stockToCity:";

/** Clears closed `stockToCity:*` dedicated vehicle slots when a good, step, or building completes (spec rule 2.5). */
function pruneCityAssignedRuns(
  assignedRuns: Mountain["assignedRuns"],
  keepGood: (good: GoodId) => boolean,
): Mountain["assignedRuns"] {
  let drop = false;
  for (const [key, count] of Object.entries(assignedRuns)) {
    if (
      key.startsWith(CITY_RUN_PREFIX) &&
      count > 0 &&
      !keepGood(key.slice(CITY_RUN_PREFIX.length) as GoodId)
    ) {
      drop = true;
      break;
    }
  }
  if (!drop) {
    return assignedRuns;
  }
  const next: Record<string, number> = {};
  for (const [key, count] of Object.entries(assignedRuns)) {
    if (count <= 0) {
      continue;
    }
    if (
      key.startsWith(CITY_RUN_PREFIX) &&
      !keepGood(key.slice(CITY_RUN_PREFIX.length) as GoodId)
    ) {
      continue;
    }
    next[key] = count;
  }
  return next;
}

/**
 * Goods that transport brought to the site in hand (rule 7.8: they stay).
 * They wait on the building site until the builders build them in.
 */
export function receive(mountain: Mountain, goods: Partial<Stock>): Mountain {
  const project = mountain.project;
  if (project.kind !== "delivering") {
    return mountain;
  }
  const site = {
    ...project.site,
    arrived: addedStock(project.site.arrived, goods),
    onSite: addedStock(project.site.onSite, goods),
  };
  const need = stillRequired(site);
  const assignedRuns = pruneCityAssignedRuns(
    mountain.assignedRuns,
    (good) => need[good] > 0,
  );
  return {
    ...mountain,
    project: { kind: "delivering", site },
    assignedRuns,
  };
}

/**
 * Goods the builders built in from the site, delivering or on hold (#690).
 * A step whose goods are all built in gives way to the next one at once, in
 * the same state; the roof's makes the building operational, and the project
 * waits for his next order.
 */
export function buildIn(mountain: Mountain, goods: Partial<Stock>): Mountain {
  const project = mountain.project;
  if (project.kind === "unordered") {
    return mountain;
  }
  const taken: Partial<Record<keyof Stock, number>> = {};
  for (const good of GOOD_IDS) {
    taken[good] = -Math.min(goods[good] ?? 0, project.site.onSite[good]);
  }
  const site = {
    ...project.site,
    onSite: addedStock(project.site.onSite, taken),
  };
  if (!stepDone(site)) {
    return { ...mountain, project: { kind: project.kind, site } };
  }
  const next = siteAfter(site);
  if (next !== undefined) {
    const nextNeed = stillRequired(next);
    return {
      ...mountain,
      project: { kind: project.kind, site: next },
      assignedRuns: pruneCityAssignedRuns(
        mountain.assignedRuns,
        (good) => nextNeed[good] > 0,
      ),
    };
  }
  return {
    ...mountain,
    project: NO_PROJECT,
    operational: [...mountain.operational, site.building],
    assignedRuns: pruneCityAssignedRuns(mountain.assignedRuns, () => false),
  };
}

/**
 * The night shift output the operational buildings light the night to (the
 * highest), or undefined when none has that power.
 */
export function nightShiftShare(
  mountain: Pick<Mountain, "operational">,
): number | undefined {
  let share: number | undefined;
  for (const id of mountain.operational) {
    const lit = buildingById(id).power.nightShift;
    if (lit !== undefined) {
      share = share === undefined ? lit : Math.max(share, lit);
    }
  }
  return share;
}

/** What the operational buildings multiply every stockpile's room by: 1 with none. */
export function stockyardTimes(
  mountain: Pick<Mountain, "operational">,
): number {
  let times = 1;
  for (const id of mountain.operational) {
    times *= buildingById(id).power.stockyard ?? 1;
  }
  return times;
}
