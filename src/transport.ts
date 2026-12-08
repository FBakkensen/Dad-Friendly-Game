import {
  SITE_HOLDS,
  buildRate,
  buildSeconds,
  goodsTotal,
  onSiteTotal,
  shareOutKeys,
  shareProportional,
  siteGoodRoom,
  stepWork,
} from "./building-site";
import {
  buildIn,
  receive,
  siteAfter,
  stillRequired,
  stillToBuild,
  type Site,
} from "./city";
import { factor } from "./economy/factors";
import {
  FACTORY_MAKER_IDS,
  distributeFactoryInput,
  factoryInputOpen,
  factoryInputRoomTotal,
  hasOwnedFactoryLine,
  type FactoryInputGood,
  type FactoryMakerId,
} from "./factory";
import { makerBuffer, makerInputRoom, makerOpen } from "./makers";
import {
  crystalOpen,
  graniteOpen,
  openLevels,
  type MineLevelId,
} from "./mine-levels";
import type { Mountain } from "./mountain";
import {
  partThreeOn,
  slice2Part1On,
  slice2Part2On,
  slice2Part3On,
} from "./part-switch";
import { evenShares } from "./piles";
import {
  receiveResearch,
  researchStillRequired,
  transportResearchMultiplier,
} from "./research";
import {
  GOOD_IDS,
  addedStock,
  pay,
  type GoodId,
  type Price,
  type Stock,
} from "./stock";
import { stockpileRoom } from "./stockyard";
import {
  quotePriceRun,
  quoteRun,
  type BuyAmount,
  type MultiGoodCurve,
  type PriceQuote,
  type TierQuote,
} from "./tiers";

/**
 * Transport (slice 1, rule 7, #654): one fleet with one number. It carries
 * what he ordered from the pocket to the site, at goods a second, and only
 * what the step in hand still requires. A vehicle is bought like a machine.
 * It takes no workers, and there are no routes and nothing to dispatch.
 *
 * Slice 2 (#766, #771, #781, rule 2): every inter-site movement runs on a typed
 * single-good run in deterministic `RUN_ORDER` with even-share water-filling
 * and `shareProportional` source contention; `assignedRuns` activates in Part 3.
 */

/** Goods that City and Research projects deliver from the stockyard, in `GOOD_IDS` order. */
export const CITY_RUN_GOODS = [
  "stones",
  "brick",
  "cutStone",
  "glass",
  "parts",
] as const satisfies readonly GoodId[];

export type CityRunGood = (typeof CITY_RUN_GOODS)[number];

export type StockToCityRunId = `stockToCity:${CityRunGood}`;
export type StockToResearchRunId = `stockToResearch:${CityRunGood}`;

/** Every single-good transport run in deterministic allocation order (spec rule 2.2). */
export const RUN_ORDER = [
  "pitToStockyardStones",
  "pitTopsoilToKilns",
  "pitGraniteToSaws",
  "pitCrystalToGlassworks",
  "stockToGlassworksStones",
  "stockToFactoryBrick",
  "stockToFactoryCutStone",
  "stockToFactoryGlass",
  "factoryToStockyardParts",
  "stockToCity:stones",
  "stockToCity:brick",
  "stockToCity:cutStone",
  "stockToCity:glass",
  "stockToCity:parts",
  "stockToResearch:stones",
  "stockToResearch:brick",
  "stockToResearch:cutStone",
  "stockToResearch:glass",
  "stockToResearch:parts",
] as const;

export type RunId = (typeof RUN_ORDER)[number];

/** Dedicated vehicle counts per run (reserved in v11 save, active in Part 3). */
export type AssignedRuns = Readonly<Partial<Record<RunId, number>>>;

export const NO_ASSIGNED_RUNS: AssignedRuns = {};

type VehicleRow = {
  readonly id: string;
  readonly name: string;
  /** The primary good its price is in. */
  readonly good: GoodId;
  /** What the first one bought costs in its primary good. */
  readonly firstCost: number;
  /** Full 1- or 2-good price curve (spec rule 3.2, #781). */
  readonly price: MultiGoodCurve;
  readonly growth: number;
  /** Goods a second one carries. */
  readonly carries: number;
  /** How many a fresh mine is given. They are not on the price curve. */
  readonly given: number;
};

/**
 * In the order they open. Part 1 has horse wagons; trucks cost brick and
 * come with parts 2 and 3; trains cost cut stone + glass and come with Slice 2
 * Part 3 once The Rail Depot's foundation is built (#782).
 */
const VEHICLE_ROWS = [
  {
    id: "horseWagon",
    name: "Horse wagon",
    good: "stones",
    firstCost: 500,
    price: [{ good: "stones", firstCost: 500 }],
    growth: 1.219,
    // Set by the lab (#655): under half of what a fresh mine's line moves at
    // the start (18), so an order placed in the first minute leaves him
    // stones to buy with (risk 4).
    carries: 9,
    given: 1,
  },
  {
    id: "truck",
    name: "Truck",
    good: "brick",
    firstCost: 150_000,
    price: [{ good: "brick", firstCost: 150_000 }],
    growth: 1.219,
    carries: 400,
    given: 0,
  },
  {
    id: "train",
    name: "Train",
    good: "cutStone",
    firstCost: 2_000_000,
    price: [
      { good: "cutStone", firstCost: 2_000_000 },
      { good: "glass", firstCost: 500_000 },
    ],
    growth: 1.18,
    carries: 800,
    given: 0,
  },
] as const satisfies readonly VehicleRow[];

export type VehicleId = (typeof VEHICLE_ROWS)[number]["id"];

export type Vehicle = Omit<VehicleRow, "id"> & { readonly id: VehicleId };

export const VEHICLES: readonly Vehicle[] = VEHICLE_ROWS;

export const VEHICLE_IDS: readonly VehicleId[] = VEHICLES.map(
  (vehicle) => vehicle.id,
);

/** A complete record over the vehicle ids, every entry `value`. */
export function vehicleRecord<T>(value: T): Record<VehicleId, T> {
  return Object.fromEntries(VEHICLE_IDS.map((id) => [id, value])) as Record<
    VehicleId,
    T
  >;
}

/** The fleet a fresh mine starts with: each vehicle's given count. */
export function givenFleet(): Record<VehicleId, number> {
  return Object.fromEntries(
    VEHICLES.map((vehicle) => [vehicle.id, vehicle.given]),
  ) as Record<VehicleId, number>;
}

const VEHICLE_BY_ID = Object.fromEntries(
  VEHICLES.map((vehicle) => [vehicle.id, vehicle]),
) as Record<VehicleId, Vehicle>;

function vehicleById(id: VehicleId): Vehicle {
  return VEHICLE_BY_ID[id];
}

/**
 * The best carriers first: drivers take Trains, then Trucks, then Wagons (rule 2.5 / 2.7).
 * The order `drivenFleet` and `transportRunBudgets` hand drivers out in, which the city's road
 * draws in too (#754).
 */
export const BY_LOAD: readonly Vehicle[] = [...VEHICLES].sort(
  (a, b) => b.carries - a.carries,
);

/**
 * The vehicles that run: each with one driver (slice 1, rule 2.7, #689),
 * the best carriers first. One with nobody on it is idle, not lost.
 */
export function drivenFleet(
  mountain: Pick<Mountain, "fleet" | "jobs">,
): Record<VehicleId, number> {
  const driven = vehicleRecord(0);
  let drivers = mountain.jobs.driving;
  for (const vehicle of BY_LOAD) {
    driven[vehicle.id] = Math.min(mountain.fleet[vehicle.id], drivers);
    drivers -= driven[vehicle.id];
  }
  return driven;
}

/** Vehicles he owns, of every kind. */
export function fleetSize(mountain: Pick<Mountain, "fleet">): number {
  return VEHICLE_IDS.reduce((total, id) => total + mountain.fleet[id], 0);
}

/**
 * Slice 2 vehicle tuning (#767 / #757 / #818 / #781 / #821): horse wagons carry
 * pithead rock and City orders until The Light Tower opens brick-priced trucks;
 * steeper wagon (×1.4) and truck (×1.65 at 100K brick) growth caps the early
 * wagon/truck spree so Part 3 trains (`800/s`, `400K cutStone + 100K glass` at
 * ×1.18) win once The Rail Depot's foundation opens.
 */
const SLICE_2_VEHICLES: Readonly<
  Record<
    VehicleId,
    {
      readonly price: MultiGoodCurve;
      readonly growth: number;
      readonly carries: number;
    }
  >
> = {
  horseWagon: {
    price: [{ good: "stones", firstCost: 500 }],
    growth: 1.4,
    carries: 18,
  },
  truck: {
    price: [{ good: "brick", firstCost: 100_000 }],
    growth: 1.65,
    carries: 200,
  },
  train: {
    price: [
      { good: "cutStone", firstCost: 400_000 },
      { good: "glass", firstCost: 100_000 },
    ],
    growth: 1.18,
    carries: 800,
  },
};

/** Goods a second one vehicle carries under the active factors, part switch, and optional research multiplier. */
export function vehicleCarries(vehicle: Vehicle, multiplier = 1): number {
  const base = slice2Part1On()
    ? SLICE_2_VEHICLES[vehicle.id].carries *
      factor(`vehicle.${vehicle.id}.carries`)
    : vehicle.carries;
  return base * multiplier;
}

/** Goods a second the vehicles with a driver carry, including Heavy Couplings research (+40%). */
export function fleetRate(
  mountain: Pick<Mountain, "fleet" | "jobs"> &
    Partial<Pick<Mountain, "research" | "upgrades">>,
): number {
  const driven = drivenFleet(mountain);
  let rate = 0;
  for (const vehicle of VEHICLES) {
    rate += driven[vehicle.id] * vehicleCarries(vehicle);
  }
  return rate * transportResearchMultiplier(mountain);
}

/** What the vehicle after `fleet` of them costs, across every good in its price curve. */
function vehiclePriceAt(vehicle: Vehicle, fleet: number): Price {
  const bought = Math.max(0, fleet - vehicle.given);
  const s2 = slice2Part1On();
  const curve = s2 ? SLICE_2_VEHICLES[vehicle.id].price : vehicle.price;
  const priceScale = s2 ? factor(`price.${vehicle.id}`) : 1;
  const growth = s2
    ? SLICE_2_VEHICLES[vehicle.id].growth *
      factor(`vehicle.${vehicle.id}.growth`)
    : vehicle.growth;
  const scale = priceScale * growth ** bought;
  return curve.map((line) => ({
    good: line.good,
    amount: Math.ceil(Number((line.firstCost * scale).toPrecision(12))),
  }));
}

/** Primary-good cost for single-good quote callers (`vehicleQuote`). */
function vehicleCost(vehicle: Vehicle, fleet: number): number {
  return vehiclePriceAt(vehicle, fleet)[0]?.amount ?? 0;
}

/** The next one's price. */
export function vehiclePrice(mountain: Mountain, id: VehicleId): Price {
  const vehicle = vehicleById(id);
  return vehiclePriceAt(vehicle, mountain.fleet[id]);
}

/**
 * What `amount` of a vehicle costs now (#715): the amount key's rule
 * (`quoteRun`, as a machine's key), each one at its price in turn.
 */
export function vehicleQuote(
  mountain: Mountain,
  id: VehicleId,
  amount: BuyAmount,
): TierQuote {
  const vehicle = vehicleById(id);
  const fleet = mountain.fleet[id];
  return quoteRun(
    (nth) => vehicleCost(vehicle, fleet + nth),
    amount,
    mountain.stock[vehicle.good],
  );
}

/** Multi-good amount-key quote (`×1` / `×10` / `Max`) for vehicles (spec rule 3.2). */
export function vehiclePriceQuote(
  mountain: Mountain,
  id: VehicleId,
  amount: BuyAmount,
): PriceQuote {
  const vehicle = vehicleById(id);
  const fleet = mountain.fleet[id];
  return quotePriceRun(
    (nth) => vehiclePriceAt(vehicle, fleet + nth),
    amount,
    mountain.stock,
  );
}

/**
 * Whether the vehicle is for sale: horse wagons always, trucks while part 3
 * plays and The Light Tower is operational (#673, #818), trains while Slice 2
 * Part 3 plays and The Rail Depot's foundation is built (#782; Flemming,
 * 4 Dec 2026) or the depot is operational (#781).
 */
export function vehicleOpen(
  mountain: Pick<Mountain, "operational" | "project">,
  id: VehicleId,
): boolean {
  if (id === "horseWagon") {
    return true;
  }
  if (id === "truck") {
    return partThreeOn() && mountain.operational.includes("lightTower");
  }
  const project = mountain.project;
  const foundation =
    project.kind !== "unordered" &&
    project.site.building === "railDepot" &&
    project.site.step >= 1;
  return (
    slice2Part3On() &&
    (mountain.operational.includes("railDepot") || foundation)
  );
}

/** Buys one more, at once (rule 7.13); a pocket that does not cover it buys none. */
export function buyVehicle(mountain: Mountain, id: VehicleId): Mountain {
  if (!vehicleOpen(mountain, id)) {
    return mountain;
  }
  const paid = pay(mountain, vehiclePrice(mountain, id));
  return paid === mountain
    ? mountain
    : { ...paid, fleet: { ...paid.fleet, [id]: paid.fleet[id] + 1 } };
}

/** What the goods cost the pocket, as a price. */
export function priceOf(goods: Partial<Stock>): Price {
  return GOOD_IDS.flatMap((good) =>
    (goods[good] ?? 0) > 0 ? [{ good, amount: goods[good] ?? 0 }] : [],
  );
}

/**
 * Transport's and the builders' work over `seconds` at `share` of their
 * rates (1 live, the night shift output unattended, rule 7.12). Transport
 * carries what the pocket holds to the site of the step in hand, and the
 * builders build it in (#690); a step built in gives way to the next, with
 * the time left. It stops when the building is operational, or when neither
 * can do more. On hold, transport carries nothing and the builders still
 * build in what is on the site.
 */
export function deliver(
  mountain: Mountain,
  seconds: number,
  share: number,
): Mountain {
  const cityCarry = fleetRate(mountain) * share;
  let state = mountain;
  let left = seconds;
  for (;;) {
    const project = state.project;
    if (project.kind === "unordered") {
      return state;
    }
    const carry = project.kind === "delivering" ? cityCarry : 0;
    const work = stepWork(
      project.site,
      state.stock,
      carry,
      buildRate(state) * share,
      left,
    );
    if (
      !work.done &&
      goodsTotal(work.delivered) + goodsTotal(work.built) === 0
    ) {
      return state;
    }
    const arrived = receive(
      pay(state, priceOf(work.delivered)),
      work.delivered,
    );
    state = buildIn(arrived, work.built);
    if (!work.done) {
      return state;
    }
    left -= work.seconds;
  }
}

/**
 * What transport takes from each stockpile a second now, at `share` of its
 * rate (#666): split evenly between the goods the step still requires that
 * the stockyard holds or the mine brings in, and no more than the builders
 * build in once the site is full. A dry stockpile gives no more than `income`
 * brings it a second, and what it cannot give goes to the others, as `deliver`
 * shares out what transport carries. The mine's chain drains the stockpiles at
 * it, so a full stockpile fills again as fast as transport empties it.
 * `deliver` is still what takes.
 */
export function stockDraw(
  mountain: Mountain,
  share: number,
  income: Partial<Stock> = {},
): Partial<Stock> {
  return cityDraw(mountain, fleetRate(mountain) * share, share, income);
}

/** The city's take a second, good by good, at `carry` goods a second (`stockDraw`). */
function cityDraw(
  mountain: Mountain,
  carry: number,
  share: number,
  income: Partial<Stock>,
): Partial<Stock> {
  const project = mountain.project;
  if (project.kind !== "delivering") {
    return {};
  }
  const rate =
    onSiteTotal(project.site) >= SITE_HOLDS
      ? Math.min(carry, buildRate(mountain) * share)
      : carry;
  const need = stillRequired(project.site);
  const gives = (good: GoodId): number =>
    mountain.stock[good] > 0 ? Infinity : (income[good] ?? 0);
  const goods = GOOD_IDS.filter((good) => need[good] > 0 && gives(good) > 0);
  const shares = evenShares(rate, goods.map(gives));
  const draw: Partial<Record<GoodId, number>> = {};
  for (const [index, good] of goods.entries()) {
    draw[good] = shares[index] ?? 0;
  }
  return draw;
}

/**
 * Seconds until what transport takes from the stockpiles changes, at `share`
 * of its rate (#666). The take is `stockDraw` from `take`, as the mine's
 * chain works it out, and `income` is what really comes in a second of each
 * good: a good's need is met, its stockpile runs dry, a dry stockpile starts
 * to fill, or the site fills. Infinity when nothing changes. The mine's
 * stretches split here, so the take holds for the whole of each.
 */
export function drawChange(
  mountain: Mountain,
  share: number,
  {
    take,
    income,
  }: { readonly take: Partial<Stock>; readonly income: Partial<Stock> },
): number {
  const project = mountain.project;
  if (project.kind !== "delivering") {
    return Infinity;
  }
  const carry = fleetRate(mountain) * share;
  return cityChange(mountain, {
    share,
    carry,
    draw: cityDraw(mountain, carry, share, take),
    income,
  });
}

/**
 * When the city's take changes (`drawChange`), at `carry` goods a second,
 * with `draw` its take and `income` what comes in.
 */
function cityChange(
  mountain: Mountain,
  {
    share,
    carry,
    draw,
    income,
  }: {
    readonly share: number;
    readonly carry: number;
    readonly draw: Partial<Stock>;
    readonly income: Partial<Stock>;
  },
): number {
  const project = mountain.project;
  /* v8 ignore next 3 -- drawChange asks only while the project is delivering */
  if (project.kind !== "delivering") {
    return Infinity;
  }
  const need = stillRequired(project.site);
  let soonest = Infinity;
  for (const good of GOOD_IDS) {
    soonest = Math.min(
      soonest,
      goodChange(
        need[good],
        mountain.stock[good],
        draw[good] ?? 0,
        income[good] ?? 0,
      ),
    );
  }
  const build = buildRate(mountain) * share;
  const held = onSiteTotal(project.site);
  if (held < SITE_HOLDS && carry > build) {
    soonest = Math.min(soonest, (SITE_HOLDS - held) / (carry - build));
  }
  return soonest;
}

/**
 * When one good's draw changes: its need met, its stock run dry, or a dry
 * stockpile starting to fill, which may let it give more. A dry stockpile
 * taken at what comes in holds steady.
 */
function goodChange(
  need: number,
  stock: number,
  draw: number,
  income: number,
): number {
  if (need <= 0) {
    return Infinity;
  }
  const met = draw > 0 ? need / draw : Infinity;
  if (stock > 0) {
    return Math.min(met, draw > income ? stock / (draw - income) : Infinity);
  }
  return income > draw ? Math.min(met, 1) : met;
}

/** What holds an order back, for the lab (rule 7.11: the page names none). */
export type OrderLimit =
  | { readonly kind: "unordered" }
  | { readonly kind: "onHold" }
  | {
      readonly kind: "delivering";
      /** Goods a second arriving now. */
      readonly perSecond: number;
      /** Seconds the step in hand has left at these rates. */
      readonly secondsLeft: number;
      /** What holds it back: transport, a good the pocket runs out of, or the builders. */
      readonly limit: "transport" | "builders" | GoodId;
    };

type Leg = { readonly seconds: number; readonly byGood: boolean };

/**
 * Seconds to carry `need` at `carry` a second, from `pocket` and `income` a
 * second dug: the pocket covers it, or it runs dry and the dig limits it.
 */
function legTime(
  need: number,
  pocket: number,
  income: number,
  carry: number,
): Leg {
  if (need <= 0) {
    return { seconds: 0, byGood: false };
  }
  if (carry <= 0) {
    return { seconds: Infinity, byGood: false };
  }
  if (pocket >= need || income >= carry) {
    return { seconds: need / carry, byGood: false };
  }
  if (income <= 0) {
    return { seconds: Infinity, byGood: true };
  }
  const dry = pocket / (carry - income);
  return carry * dry >= need
    ? { seconds: need / carry, byGood: false }
    : { seconds: dry + (need - carry * dry) / income, byGood: true };
}

/** Each good's leg, with transport split evenly between the goods still needed. */
function legs(
  need: Stock,
  stock: Stock,
  income: Partial<Stock>,
  carry: number,
): readonly (Leg & { readonly good: GoodId })[] {
  const goods = GOOD_IDS.filter((good) => need[good] > 0);
  return goods.map((good) => ({
    good,
    ...legTime(
      need[good],
      stock[good],
      income[good] ?? 0,
      carry / goods.length,
    ),
  }));
}

/** Goods a second transport brings the step in hand now, from the pocket and the dig. */
function arriving(
  site: Site,
  stock: Stock,
  income: Partial<Stock>,
  carry: number,
): number {
  const each = legs(stillRequired(site), stock, income, carry);
  let perSecond = 0;
  for (const leg of each) {
    const share = carry / each.length;
    perSecond +=
      stock[leg.good] > 0 ? share : Math.min(share, income[leg.good] ?? 0);
  }
  return perSecond;
}

/** What the mine brings a second: stone alone, or each good's (part 2, #667). */
export type Dug = number | Partial<Stock>;

function incomeOf(dug: Dug): Partial<Stock> {
  return typeof dug === "number" ? { stones: dug } : dug;
}

/**
 * The order's limit, with the goods a second and the time the step in hand
 * has left, live. `dug` is what the crew digs: stone, or each good's.
 * When `cityCarry` is given (Slice 2 physical transport), it replaces the
 * Slice 1 full fleet rate.
 */
export function orderLimit(
  mountain: Mountain,
  dug: Dug,
  cityCarry?: number,
): OrderLimit {
  const project = mountain.project;
  if (project.kind !== "delivering") {
    return { kind: project.kind };
  }
  const income = incomeOf(dug);
  const carry = cityCarry ?? fleetRate(mountain);
  const need = stillRequired(project.site);
  let slowest: (Leg & { readonly good: GoodId }) | undefined;
  for (const leg of legs(need, mountain.stock, income, carry)) {
    if (slowest === undefined || leg.seconds > slowest.seconds) {
      slowest = leg;
    }
  }
  const brought = slowest?.seconds ?? 0;
  const built = buildSeconds(project.site, buildRate(mountain));
  return {
    kind: "delivering",
    perSecond: arriving(project.site, mountain.stock, income, carry),
    secondsLeft: Math.max(brought, built),
    limit:
      built > brought
        ? "builders"
        : slowest?.byGood === true
          ? slowest.good
          : "transport",
  };
}

/** An order's numbers, for the page (rule 7.11): no limit is named. */
export type OrderNumbers =
  | { readonly kind: "unordered" }
  | {
      readonly kind: "delivering" | "onHold";
      /** Goods a second transport brings to the site now. */
      readonly brings: number;
      /** Goods a second the builders build in now. */
      readonly builds: number;
      /** What is on the building site, of each good. */
      readonly onSite: Stock;
      /** What the step still requires built in, of each good. */
      readonly stillRequires: Stock;
    };

/**
 * What the order's page shows, live (#690). Transport brings no more than
 * the builders make room for once the site is full, and the builders build
 * no faster than what reaches them once it is empty.
 */
export function orderNumbers(
  mountain: Mountain,
  dug: Dug,
  cityCarry?: number,
): OrderNumbers {
  const project = mountain.project;
  if (project.kind === "unordered") {
    return project;
  }
  const site = project.site;
  const rate = buildRate(mountain);
  const income = incomeOf(dug);
  const carried =
    project.kind === "delivering"
      ? arriving(site, mountain.stock, income, cityCarry ?? fleetRate(mountain))
      : 0;
  const held = onSiteTotal(site);
  const brings = held >= SITE_HOLDS ? Math.min(carried, rate) : carried;
  return {
    kind: project.kind,
    brings,
    builds: held > 0 ? rate : Math.min(rate, brings),
    onSite: site.onSite,
    stillRequires: stillToBuild(site),
  };
}

/**
 * Seconds until the whole building is operational at `share` of transport's
 * and the builders' rates and `dug` (stone, or each good), or Infinity when it
 * cannot finish (nothing ordered, on hold with goods still to bring, nobody
 * building, or a good it needs that never comes). Each step takes what its
 * goods take to arrive or what the builders take to build them in, the
 * longer.
 */
export function secondsToFinish(
  mountain: Mountain,
  share: number,
  dug: Dug,
  cityCarry?: number,
): number {
  return walkSteps(mountain, share, dug, Infinity, cityCarry);
}

/**
 * Seconds until the step in hand is built in, on the same terms as
 * `secondsToFinish`, or Infinity when it cannot finish. Unattended time
 * splits the night here (#663), so each step's end has its exact second and
 * a roof's power begins at its own.
 */
export function secondsToStep(
  mountain: Mountain,
  share: number,
  income: number | Partial<Stock>,
): number {
  return walkSteps(mountain, share, income, 1);
}

/**
 * The one walk over the steps: the seconds the next `steps` of them take.
 * `dug` is the stone a second the mine brings up, or each good's (#666).
 */
function walkSteps(
  mountain: Mountain,
  share: number,
  dug: number | Partial<Stock>,
  steps: number,
  cityCarry?: number,
): number {
  const project = mountain.project;
  if (project.kind === "unordered") {
    return Infinity;
  }
  const income = incomeOf(dug);
  const carry =
    project.kind === "delivering"
      ? (cityCarry ?? fleetRate(mountain) * share)
      : 0;
  const build = buildRate(mountain) * share;
  let site: Site | undefined = project.site;
  let stock = mountain.stock;
  let seconds = 0;
  for (let walked = 0; site !== undefined && walked < steps; walked += 1) {
    const need = stillRequired(site);
    const each = legs(need, stock, income, carry);
    const step = Math.max(
      buildSeconds(site, build),
      ...each.map((leg) => leg.seconds),
    );
    if (!Number.isFinite(step)) {
      return Infinity;
    }
    seconds += step;
    stock = afterStep(stock, need, income, step);
    site = siteAfter(site);
  }
  return seconds;
}

/** The pocket after a step: what it required gone, and what was dug meanwhile added. */
function afterStep(
  stock: Stock,
  need: Stock,
  income: Partial<Stock>,
  seconds: number,
): Stock {
  const out: Record<GoodId, number> = { ...stock };
  for (const good of GOOD_IDS) {
    out[good] = Math.max(
      0,
      stock[good] - need[good] + (income[good] ?? 0) * seconds,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Slice 2: physical single-good transport runs (#766, #771)

export function cityRunId(good: CityRunGood): StockToCityRunId {
  return `stockToCity:${good}`;
}

export function researchRunId(good: CityRunGood): StockToResearchRunId {
  return `stockToResearch:${good}`;
}

export function factoryRunId(good: FactoryInputGood): RunId {
  if (good === "brick") {
    return "stockToFactoryBrick";
  }
  return good === "cutStone" ? "stockToFactoryCutStone" : "stockToFactoryGlass";
}

export function makerRunForLevel(level: MineLevelId): RunId {
  if (level === "topsoil") {
    return "pitTopsoilToKilns";
  }
  return level === "granite" ? "pitGraniteToSaws" : "pitCrystalToGlassworks";
}

/** Runs drawing from each stockyard good, for unified proportional source contention (spec rule 2.3). */
export const STOCK_RUNS_BY_GOOD: Readonly<Record<GoodId, readonly RunId[]>> = {
  stones: [
    "stockToGlassworksStones",
    "stockToCity:stones",
    "stockToResearch:stones",
  ],
  brick: ["stockToFactoryBrick", "stockToCity:brick", "stockToResearch:brick"],
  cutStone: [
    "stockToFactoryCutStone",
    "stockToCity:cutStone",
    "stockToResearch:cutStone",
  ],
  glass: ["stockToFactoryGlass", "stockToCity:glass", "stockToResearch:glass"],
  parts: ["stockToCity:parts", "stockToResearch:parts"],
};

/** The stockyard good a stock-sourced run draws from, and no entry for a pit or factory run. */
export const STOCK_RUN_SOURCE: Readonly<Partial<Record<RunId, GoodId>>> = {
  stockToGlassworksStones: "stones",
  stockToFactoryBrick: "brick",
  stockToFactoryCutStone: "cutStone",
  stockToFactoryGlass: "glass",
  "stockToCity:stones": "stones",
  "stockToCity:brick": "brick",
  "stockToCity:cutStone": "cutStone",
  "stockToCity:glass": "glass",
  "stockToCity:parts": "parts",
  "stockToResearch:stones": "stones",
  "stockToResearch:brick": "brick",
  "stockToResearch:cutStone": "cutStone",
  "stockToResearch:glass": "glass",
  "stockToResearch:parts": "parts",
};

export function runRecord<T>(value: T): Record<RunId, T> {
  return {
    pitToStockyardStones: value,
    pitTopsoilToKilns: value,
    pitGraniteToSaws: value,
    pitCrystalToGlassworks: value,
    stockToGlassworksStones: value,
    stockToFactoryBrick: value,
    stockToFactoryCutStone: value,
    stockToFactoryGlass: value,
    factoryToStockyardParts: value,
    "stockToCity:stones": value,
    "stockToCity:brick": value,
    "stockToCity:cutStone": value,
    "stockToCity:glass": value,
    "stockToCity:parts": value,
    "stockToResearch:stones": value,
    "stockToResearch:brick": value,
    "stockToResearch:cutStone": value,
    "stockToResearch:glass": value,
    "stockToResearch:parts": value,
  };
}

/** Snapshot of one single-good transport run at a moment in time. */
export type RunSnapshot = {
  readonly id: RunId;
  readonly open: boolean;
  readonly source: number;
  readonly destRoom: number;
  readonly active: boolean;
};

function snapshotOf(
  id: RunId,
  open: boolean,
  source: number,
  destRoom: number,
): RunSnapshot {
  return {
    id,
    open,
    source,
    destRoom,
    active: open && source > 0 && destRoom > 0,
  };
}

function makerBufRoom(
  mountain: Mountain,
  id: "kiln" | "saw" | "glassworks",
  input: "topsoilRock" | "graniteRock" | "crystalRock" | "stones",
): number {
  return Math.max(
    0,
    makerInputRoom(mountain, id, input) - makerBuffer(mountain, id, input),
  );
}

function factoryRunSnapshots(mountain: Mountain): readonly RunSnapshot[] {
  const part2 = slice2Part2On();
  const factoryPartsOpen = part2 && hasOwnedFactoryLine(mountain);
  const partsRoom = factoryPartsOpen
    ? Math.max(0, stockpileRoom(mountain, "parts") - mountain.stock.parts)
    : 0;
  const inputRun = (good: FactoryInputGood): RunSnapshot =>
    snapshotOf(
      factoryRunId(good),
      part2 && factoryInputOpen(mountain, good),
      mountain.stock[good],
      part2 ? factoryInputRoomTotal(mountain, good) : 0,
    );
  return [
    inputRun("brick"),
    inputRun("cutStone"),
    inputRun("glass"),
    snapshotOf(
      "factoryToStockyardParts",
      factoryPartsOpen,
      factoryPartsOpen ? mountain.factoryOutput.parts : 0,
      partsRoom,
    ),
  ];
}

function cityAndResearchSnapshots(mountain: Mountain): readonly RunSnapshot[] {
  const project = mountain.project;
  const cityNeed =
    project.kind === "unordered" ? undefined : stillRequired(project.site);
  const cityRuns = CITY_RUN_GOODS.map((good) =>
    snapshotOf(
      cityRunId(good),
      cityNeed !== undefined && cityNeed[good] > 0,
      mountain.stock[good],
      project.kind === "delivering" ? siteGoodRoom(project.site, good) : 0,
    ),
  );
  const resActive = slice2Part2On() ? mountain.research.active : undefined;
  const resNeed =
    resActive === undefined ? undefined : researchStillRequired(resActive);
  const researchRuns = CITY_RUN_GOODS.map((good) => {
    const need = resNeed?.[good] ?? 0;
    return snapshotOf(
      researchRunId(good),
      need > 0,
      mountain.stock[good],
      need,
    );
  });
  return [...cityRuns, ...researchRuns];
}

/** Open/source/room snapshot for every Slice 2 run in deterministic `RUN_ORDER`. */
export function runSnapshots(mountain: Mountain): readonly RunSnapshot[] {
  const levels = openLevels(mountain);
  const pitTotal = levels.reduce((sum, l) => sum + mountain.pithead[l], 0);
  const stoneRoom = Math.max(
    0,
    stockpileRoom(mountain, "stones") - mountain.stock.stones,
  );
  const gOpen = graniteOpen(mountain);
  const gwOpen =
    slice2Part2On() && crystalOpen(mountain) && mountain.makers.glassworks > 0;
  return [
    snapshotOf("pitToStockyardStones", true, pitTotal, stoneRoom),
    snapshotOf(
      "pitTopsoilToKilns",
      mountain.makers.kiln > 0,
      mountain.pithead.topsoil,
      makerBufRoom(mountain, "kiln", "topsoilRock"),
    ),
    snapshotOf(
      "pitGraniteToSaws",
      gOpen && mountain.makers.saw > 0,
      gOpen ? mountain.pithead.granite : 0,
      gOpen ? makerBufRoom(mountain, "saw", "graniteRock") : 0,
    ),
    snapshotOf(
      "pitCrystalToGlassworks",
      gwOpen,
      gwOpen ? mountain.pithead.crystal : 0,
      gwOpen ? makerBufRoom(mountain, "glassworks", "crystalRock") : 0,
    ),
    snapshotOf(
      "stockToGlassworksStones",
      gwOpen,
      mountain.stock.stones,
      gwOpen ? makerBufRoom(mountain, "glassworks", "stones") : 0,
    ),
    ...factoryRunSnapshots(mountain),
    ...cityAndResearchSnapshots(mountain),
  ];
}

/** Integer units transferred across runs in a step, with pithead breakdown for stones. */
export type RunTransfer = {
  readonly moved: Readonly<Record<RunId, number>>;
  readonly stoneFromPithead: Readonly<Record<MineLevelId, number>>;
};

type TransferState = {
  readonly open: Readonly<Record<RunId, boolean>>;
  readonly openLvls: readonly MineLevelId[];
  readonly pithead: Record<MineLevelId, number>;
  readonly stock: Record<GoodId, number>;
  factoryParts: number;
  readonly destRoom: Record<RunId, number>;
  readonly moved: Record<RunId, number>;
  readonly stoneFromPithead: Record<MineLevelId, number>;
};

function buildTransferState(
  mountain: Mountain,
  destOverride?: Readonly<Partial<Record<RunId, number>>>,
): TransferState {
  const snaps = runSnapshots(mountain);
  const open = runRecord(false);
  const destRoom = runRecord(0);
  for (const snap of snaps) {
    open[snap.id] = snap.open;
    const raw = destOverride?.[snap.id] ?? snap.destRoom;
    destRoom[snap.id] = Number.isFinite(raw)
      ? Math.max(0, Math.floor(raw))
      : Number.MAX_SAFE_INTEGER;
  }
  const openLvls = openLevels(mountain);
  return {
    open,
    openLvls,
    pithead: {
      topsoil: mountain.pithead.topsoil,
      granite: openLvls.includes("granite") ? mountain.pithead.granite : 0,
      crystal: openLvls.includes("crystal") ? mountain.pithead.crystal : 0,
    },
    stock: { ...mountain.stock },
    factoryParts: slice2Part2On() ? mountain.factoryOutput.parts : 0,
    destRoom,
    moved: runRecord(0),
    stoneFromPithead: { topsoil: 0, granite: 0, crystal: 0 },
  };
}

function runWant(state: TransferState, id: RunId): number {
  if (!state.open[id] || state.destRoom[id] <= 0) {
    return 0;
  }
  if (id === "pitToStockyardStones") {
    const src = state.openLvls.reduce((sum, l) => sum + state.pithead[l], 0);
    return Math.min(src, state.destRoom[id]);
  }
  if (id === "pitTopsoilToKilns") {
    return Math.min(state.pithead.topsoil, state.destRoom[id]);
  }
  if (id === "pitGraniteToSaws") {
    return Math.min(state.pithead.granite, state.destRoom[id]);
  }
  if (id === "pitCrystalToGlassworks") {
    return Math.min(state.pithead.crystal, state.destRoom[id]);
  }
  if (id === "factoryToStockyardParts") {
    return Math.min(state.factoryParts, state.destRoom[id]);
  }
  const good = STOCK_RUN_SOURCE[id];
  return good === undefined
    ? 0
    : Math.min(state.stock[good], state.destRoom[id]);
}

function takePitheadStone(
  state: TransferState,
  level: MineLevelId,
  amount: number,
): number {
  const take = Math.min(
    amount,
    state.pithead[level],
    state.destRoom.pitToStockyardStones,
  );
  if (take <= 0) {
    return 0;
  }
  state.pithead[level] -= take;
  state.stoneFromPithead[level] += take;
  state.moved.pitToStockyardStones += take;
  state.destRoom.pitToStockyardStones -= take;
  return take;
}

function takePitheadMaker(
  state: TransferState,
  level: MineLevelId,
  amount: number,
): number {
  const makerRun = makerRunForLevel(level);
  const take = Math.min(amount, state.pithead[level], state.destRoom[makerRun]);
  if (take <= 0) {
    return 0;
  }
  state.pithead[level] -= take;
  state.moved[makerRun] += take;
  state.destRoom[makerRun] -= take;
  return take;
}

/**
 * Resolves pithead rock draws in Option A priority (#821):
 * 1) explicitly dedicated Stone vs dedicated Refinery runs split proportionally;
 * 2) remaining Refinery runs (`Kilns`, `Saws`, `Glassworks`) draw before
 * 3) unassigned / overflow `pitToStockyardStones`.
 */
function resolvePitheadPass(
  state: TransferState,
  proposed: Readonly<Partial<Record<RunId, number>>>,
  tieOffset: number,
  dedProp?: Readonly<Partial<Record<RunId, number>>>,
): number {
  const stoneProp = proposed.pitToStockyardStones ?? 0;
  const sDedProp = Math.min(stoneProp, dedProp?.pitToStockyardStones ?? 0);
  const remMaker: Record<MineLevelId, number> = {
    topsoil: proposed.pitTopsoilToKilns ?? 0,
    granite: proposed.pitGraniteToSaws ?? 0,
    crystal: proposed.pitCrystalToGlassworks ?? 0,
  };
  let total = 0;
  if (sDedProp > 0) {
    const sDedSplit = shareProportional(
      sDedProp,
      state.openLvls,
      state.pithead,
      tieOffset,
    );
    for (const level of state.openLvls) {
      const sWant = sDedSplit[level] ?? 0;
      const mDed = Math.min(
        remMaker[level],
        dedProp?.[makerRunForLevel(level)] ?? 0,
      );
      if (sWant > 0 && mDed > 0) {
        const split = shareProportional(
          state.pithead[level],
          ["stone", "maker"],
          { stone: sWant, maker: mDed },
          tieOffset,
        );
        total += takePitheadStone(state, level, split.stone ?? 0);
        const mTake = takePitheadMaker(state, level, split.maker ?? 0);
        remMaker[level] -= mTake;
        total += mTake;
      } else if (sWant > 0) {
        total += takePitheadStone(state, level, sWant);
      }
    }
  }
  for (const level of state.openLvls) {
    total += takePitheadMaker(state, level, remMaker[level]);
  }
  const sShared = Math.min(
    Math.max(0, stoneProp - sDedProp),
    state.destRoom.pitToStockyardStones,
  );
  if (sShared > 0) {
    const split = shareProportional(
      sShared,
      state.openLvls,
      state.pithead,
      tieOffset,
    );
    for (const level of state.openLvls) {
      total += takePitheadStone(state, level, split[level] ?? 0);
    }
  }
  return total;
}

function resolveFactoryOutPass(
  state: TransferState,
  proposed: Readonly<Partial<Record<RunId, number>>>,
): number {
  const take = Math.min(
    proposed.factoryToStockyardParts ?? 0,
    state.factoryParts,
    state.destRoom.factoryToStockyardParts,
  );
  if (take <= 0) {
    return 0;
  }
  state.factoryParts -= take;
  state.moved.factoryToStockyardParts += take;
  state.destRoom.factoryToStockyardParts -= take;
  return take;
}

function resolveStockPass(
  state: TransferState,
  proposed: Readonly<Partial<Record<RunId, number>>>,
  tieOffset: number,
): number {
  let total = 0;
  for (const good of GOOD_IDS) {
    const runs = STOCK_RUNS_BY_GOOD[good];
    const wants: Partial<Record<RunId, number>> = {};
    let wantSum = 0;
    for (const id of runs) {
      const w = Math.min(proposed[id] ?? 0, state.destRoom[id]);
      if (w > 0) {
        wants[id] = w;
        wantSum += w;
      }
    }
    if (wantSum <= 0 || state.stock[good] <= 0) {
      continue;
    }
    const split = shareProportional(state.stock[good], runs, wants, tieOffset);
    for (const id of runs) {
      const take = split[id] ?? 0;
      if (take > 0) {
        state.stock[good] -= take;
        state.moved[id] += take;
        state.destRoom[id] -= take;
        total += take;
      }
    }
  }
  return total;
}

/** Discrete per-tick dedicated and shared transport budgets for `planTransportTransfer`. */
export type TransportTickBudgets = {
  readonly dedicatedCap: Readonly<Record<RunId, number>>;
  readonly sharedCap: number;
  readonly assigned: AssignedRuns;
};

function collectIntWants(state: TransferState): Partial<Record<RunId, number>> {
  const wants: Partial<Record<RunId, number>> = {};
  for (const id of RUN_ORDER) {
    const want = runWant(state, id);
    if (want > 0) {
      wants[id] = want;
    }
  }
  return wants;
}

function splitIntDedicatedAndUnassigned(
  wants: Readonly<Partial<Record<RunId, number>>>,
  remDed: Readonly<Record<RunId, number>>,
  assigned: AssignedRuns,
): {
  readonly dedProp: Partial<Record<RunId, number>>;
  readonly unassWants: Partial<Record<RunId, number>>;
} {
  const dedProp: Partial<Record<RunId, number>> = {};
  const unassWants: Partial<Record<RunId, number>> = {};
  for (const id of RUN_ORDER) {
    const want = wants[id] ?? 0;
    if (want <= 0) {
      continue;
    }
    if ((assigned[id] ?? 0) > 0) {
      const cap = Math.min(remDed[id], want);
      if (cap > 0) {
        dedProp[id] = cap;
      }
    } else {
      unassWants[id] = want;
    }
  }
  return { dedProp, unassWants };
}

function collectIntResidualWants(
  wants: Readonly<Partial<Record<RunId, number>>>,
  dedProp: Readonly<Partial<Record<RunId, number>>>,
  assigned: AssignedRuns,
): Partial<Record<RunId, number>> {
  const residWants: Partial<Record<RunId, number>> = {};
  for (const id of RUN_ORDER) {
    if ((assigned[id] ?? 0) <= 0) {
      continue;
    }
    const resid = Math.max(0, (wants[id] ?? 0) - (dedProp[id] ?? 0));
    if (resid > 0) {
      residWants[id] = resid;
    }
  }
  return residWants;
}

function proposeIntBudgetedPass(
  wants: Readonly<Partial<Record<RunId, number>>>,
  remDed: Readonly<Record<RunId, number>>,
  remShared: number,
  assigned: AssignedRuns,
  tieOffset: number,
): {
  readonly prop: Partial<Record<RunId, number>>;
  readonly dedProp: Partial<Record<RunId, number>>;
} {
  const { dedProp, unassWants } = splitIntDedicatedAndUnassigned(
    wants,
    remDed,
    assigned,
  );
  const sharedUnass =
    remShared > 0
      ? shareOutKeys(remShared, RUN_ORDER, unassWants, tieOffset)
      : {};
  let sharedLeft = remShared;
  for (const id of RUN_ORDER) {
    sharedLeft -= sharedUnass[id] ?? 0;
  }
  const sharedDed =
    sharedLeft > 0
      ? shareOutKeys(
          sharedLeft,
          RUN_ORDER,
          collectIntResidualWants(wants, dedProp, assigned),
          tieOffset,
        )
      : {};
  const prop: Partial<Record<RunId, number>> = {};
  for (const id of RUN_ORDER) {
    const total =
      (dedProp[id] ?? 0) + (sharedUnass[id] ?? 0) + (sharedDed[id] ?? 0);
    if (total > 0) {
      prop[id] = total;
    }
  }
  return { prop, dedProp };
}

function consumeIntPass(
  prevMoved: Readonly<Record<RunId, number>>,
  nextMoved: Readonly<Record<RunId, number>>,
  remDed: Record<RunId, number>,
  remShared: number,
): number {
  let shared = remShared;
  for (const id of RUN_ORDER) {
    const delta = nextMoved[id] - prevMoved[id];
    if (delta <= 0) {
      continue;
    }
    const dedUsed = Math.min(remDed[id], delta);
    remDed[id] -= dedUsed;
    shared = Math.max(0, shared - (delta - dedUsed));
  }
  return shared;
}

function runBudgetedIntPasses(
  state: TransferState,
  budgets: TransportTickBudgets,
  tieOffset: number,
): void {
  const remDed = runRecord(0);
  for (const id of RUN_ORDER) {
    remDed[id] = Math.max(0, Math.floor(budgets.dedicatedCap[id]));
  }
  let remShared = Math.max(0, Math.floor(budgets.sharedCap));
  for (let pass = 0; pass < RUN_ORDER.length; pass += 1) {
    const wants = collectIntWants(state);
    const { prop: proposed, dedProp } = proposeIntBudgetedPass(
      wants,
      remDed,
      remShared,
      budgets.assigned,
      tieOffset,
    );
    const prevMoved = { ...state.moved };
    const movedNow =
      resolvePitheadPass(state, proposed, tieOffset, dedProp) +
      resolveFactoryOutPass(state, proposed) +
      resolveStockPass(state, proposed, tieOffset);
    if (movedNow <= 0) {
      break;
    }
    remShared = consumeIntPass(prevMoved, state.moved, remDed, remShared);
  }
}

/**
 * Computes exact integer transfers across all Slice 2 runs for total `capacity`
 * goods (spec rules 2.3 & 2.4): iterative water-filling via `shareOutKeys`
 * with proportional shared-source contention via `shareProportional`. When
 * `budgets` is provided (Part 3), dedicated vehicles serve their assigned runs
 * first while shared capacity splits across unassigned runs then residual wants.
 */
export function planTransportTransfer(
  mountain: Mountain,
  capacity: number,
  destOverride?: Readonly<Partial<Record<RunId, number>>>,
  tieOffset = 0,
  budgets?: TransportTickBudgets,
): RunTransfer {
  const state = buildTransferState(mountain, destOverride);
  if (budgets !== undefined) {
    runBudgetedIntPasses(state, budgets, tieOffset);
    return { moved: state.moved, stoneFromPithead: state.stoneFromPithead };
  }
  let left = Math.max(0, Math.floor(capacity));
  for (let pass = 0; pass < RUN_ORDER.length && left > 0; pass += 1) {
    const wants = collectIntWants(state);
    const proposed = shareOutKeys(left, RUN_ORDER, wants, tieOffset);
    const movedNow =
      resolvePitheadPass(state, proposed, tieOffset) +
      resolveFactoryOutPass(state, proposed) +
      resolveStockPass(state, proposed, tieOffset);
    if (movedNow <= 0) {
      break;
    }
    left -= movedNow;
  }
  return { moved: state.moved, stoneFromPithead: state.stoneFromPithead };
}

function addMakerBuf(
  buf: Readonly<Partial<Record<string, number>>>,
  key: string,
  delta: number,
): Readonly<Partial<Record<string, number>>> {
  return delta > 0 ? { ...buf, [key]: (buf[key] ?? 0) + delta } : buf;
}

function applyFactoryInputTransfers(
  mountain: Mountain,
  moved: Readonly<Record<RunId, number>>,
  tieOffset: number,
): Record<FactoryMakerId, Mountain["makerBuffers"][FactoryMakerId]> {
  const buffers: Record<
    FactoryMakerId,
    Mountain["makerBuffers"][FactoryMakerId]
  > = {
    partsPress: mountain.makerBuffers.partsPress,
    precisionAssembly: mountain.makerBuffers.precisionAssembly,
  };
  const goods: readonly FactoryInputGood[] = ["brick", "cutStone", "glass"];
  for (const good of goods) {
    const amount = moved[factoryRunId(good)];
    if (amount <= 0) {
      continue;
    }
    const split = distributeFactoryInput(mountain, good, amount, tieOffset);
    for (const line of FACTORY_MAKER_IDS) {
      const add = split[line] ?? 0;
      if (add > 0) {
        buffers[line] = addMakerBuf(buffers[line], good, add);
      }
    }
  }
  return buffers;
}

/**
 * Applies a planned integer `RunTransfer` to `mountain` (exact conservation).
 * Returns the updated mountain, stone/parts gained into the stockyard, and
 * goods delivered to City and Research.
 */
export function applyTransportTransfer(
  mountain: Mountain,
  transfer: RunTransfer,
  tieOffset = 0,
): {
  readonly mountain: Mountain;
  readonly gainedStones: number;
  readonly gainedParts: number;
  readonly cityDelivered: Partial<Stock>;
  readonly researchDelivered: Partial<Stock>;
} {
  const { moved, stoneFromPithead } = transfer;
  const totalMoved = RUN_ORDER.reduce((sum, id) => sum + moved[id], 0);
  if (totalMoved <= 0) {
    return {
      mountain,
      gainedStones: 0,
      gainedParts: 0,
      cityDelivered: {},
      researchDelivered: {},
    };
  }
  const pithead = {
    topsoil:
      mountain.pithead.topsoil -
      stoneFromPithead.topsoil -
      moved.pitTopsoilToKilns,
    granite:
      mountain.pithead.granite -
      stoneFromPithead.granite -
      moved.pitGraniteToSaws,
    crystal:
      mountain.pithead.crystal -
      stoneFromPithead.crystal -
      moved.pitCrystalToGlassworks,
  };
  const factoryBufs = applyFactoryInputTransfers(mountain, moved, tieOffset);
  let gwBuf = addMakerBuf(
    mountain.makerBuffers.glassworks,
    "crystalRock",
    moved.pitCrystalToGlassworks,
  );
  gwBuf = addMakerBuf(gwBuf, "stones", moved.stockToGlassworksStones);
  const makerBuffers: Mountain["makerBuffers"] = {
    kiln: addMakerBuf(
      mountain.makerBuffers.kiln,
      "topsoilRock",
      moved.pitTopsoilToKilns,
    ),
    saw: addMakerBuf(
      mountain.makerBuffers.saw,
      "graniteRock",
      moved.pitGraniteToSaws,
    ),
    glassworks: gwBuf,
    partsPress: factoryBufs.partsPress,
    precisionAssembly: factoryBufs.precisionAssembly,
  };
  const cityDelivered: Partial<Record<GoodId, number>> = {};
  const researchDelivered: Partial<Record<GoodId, number>> = {};
  const stockDelta: Partial<Record<GoodId, number>> = {};
  if (moved.pitToStockyardStones > 0) {
    stockDelta.stones = moved.pitToStockyardStones;
  }
  if (moved.factoryToStockyardParts > 0) {
    stockDelta.parts = moved.factoryToStockyardParts;
  }
  for (const good of GOOD_IDS) {
    let out = 0;
    for (const id of STOCK_RUNS_BY_GOOD[good]) {
      out += moved[id];
    }
    if (out > 0) {
      stockDelta[good] = (stockDelta[good] ?? 0) - out;
    }
    const cityAmt = moved[cityRunId(good)];
    if (cityAmt > 0) {
      cityDelivered[good] = cityAmt;
    }
    const resAmt = moved[researchRunId(good)];
    if (resAmt > 0) {
      researchDelivered[good] = resAmt;
    }
  }
  const factoryOutput =
    moved.factoryToStockyardParts > 0
      ? {
          parts: mountain.factoryOutput.parts - moved.factoryToStockyardParts,
        }
      : mountain.factoryOutput;
  let next: Mountain = {
    ...mountain,
    pithead,
    makerBuffers,
    factoryOutput,
    stock: addedStock(mountain.stock, stockDelta),
  };
  if (goodsTotal(cityDelivered) > 0) {
    next = receive(next, cityDelivered);
  }
  if (goodsTotal(researchDelivered) > 0) {
    next = receiveResearch(next, researchDelivered);
  }
  return {
    mountain: next,
    gainedStones: moved.pitToStockyardStones,
    gainedParts: moved.factoryToStockyardParts,
    cityDelivered,
    researchDelivered,
  };
}

/** Source rate caps & pithead proportional weights for continuous rate allocation. */
export type RunSourceCaps = {
  readonly openLvls: readonly MineLevelId[];
  readonly pitheadCap: Readonly<Record<MineLevelId, number>>;
  readonly pitheadWeight: Readonly<Record<MineLevelId, number>>;
  readonly stockCap: Readonly<Record<GoodId, number>>;
  readonly factoryOutputCap?: number;
};

/** A rate at or below this is empty: callers never divide by it. */
export const RATE_EPS = 1e-9;

function pitheadSplitFractions(
  openLvls: readonly MineLevelId[],
  pitheadCap: Readonly<Record<MineLevelId, number>>,
  pitheadWeight: Readonly<Record<MineLevelId, number>>,
): Record<MineLevelId, number> {
  const out: Record<MineLevelId, number> = {
    topsoil: 0,
    granite: 0,
    crystal: 0,
  };
  const active = openLvls.filter((l) => pitheadCap[l] > RATE_EPS);
  if (active.length === 0) {
    return out;
  }
  const wSum = active.reduce(
    (sum, l) => sum + Math.max(0, pitheadWeight[l]),
    0,
  );
  if (wSum > RATE_EPS) {
    for (const l of active) {
      out[l] = Math.max(0, pitheadWeight[l]) / wSum;
    }
    return out;
  }
  for (const l of active) {
    out[l] = 1 / active.length;
  }
  return out;
}

function subCap(cap: number, used: number): number {
  return Number.isFinite(cap) ? Math.max(0, cap - used) : Infinity;
}

type RateState = {
  readonly open: Readonly<Record<RunId, boolean>>;
  readonly openLvls: readonly MineLevelId[];
  readonly pitheadWeight: Readonly<Record<MineLevelId, number>>;
  readonly remDest: Record<RunId, number>;
  readonly remPit: Record<MineLevelId, number>;
  readonly remStock: Record<GoodId, number>;
  remFactoryOut: number;
  readonly runRates: Record<RunId, number>;
  readonly pitheadDrain: Record<MineLevelId, number>;
  readonly stoneFromPithead: Record<MineLevelId, number>;
  readonly dedStoneFromPithead: Record<MineLevelId, number>;
};

function rateWant(state: RateState, id: RunId): number {
  if (!state.open[id] || state.remDest[id] <= RATE_EPS) {
    return 0;
  }
  if (id === "pitToStockyardStones") {
    const src = state.openLvls.reduce((sum, l) => sum + state.remPit[l], 0);
    return Math.min(src, state.remDest[id]);
  }
  if (id === "pitTopsoilToKilns") {
    return Math.min(state.remPit.topsoil, state.remDest[id]);
  }
  if (id === "pitGraniteToSaws") {
    return Math.min(state.remPit.granite, state.remDest[id]);
  }
  if (id === "pitCrystalToGlassworks") {
    return Math.min(state.remPit.crystal, state.remDest[id]);
  }
  if (id === "factoryToStockyardParts") {
    return Math.min(state.remFactoryOut, state.remDest[id]);
  }
  const good = STOCK_RUN_SOURCE[id];
  return good === undefined
    ? 0
    : Math.min(state.remStock[good], state.remDest[id]);
}

function takePitheadStoneRate(
  state: RateState,
  level: MineLevelId,
  amount: number,
): number {
  const take = Math.min(
    amount,
    state.remPit[level],
    state.remDest.pitToStockyardStones,
  );
  if (take <= RATE_EPS) {
    return 0;
  }
  state.runRates.pitToStockyardStones += take;
  state.pitheadDrain[level] += take;
  state.stoneFromPithead[level] += take;
  state.remPit[level] = subCap(state.remPit[level], take);
  state.remDest.pitToStockyardStones = subCap(
    state.remDest.pitToStockyardStones,
    take,
  );
  return take;
}

function takePitheadMakerRate(
  state: RateState,
  level: MineLevelId,
  amount: number,
): number {
  const mRun = makerRunForLevel(level);
  const take = Math.min(amount, state.remPit[level], state.remDest[mRun]);
  if (take <= RATE_EPS) {
    return 0;
  }
  state.runRates[mRun] += take;
  state.pitheadDrain[level] += take;
  state.remPit[level] = subCap(state.remPit[level], take);
  state.remDest[mRun] = subCap(state.remDest[mRun], take);
  return take;
}

function resolveDedicatedPitheadRatePass(
  state: RateState,
  sDedProp: number,
  dedProp: Readonly<Partial<Record<RunId, number>>>,
  remMaker: Record<MineLevelId, number>,
): number {
  const fracs = pitheadSplitFractions(
    state.openLvls,
    state.remPit,
    state.pitheadWeight,
  );
  let moved = 0;
  for (const level of state.openLvls) {
    const sWant = sDedProp * fracs[level];
    const mDed = Math.min(
      remMaker[level],
      dedProp[makerRunForLevel(level)] ?? 0,
    );
    const total = sWant + mDed;
    if (total <= RATE_EPS) {
      continue;
    }
    const cap = state.remPit[level];
    const scale = Number.isFinite(cap) && total > cap ? cap / total : 1;
    const sTake = takePitheadStoneRate(state, level, sWant * scale);
    state.dedStoneFromPithead[level] += sTake;
    moved += sTake;
    const mTake = takePitheadMakerRate(state, level, mDed * scale);
    remMaker[level] -= mTake;
    moved += mTake;
  }
  return moved;
}

/**
 * Continuous mirror of `resolvePitheadPass` (Option A, #821): dedicated
 * Stone vs dedicated Refinery runs split proportionally first, then remaining
 * Refinery runs draw before unassigned / overflow `pitToStockyardStones`.
 */
function resolvePitheadRatePass(
  state: RateState,
  prop: Readonly<Record<RunId, number>>,
  dedProp?: Readonly<Partial<Record<RunId, number>>>,
): number {
  const sDedProp = Math.min(
    prop.pitToStockyardStones,
    dedProp?.pitToStockyardStones ?? 0,
  );
  const remMaker: Record<MineLevelId, number> = {
    topsoil: prop.pitTopsoilToKilns,
    granite: prop.pitGraniteToSaws,
    crystal: prop.pitCrystalToGlassworks,
  };
  let moved =
    sDedProp > RATE_EPS && dedProp !== undefined
      ? resolveDedicatedPitheadRatePass(state, sDedProp, dedProp, remMaker)
      : 0;
  for (const level of state.openLvls) {
    moved += takePitheadMakerRate(state, level, remMaker[level]);
  }
  const sShared = Math.min(
    Math.max(0, prop.pitToStockyardStones - sDedProp),
    state.remDest.pitToStockyardStones,
  );
  if (sShared > RATE_EPS) {
    const remWeight: Record<MineLevelId, number> = {
      topsoil: Number.isFinite(state.remPit.topsoil)
        ? state.remPit.topsoil
        : Math.max(0, state.pitheadWeight.topsoil - state.pitheadDrain.topsoil),
      granite: Number.isFinite(state.remPit.granite)
        ? state.remPit.granite
        : Math.max(0, state.pitheadWeight.granite - state.pitheadDrain.granite),
      crystal: Number.isFinite(state.remPit.crystal)
        ? state.remPit.crystal
        : Math.max(0, state.pitheadWeight.crystal - state.pitheadDrain.crystal),
    };
    const fracs = pitheadSplitFractions(
      state.openLvls,
      state.remPit,
      remWeight,
    );
    for (const level of state.openLvls) {
      moved += takePitheadStoneRate(state, level, sShared * fracs[level]);
    }
  }
  return moved;
}

function resolveFactoryOutRatePass(
  state: RateState,
  prop: Readonly<Record<RunId, number>>,
): number {
  const take = Math.min(
    prop.factoryToStockyardParts,
    state.remFactoryOut,
    state.remDest.factoryToStockyardParts,
  );
  if (take <= RATE_EPS) {
    return 0;
  }
  state.runRates.factoryToStockyardParts += take;
  state.remFactoryOut = subCap(state.remFactoryOut, take);
  state.remDest.factoryToStockyardParts = subCap(
    state.remDest.factoryToStockyardParts,
    take,
  );
  return take;
}

function resolveStockRatePass(
  state: RateState,
  prop: Readonly<Record<RunId, number>>,
): number {
  let moved = 0;
  for (const good of GOOD_IDS) {
    const runs = STOCK_RUNS_BY_GOOD[good];
    const cap = state.remStock[good];
    let wantSum = 0;
    for (const id of runs) {
      wantSum += Math.min(prop[id], state.remDest[id]);
    }
    if (wantSum <= RATE_EPS || cap <= RATE_EPS) {
      continue;
    }
    const scale = Number.isFinite(cap) && wantSum > cap ? cap / wantSum : 1;
    for (const id of runs) {
      const take = Math.min(prop[id], state.remDest[id]) * scale;
      if (take > RATE_EPS) {
        state.runRates[id] += take;
        state.remStock[good] = subCap(state.remStock[good], take);
        state.remDest[id] = subCap(state.remDest[id], take);
        moved += take;
      }
    }
  }
  return moved;
}

function proposeRateBudgetedPass(
  state: RateState,
  remDed: Readonly<Record<RunId, number>>,
  remShared: number,
  assigned: AssignedRuns,
  prop: Record<RunId, number>,
): Partial<Record<RunId, number>> {
  const wants: number[] = [];
  const dedPropList: number[] = [];
  const dedProp: Partial<Record<RunId, number>> = {};
  const unassWants: number[] = [];
  for (const id of RUN_ORDER) {
    const want = rateWant(state, id);
    wants.push(want);
    const hasDed = (assigned[id] ?? 0) > 0;
    const dCap = hasDed ? Math.min(remDed[id], want) : 0;
    dedPropList.push(dCap);
    if (dCap > RATE_EPS) {
      dedProp[id] = dCap;
    }
    unassWants.push(hasDed ? 0 : want);
  }
  const sharedUnass =
    remShared > RATE_EPS ? evenShares(remShared, unassWants) : [];
  let sharedLeft = remShared;
  for (const share of sharedUnass) {
    sharedLeft -= share;
  }
  const residWants = RUN_ORDER.map((id, idx) =>
    (assigned[id] ?? 0) > 0
      ? Math.max(0, (wants[idx] ?? 0) - (dedPropList[idx] ?? 0))
      : 0,
  );
  const sharedDed =
    sharedLeft > RATE_EPS ? evenShares(sharedLeft, residWants) : [];
  for (let idx = 0; idx < RUN_ORDER.length; idx += 1) {
    const id = RUN_ORDER[idx];
    if (id !== undefined) {
      prop[id] =
        (dedPropList[idx] ?? 0) +
        (sharedUnass[idx] ?? 0) +
        (sharedDed[idx] ?? 0);
    }
  }
  return dedProp;
}

function consumeRatePass(
  prevRates: Readonly<Record<RunId, number>>,
  nextRates: Readonly<Record<RunId, number>>,
  remDed: Record<RunId, number>,
  remShared: number,
): number {
  let shared = remShared;
  for (const id of RUN_ORDER) {
    const delta = nextRates[id] - prevRates[id];
    if (delta <= RATE_EPS) {
      continue;
    }
    const dedUsed = Math.min(remDed[id], delta);
    remDed[id] = Math.max(0, remDed[id] - dedUsed);
    shared = Math.max(0, shared - (delta - dedUsed));
  }
  return shared;
}

function runBudgetedRatePasses(
  state: RateState,
  budgets: TransportRunBudgets,
  assigned: AssignedRuns,
): void {
  const remDed: Record<RunId, number> = { ...budgets.dedicatedRate };
  let remShared = Math.max(0, budgets.sharedRate);
  const prop = runRecord(0);
  for (let pass = 0; pass < RUN_ORDER.length; pass += 1) {
    const dedProp = proposeRateBudgetedPass(
      state,
      remDed,
      remShared,
      assigned,
      prop,
    );
    const prevRates = { ...state.runRates };
    const moved =
      resolvePitheadRatePass(state, prop, dedProp) +
      resolveFactoryOutRatePass(state, prop) +
      resolveStockRatePass(state, prop);
    if (moved <= RATE_EPS) {
      break;
    }
    remShared = consumeRatePass(prevRates, state.runRates, remDed, remShared);
  }
}

/**
 * Continuous water-filling rate allocator across all Slice 2 runs (`evenShares`
 * + shared pithead & stockyard contention), used by the coupled-stretch
 * offline/lab solver and live UI rate readouts. When `budgets` is provided
 * (Part 3), dedicated capacity stays on its assigned runs while shared capacity
 * fills unassigned runs first and then dedicated residual wants.
 */
export function allocateRunRates(
  fleetRateTotal: number,
  open: Readonly<Record<RunId, boolean>>,
  destCaps: Readonly<Record<RunId, number>>,
  sources: RunSourceCaps,
  budgets?: TransportRunBudgets,
  assigned?: AssignedRuns,
): {
  readonly runRates: Readonly<Record<RunId, number>>;
  readonly pitheadDrain: Readonly<Record<MineLevelId, number>>;
  readonly stoneFromPithead: Readonly<Record<MineLevelId, number>>;
  readonly dedStoneFromPithead: Readonly<Record<MineLevelId, number>>;
} {
  const state: RateState = {
    open,
    openLvls: sources.openLvls,
    pitheadWeight: sources.pitheadWeight,
    remDest: { ...destCaps },
    remPit: { ...sources.pitheadCap },
    remStock: { ...sources.stockCap },
    remFactoryOut: sources.factoryOutputCap ?? 0,
    runRates: runRecord(0),
    pitheadDrain: { topsoil: 0, granite: 0, crystal: 0 },
    stoneFromPithead: { topsoil: 0, granite: 0, crystal: 0 },
    dedStoneFromPithead: { topsoil: 0, granite: 0, crystal: 0 },
  };
  if (budgets !== undefined) {
    runBudgetedRatePasses(state, budgets, assigned ?? NO_ASSIGNED_RUNS);
    return {
      runRates: state.runRates,
      pitheadDrain: state.pitheadDrain,
      stoneFromPithead: state.stoneFromPithead,
      dedStoneFromPithead: state.dedStoneFromPithead,
    };
  }
  let left = fleetRateTotal;
  const prop = runRecord(0);
  const wants: number[] = [];
  for (let pass = 0; pass < RUN_ORDER.length && left > RATE_EPS; pass += 1) {
    wants.length = 0;
    for (const id of RUN_ORDER) {
      wants.push(rateWant(state, id));
    }
    const shares = evenShares(left, wants);
    for (let idx = 0; idx < RUN_ORDER.length; idx += 1) {
      const id = RUN_ORDER[idx];
      if (id !== undefined) {
        prop[id] = shares[idx] ?? 0;
      }
    }
    const moved =
      resolvePitheadRatePass(state, prop) +
      resolveFactoryOutRatePass(state, prop) +
      resolveStockRatePass(state, prop);
    if (moved <= RATE_EPS) {
      break;
    }
    left = Math.max(0, left - moved);
  }
  return {
    runRates: state.runRates,
    pitheadDrain: state.pitheadDrain,
    stoneFromPithead: state.stoneFromPithead,
    dedStoneFromPithead: state.dedStoneFromPithead,
  };
}

/** Helper confirming makerOpen is checked for Factory lines in transport snapshots. */
export function isMakerBufferOpen(
  mountain: Pick<Mountain, "makers" | "operational" | "mineLevels">,
  id: "kiln" | "saw" | "glassworks" | "partsPress" | "precisionAssembly",
): boolean {
  return mountain.makers[id] > 0 && makerOpen(mountain, id);
}

// ---------------------------------------------------------------------------
// Slice 2 Part 3: manual transport assignment & BY_LOAD budgets (#781)

function movableVehicleCount(count: number, cap: number): number {
  return count > 0 && cap > 0 ? Math.min(cap, Math.floor(count)) : 0;
}

/** Total dedicated vehicle slots assigned across all transport runs. */
export function assignedVehicleTotal(assignedRuns: AssignedRuns): number {
  let total = 0;
  for (const id of RUN_ORDER) {
    const count = assignedRuns[id];
    if (count !== undefined && count > 0) {
      total += count;
    }
  }
  return total;
}

/** Owned vehicles not dedicated to a specific run (`fleetSize - sum(assignedRuns)`). */
export function unassignedVehicles(
  mountain: Pick<Mountain, "fleet" | "assignedRuns">,
): number {
  return Math.max(
    0,
    fleetSize(mountain) - assignedVehicleTotal(mountain.assignedRuns),
  );
}

/**
 * Dedicates up to `count` unassigned owned vehicles to `run` (spec rule 2.5, #781).
 * Gated on `slice2Part3On()` and `run` being open; never clamps on `jobs.driving`.
 */
export function assignRunVehicles(
  mountain: Mountain,
  run: RunId,
  count = 1,
): Mountain {
  if (!slice2Part3On()) {
    return mountain;
  }
  const snap = runSnapshots(mountain).find((s) => s.id === run);
  if (snap === undefined || !snap.open) {
    return mountain;
  }
  const step = movableVehicleCount(count, unassignedVehicles(mountain));
  if (step === 0) {
    return mountain;
  }
  return {
    ...mountain,
    assignedRuns: {
      ...mountain.assignedRuns,
      [run]: (mountain.assignedRuns[run] ?? 0) + step,
    },
  };
}

/**
 * Releases up to `count` dedicated vehicles from `run` back to the shared pool
 * (spec rule 2.5, #781). Never locked (allowed even if Part 3 is off or `run`
 * is closed) and omits zero entries to keep `assignedRuns` sparse.
 */
export function unassignRunVehicles(
  mountain: Mountain,
  run: RunId,
  count = 1,
): Mountain {
  const current = mountain.assignedRuns[run] ?? 0;
  const step = movableVehicleCount(count, current);
  if (step === 0) {
    return mountain;
  }
  const nextCount = current - step;
  const next: Partial<Record<RunId, number>> = {};
  for (const id of RUN_ORDER) {
    const value = id === run ? nextCount : (mountain.assignedRuns[id] ?? 0);
    if (value > 0) {
      next[id] = value;
    }
  }
  return { ...mountain, assignedRuns: next };
}

/** Staffed per-run dedicated capacity and remaining shared pool capacity (spec rule 2.5). */
export type TransportRunBudgets = {
  readonly dedicatedRate: Readonly<Record<RunId, number>>;
  readonly dedicatedStaffed: Readonly<Record<RunId, number>>;
  readonly sharedRate: number;
  readonly sharedStaffed: number;
};

/** Openness map for every transport run in `RUN_ORDER`. */
export function openRunMap(mountain: Mountain): Record<RunId, boolean> {
  const open = runRecord(false);
  for (const snap of runSnapshots(mountain)) {
    open[snap.id] = snap.open;
  }
  return open;
}

function takeStaffedFromPool(
  pool: Record<VehicleId, number>,
  want: number,
  multiplier: number,
): { readonly taken: number; readonly rate: number } {
  let left = want;
  let taken = 0;
  let rate = 0;
  for (const vehicle of BY_LOAD) {
    if (left <= 0) {
      break;
    }
    const avail = pool[vehicle.id];
    const take = Math.min(avail, left);
    if (take > 0) {
      pool[vehicle.id] = avail - take;
      left -= take;
      taken += take;
      rate += take * vehicleCarries(vehicle, multiplier);
    }
  }
  return { taken, rate };
}

const ZERO_RUN_RATES: Readonly<Record<RunId, number>> = Object.freeze(
  runRecord(0),
);

function hasAssignedRuns(assigned: AssignedRuns): boolean {
  for (const id of RUN_ORDER) {
    if ((assigned[id] ?? 0) > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Splits staffed vehicles (`drivenFleet`, strongest-first via `BY_LOAD`) across
 * dedicated open runs in deterministic `RUN_ORDER`, leaving the remainder in
 * the shared pool (spec rule 2.5, #781). Returns pure shared pool while Part 3
 * is off in play.
 */
export function transportRunBudgets(
  mountain: Mountain,
  open?: Readonly<Record<RunId, boolean>>,
): TransportRunBudgets {
  const driven = drivenFleet(mountain);
  const mult = transportResearchMultiplier(mountain);
  if (!slice2Part3On() || !hasAssignedRuns(mountain.assignedRuns)) {
    let sharedStaffed = 0;
    let baseRate = 0;
    for (const vehicle of VEHICLES) {
      const count = driven[vehicle.id];
      if (count > 0) {
        sharedStaffed += count;
        baseRate += count * vehicleCarries(vehicle);
      }
    }
    return {
      dedicatedRate: ZERO_RUN_RATES,
      dedicatedStaffed: ZERO_RUN_RATES,
      sharedRate: baseRate * mult,
      sharedStaffed,
    };
  }
  const openMap = open ?? openRunMap(mountain);
  const pool: Record<VehicleId, number> = { ...driven };
  const dedicatedRate = runRecord(0);
  const dedicatedStaffed = runRecord(0);
  for (const id of RUN_ORDER) {
    const slots = openMap[id] ? (mountain.assignedRuns[id] ?? 0) : 0;
    if (slots <= 0) {
      continue;
    }
    const got = takeStaffedFromPool(pool, slots, mult);
    dedicatedStaffed[id] = got.taken;
    dedicatedRate[id] = got.rate;
  }
  let sharedStaffed = 0;
  let sharedRate = 0;
  for (const vehicle of BY_LOAD) {
    const left = pool[vehicle.id];
    if (left > 0) {
      sharedStaffed += left;
      sharedRate += left * vehicleCarries(vehicle, mult);
    }
  }
  return { dedicatedRate, dedicatedStaffed, sharedRate, sharedStaffed };
}
