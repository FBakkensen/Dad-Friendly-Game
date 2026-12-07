import { SITE_GOOD_CAP } from "./building-site";
import { vehicleHint, vehicleKeys, type VehicleKey } from "./city-view";
import { FACTORY_LINES_FOR_GOOD, type FactoryInputGood } from "./factory";
import { formatCompact } from "./format";
import { GOOD_NAMES } from "./frame-view";
import { makerBuffer, makerInputRoom, makerOpen } from "./makers";
import { MINE_LEVEL_IDS, graniteOpen, type MineLevelId } from "./mine-levels";
import type { Mountain } from "./mountain";
import { transportCount, type Lamp } from "./next-view";
import { slice2Part3On } from "./part-switch";
import { researchPrice, transportResearchMultiplier } from "./research";
import { VEHICLE_WORDS, formatSpeed, plural } from "./screen-words";
import { slice2LiveSnapshot } from "./slice2-flow";
import { priceAmount } from "./stock";
import { stockpileRoom, stockyardOpen } from "./stockyard";
import type { BuyAmount } from "./tiers";
import {
  RATE_EPS,
  VEHICLES,
  assignedVehicleTotal,
  drivenFleet,
  fleetRate,
  fleetSize,
  runSnapshots,
  transportRunBudgets,
  unassignedVehicles,
  vehicleCarries,
  type CityRunGood,
  type RunId,
  type RunSnapshot,
  type TransportRunBudgets,
} from "./transport";
import { jobRow, type JobRow } from "./workforce-view";

/**
 * Pure view model for the global Transport button and sheet under Slice 2
 * Part 1 (#768; spec, "What he sees"): top strip chip with status lamp,
 * drivers & fleet plate, vehicle buys, Part 1 even-share rule line, and
 * open single-good runs with live rate, vehicle share, source, destination
 * buffer bar, and idle/full markers. Never writes the mountain.
 */

/** Plain rule line for Part 1 even-share transport (approved by Flemming, 21 Nov 2026; docs/decisions.md). */
export const TRANSPORT_RULE_PART_1 =
  "Staffed vehicles share evenly across active runs.";

/** Note flashed when tapping + on a run while every owned vehicle is dedicated (Slice 2 Part 3, #785). */
export const NO_UNASSIGNED_VEHICLE =
  "All vehicles are dedicated. Release one from a run, or buy another.";

/** Top controls strip chip: sibling to Workforce under Slice 2 Part 1. */
export type TransportChip = {
  readonly driven: number;
  readonly owned: number;
  /** "1/1", "1/2". */
  readonly count: string;
  /** "18/s". */
  readonly rate: string;
  /** Amber when unstaffed vehicles exist or a dedicated run stands idle; green when a vehicle is affordable; else dark. */
  readonly lamp: Lamp;
  readonly label: string;
};

/** Status of an open transport run. */
type TransportRunStatus =
  "active" | "noDrivers" | "noVehicles" | "onHold" | "destFull" | "srcEmpty";

/** Per-run manual vehicle dedication state (Slice 2 Part 3, #785; omitted when Part 3 is off). */
export type TransportRunAssign = {
  readonly count: number;
  readonly staffed: number;
  readonly canLess: boolean;
  readonly canMore: boolean;
};

/** One open single-good run row in the Transport sheet. */
export type TransportRunRow = {
  readonly id: RunId;
  /** "Mine → Stockyard", "Topsoil → Kilns", "Granite → Saws", "Stockyard → City". */
  readonly route: string;
  /** "1 rock → 1 stone", "Topsoil rock", "Granite rock", "Brick", "Cut stone". */
  readonly good: string;
  /** "Topsoil pithead 90 rock", "All pitheads 200 rock", "Stock 12K". */
  readonly sourceText: string;
  /** "1.2K of 6M", "200 of 500", or "" before the stockyard opens. */
  readonly destText: string;
  /** 0..1 fill fraction, or undefined when uncapped (pre-stockyard Stone). */
  readonly destFill: number | undefined;
  readonly destFull: boolean;
  readonly rate: number;
  /** "18/s", "0/s". */
  readonly rateText: string;
  /** "1.0 veh", "0.5 veh", "<0.1 veh", "0 veh", or "1 ded" / "0/1 ded" under Part 3. */
  readonly shareText: string;
  readonly status: TransportRunStatus;
  /** "", "no driver", "no vehicle", "on hold", "dest full", "src empty". */
  readonly statusText: string;
  /** Dedicated vehicle stepper view under Slice 2 Part 3; undefined when Part 3 is off. */
  readonly assign?: TransportRunAssign;
};

/** Complete view model for the global Transport sheet. */
export type TransportSheetView = {
  readonly drivers: string;
  readonly fleet: string;
  readonly totalRate: string;
  readonly rule: string;
  readonly steps: JobRow;
  readonly keys: readonly VehicleKey[];
  readonly hint: string | undefined;
  readonly runs: readonly TransportRunRow[];
};

const RUN_META: Readonly<
  Record<RunId, { readonly route: string; readonly good: string }>
> = {
  pitToStockyardStones: { route: "Mine → Stockyard", good: "1 rock → 1 stone" },
  pitTopsoilToKilns: { route: "Topsoil → Kilns", good: "Topsoil rock" },
  pitGraniteToSaws: { route: "Granite → Saws", good: "Granite rock" },
  pitCrystalToGlassworks: {
    route: "Crystal → Glassworks",
    good: "Crystal rock",
  },
  stockToGlassworksStones: {
    route: "Stockyard → Glassworks",
    good: GOOD_NAMES.stones,
  },
  stockToFactoryBrick: { route: "Stockyard → Factory", good: GOOD_NAMES.brick },
  stockToFactoryCutStone: {
    route: "Stockyard → Factory",
    good: GOOD_NAMES.cutStone,
  },
  stockToFactoryGlass: { route: "Stockyard → Factory", good: GOOD_NAMES.glass },
  factoryToStockyardParts: {
    route: "Factory → Stockyard",
    good: GOOD_NAMES.parts,
  },
  "stockToCity:stones": {
    route: "Stockyard → City",
    good: GOOD_NAMES.stones,
  },
  "stockToCity:brick": {
    route: "Stockyard → City",
    good: GOOD_NAMES.brick,
  },
  "stockToCity:cutStone": {
    route: "Stockyard → City",
    good: GOOD_NAMES.cutStone,
  },
  "stockToCity:glass": {
    route: "Stockyard → City",
    good: GOOD_NAMES.glass,
  },
  "stockToCity:parts": {
    route: "Stockyard → City",
    good: GOOD_NAMES.parts,
  },
  "stockToResearch:stones": {
    route: "Stockyard → Research",
    good: GOOD_NAMES.stones,
  },
  "stockToResearch:brick": {
    route: "Stockyard → Research",
    good: GOOD_NAMES.brick,
  },
  "stockToResearch:cutStone": {
    route: "Stockyard → Research",
    good: GOOD_NAMES.cutStone,
  },
  "stockToResearch:glass": {
    route: "Stockyard → Research",
    good: GOOD_NAMES.glass,
  },
  "stockToResearch:parts": {
    route: "Stockyard → Research",
    good: GOOD_NAMES.parts,
  },
};

const STATUS_WORDS: Readonly<Record<TransportRunStatus, string>> = {
  active: "",
  noDrivers: "no driver",
  noVehicles: "no vehicle",
  onHold: "on hold",
  destFull: "dest full",
  srcEmpty: "src empty",
};

function drivenTotal(mountain: Mountain): number {
  const driven = drivenFleet(mountain);
  return VEHICLES.reduce((sum, vehicle) => sum + driven[vehicle.id], 0);
}

/** True under Slice 2 Part 3 when any open dedicated run is standing idle (spec, "What he sees"). */
function hasIdleDedicatedRun(mountain: Mountain, driven: number): boolean {
  if (!slice2Part3On() || assignedVehicleTotal(mountain.assignedRuns) <= 0) {
    return false;
  }
  const snaps = runSnapshots(mountain);
  const budgets = transportRunBudgets(mountain);
  const live = slice2LiveSnapshot(mountain);
  return snaps.some((snap) => {
    if (!snap.open || (mountain.assignedRuns[snap.id] ?? 0) <= 0) {
      return false;
    }
    const status = runStatus(
      mountain,
      snap,
      driven,
      live.destCaps[snap.id],
      live.runRates[snap.id],
      hasFlowFor(
        snap.id,
        live.pitheadCap,
        live.stockCap,
        live.factoryOutputCap,
      ),
      budgets,
    );
    return status !== "active";
  });
}

/** Global top strip Transport chip. */
export function transportChip(mountain: Mountain): TransportChip {
  const driven = drivenTotal(mountain);
  const owned = fleetSize(mountain);
  const rateNum = fleetRate(mountain);
  const rate = `${formatSpeed(rateNum)}/s`;
  const lamp: Lamp =
    driven < owned || hasIdleDedicatedRun(mountain, driven)
      ? "amber"
      : transportCount(mountain) > 0
        ? "green"
        : "dark";
  return {
    driven,
    owned,
    count: `${String(driven)}/${String(owned)}`,
    rate,
    lamp,
    label: `Transport: ${String(driven)} of ${String(owned)} ${plural(owned, ["vehicle", "vehicles"])} running, ${rate}.`,
  };
}

function fleetSummary(mountain: Mountain): string {
  const driven = drivenFleet(mountain);
  const mult = transportResearchMultiplier(mountain);
  const parts = VEHICLES.filter(
    (vehicle) => mountain.fleet[vehicle.id] > 0,
  ).map((vehicle) => {
    const owned = mountain.fleet[vehicle.id];
    const on = driven[vehicle.id];
    const kind = plural(owned, VEHICLE_WORDS[vehicle.id]);
    const carries = formatSpeed(on * vehicleCarries(vehicle, mult));
    return `${String(on)} of ${String(owned)} ${kind} (${carries}/s)`;
  });
  return parts.join(" · ");
}

function fillBar(
  held: number,
  room: number,
): { readonly text: string; readonly fill: number } {
  return {
    text: `${formatCompact(held)} of ${formatCompact(room)}`,
    fill: room > 0 ? Math.min(1, held / room) : 1,
  };
}

const FACTORY_DEST_GOOD: Readonly<Partial<Record<RunId, FactoryInputGood>>> = {
  stockToFactoryBrick: "brick",
  stockToFactoryCutStone: "cutStone",
  stockToFactoryGlass: "glass",
};

function factoryDestInfo(
  mountain: Mountain,
  good: FactoryInputGood,
): { readonly text: string; readonly fill: number | undefined } {
  let held = 0;
  let room = 0;
  for (const lineId of FACTORY_LINES_FOR_GOOD[good]) {
    if (mountain.makers[lineId] > 0 && makerOpen(mountain, lineId)) {
      held += makerBuffer(mountain, lineId, good);
      room += makerInputRoom(mountain, lineId, good);
    }
  }
  return room > 0 ? fillBar(held, room) : { text: "", fill: undefined };
}

function researchDestInfo(
  mountain: Mountain,
  good: CityRunGood,
): { readonly text: string; readonly fill: number | undefined } {
  const active = mountain.research.active;
  if (active === undefined) {
    return { text: "", fill: undefined };
  }
  const required = priceAmount(researchPrice(active.id), good);
  return required > 0
    ? fillBar(active.arrived[good], required)
    : { text: "", fill: undefined };
}

const STOCKYARD_DEST_GOOD: Readonly<
  Partial<Record<RunId, "stones" | "parts">>
> = {
  pitToStockyardStones: "stones",
  factoryToStockyardParts: "parts",
};

const MAKER_BUFFER_DEST: Readonly<
  Partial<
    Record<
      RunId,
      readonly [
        "kiln" | "saw" | "glassworks",
        "topsoilRock" | "graniteRock" | "crystalRock" | "stones",
      ]
    >
  >
> = {
  pitTopsoilToKilns: ["kiln", "topsoilRock"],
  pitGraniteToSaws: ["saw", "graniteRock"],
  pitCrystalToGlassworks: ["glassworks", "crystalRock"],
  stockToGlassworksStones: ["glassworks", "stones"],
};

function cityDestInfo(
  mountain: Mountain,
  good: CityRunGood,
): { readonly text: string; readonly fill: number } {
  const site =
    mountain.project.kind === "unordered" ? undefined : mountain.project.site;
  return fillBar(site === undefined ? 0 : site.onSite[good], SITE_GOOD_CAP);
}

function destInfo(
  mountain: Mountain,
  id: RunId,
): {
  readonly text: string;
  readonly fill: number | undefined;
} {
  const stockyardGood = STOCKYARD_DEST_GOOD[id];
  if (stockyardGood !== undefined) {
    return stockyardOpen(mountain)
      ? fillBar(
          mountain.stock[stockyardGood],
          stockpileRoom(mountain, stockyardGood),
        )
      : { text: "", fill: undefined };
  }
  const makerDest = MAKER_BUFFER_DEST[id];
  if (makerDest !== undefined) {
    return fillBar(
      makerBuffer(mountain, makerDest[0], makerDest[1]),
      makerInputRoom(mountain, makerDest[0], makerDest[1]),
    );
  }
  const factoryGood = FACTORY_DEST_GOOD[id];
  if (factoryGood !== undefined) {
    return factoryDestInfo(mountain, factoryGood);
  }
  if (id.startsWith("stockToCity:")) {
    return cityDestInfo(
      mountain,
      id.slice("stockToCity:".length) as CityRunGood,
    );
  }
  if (id.startsWith("stockToResearch:")) {
    return researchDestInfo(
      mountain,
      id.slice("stockToResearch:".length) as CityRunGood,
    );
  }
  return { text: "", fill: undefined };
}

const PITHEAD_SOURCE_PREFIX: Readonly<Partial<Record<RunId, string>>> = {
  pitTopsoilToKilns: "Topsoil pithead",
  pitGraniteToSaws: "Granite pithead",
  pitCrystalToGlassworks: "Crystal pithead",
};

function sourceLabel(mountain: Mountain, snap: RunSnapshot): string {
  const held = formatCompact(snap.source);
  if (snap.id === "pitToStockyardStones") {
    const label = graniteOpen(mountain) ? "All pitheads" : "Topsoil pithead";
    return `${label} ${held} rock`;
  }
  const pitPrefix = PITHEAD_SOURCE_PREFIX[snap.id];
  if (pitPrefix !== undefined) {
    return `${pitPrefix} ${held} rock`;
  }
  const prefix = snap.id.startsWith("stockTo") ? "Stock" : "Factory";
  return `${prefix} ${held}`;
}

function formatVehShare(share: number): string {
  if (share <= 0) {
    return "0 veh";
  }
  if (share < 0.05) {
    return "<0.1 veh";
  }
  const rounded = Math.round(share * 10) / 10;
  return `${rounded.toFixed(1)} veh`;
}

function runShareText(
  mountain: Mountain,
  id: RunId,
  rate: number,
  fleet: number,
  driven: number,
  budgets: TransportRunBudgets | undefined,
): string {
  if (budgets === undefined) {
    const vehShare = fleet > 0 && rate > 0 ? (rate / fleet) * driven : 0;
    return formatVehShare(vehShare);
  }
  const dedSlots = mountain.assignedRuns[id] ?? 0;
  if (dedSlots > 0) {
    const staffed = budgets.dedicatedStaffed[id];
    if (staffed < dedSlots) {
      return `${String(staffed)}/${String(dedSlots)} ded`;
    }
    const extraRate = Math.max(0, rate - budgets.dedicatedRate[id]);
    const extraVeh =
      extraRate > RATE_EPS && budgets.sharedRate > RATE_EPS
        ? (extraRate / budgets.sharedRate) * budgets.sharedStaffed
        : 0;
    return extraVeh >= 0.05
      ? `${String(dedSlots)} ded + ${formatVehShare(extraVeh)}`
      : `${String(dedSlots)} ded`;
  }
  const sharedVeh =
    budgets.sharedRate > RATE_EPS && rate > RATE_EPS
      ? (rate / budgets.sharedRate) * budgets.sharedStaffed
      : 0;
  return formatVehShare(sharedVeh);
}

function unassignedPoolStatus(mountain: Mountain): TransportRunStatus {
  return unassignedVehicles(mountain) > 0 ? "noDrivers" : "noVehicles";
}

function runStatus(
  mountain: Mountain,
  snap: RunSnapshot,
  driven: number,
  destCap: number,
  rate: number,
  hasSourceFlow: boolean,
  budgets?: TransportRunBudgets,
): TransportRunStatus {
  if (driven <= 0) {
    return "noDrivers";
  }
  const dedSlots =
    budgets === undefined ? 0 : (mountain.assignedRuns[snap.id] ?? 0);
  if (
    budgets !== undefined &&
    dedSlots > 0 &&
    budgets.dedicatedStaffed[snap.id] <= 0 &&
    budgets.sharedStaffed <= 0
  ) {
    return "noDrivers";
  }
  if (
    snap.id.startsWith("stockToCity:") &&
    mountain.project.kind === "onHold"
  ) {
    return "onHold";
  }
  if (destCap <= 0) {
    return "destFull";
  }
  if (snap.source <= 0 && !hasSourceFlow) {
    return "srcEmpty";
  }
  if (budgets !== undefined && dedSlots === 0 && budgets.sharedStaffed <= 0) {
    return unassignedPoolStatus(mountain);
  }
  return rate > 0 ? "active" : "srcEmpty";
}

function hasFlowFor(
  id: RunId,
  pitheadCap: Readonly<Record<MineLevelId, number>>,
  stockCap: Readonly<Record<CityRunGood, number>>,
  factoryOutputCap: number,
): boolean {
  if (id === "pitToStockyardStones") {
    return MINE_LEVEL_IDS.some((level) => pitheadCap[level] > 0);
  }
  if (id === "pitTopsoilToKilns") {
    return pitheadCap.topsoil > 0;
  }
  if (id === "pitGraniteToSaws") {
    return pitheadCap.granite > 0;
  }
  if (id === "pitCrystalToGlassworks") {
    return pitheadCap.crystal > 0;
  }
  if (id === "factoryToStockyardParts") {
    return factoryOutputCap > 0;
  }
  if (id === "stockToGlassworksStones") {
    return stockCap.stones > 0;
  }
  if (id === "stockToFactoryBrick") {
    return stockCap.brick > 0;
  }
  if (id === "stockToFactoryCutStone") {
    return stockCap.cutStone > 0;
  }
  if (id === "stockToFactoryGlass") {
    return stockCap.glass > 0;
  }
  const prefix = id.startsWith("stockToCity:")
    ? "stockToCity:"
    : "stockToResearch:";
  const good = id.slice(prefix.length) as CityRunGood;
  return stockCap[good] > 0;
}

function transportRuleLine(mountain: Mountain, part3: boolean): string {
  if (!part3) {
    return TRANSPORT_RULE_PART_1;
  }
  const dedicated = assignedVehicleTotal(mountain.assignedRuns);
  const unassigned = unassignedVehicles(mountain);
  return `${String(dedicated)} dedicated · ${String(unassigned)} unassigned share evenly across active runs.`;
}

function runAssignView(
  mountain: Mountain,
  id: RunId,
  budgets: TransportRunBudgets,
  freeVehicles: number,
): TransportRunAssign {
  const count = mountain.assignedRuns[id] ?? 0;
  return {
    count,
    staffed: budgets.dedicatedStaffed[id],
    canLess: count > 0,
    canMore: freeVehicles > 0,
  };
}

/** Complete view model for the global Transport sheet. */
export function transportSheetView(
  mountain: Mountain,
  amount: BuyAmount,
): TransportSheetView {
  const part3 = slice2Part3On();
  const driven = drivenTotal(mountain);
  const fleet = fleetRate(mountain);
  const driving = mountain.jobs.driving;
  const snaps = runSnapshots(mountain);
  const budgets = part3 ? transportRunBudgets(mountain) : undefined;
  const freeVehicles = part3 ? unassignedVehicles(mountain) : 0;
  const { runRates, destCaps, pitheadCap, stockCap, factoryOutputCap } =
    slice2LiveSnapshot(mountain);
  const runs: TransportRunRow[] = snaps
    .filter((snap) => snap.open)
    .map((snap) => {
      const meta = RUN_META[snap.id];
      const rate = runRates[snap.id];
      const status = runStatus(
        mountain,
        snap,
        driven,
        destCaps[snap.id],
        rate,
        hasFlowFor(snap.id, pitheadCap, stockCap, factoryOutputCap),
        budgets,
      );
      const dest = destInfo(mountain, snap.id);
      return {
        id: snap.id,
        route: meta.route,
        good: meta.good,
        sourceText: sourceLabel(mountain, snap),
        destText: dest.text,
        destFill: dest.fill,
        destFull: status === "destFull",
        rate,
        rateText: `${formatSpeed(rate)}/s`,
        shareText: runShareText(
          mountain,
          snap.id,
          rate,
          fleet,
          driven,
          budgets,
        ),
        status,
        statusText: STATUS_WORDS[status],
        ...(budgets !== undefined
          ? { assign: runAssignView(mountain, snap.id, budgets, freeVehicles) }
          : {}),
      };
    });
  return {
    drivers: `${String(driving)} ${plural(driving, ["driver", "drivers"])}`,
    fleet: fleetSummary(mountain),
    totalRate: `${formatSpeed(fleet)}/s`,
    rule: transportRuleLine(mountain, part3),
    steps: jobRow(mountain, "driving"),
    keys: vehicleKeys(mountain, amount),
    hint: vehicleHint(mountain),
    runs,
  };
}
