import { describe, expect, it, beforeEach } from "vitest";
import path from "node:path";
import { placeOrder } from "../city";
import { applyAction } from "../economy/actions";
import { withFactors } from "../economy/factors";
import { productionEarnSeconds } from "../economy/valuation";
import { slice2LiveSnapshot } from "../slice2-flow";
import type { Mountain } from "../mountain";
import { createMountain } from "../mountain";
import { RESEARCH_IDS } from "../research";
import {
  PLAY_FACTORS,
  SLICE_2_PART_3_OFF,
  slice2Part3On,
} from "../part-switch";
import { EMPTY_STOCK } from "../stock";
import { unassignedVehicles, runSnapshots, vehiclePrice } from "../transport";
import {
  assignPlan,
  assignmentKey,
  bestVehicle,
  freshPlan,
  resetAssignmentWeighing,
} from "./fresh-dad";
import { pays, weighed } from "./fresh-kit";
import type { FreshHabits } from "./policy";
import { discover } from "./registry";
import { parsePolicyExport } from "./policy";
import { LAB_FACTORS } from "./run";

const POLICIES_DIR = path.resolve("src/lab/fresh-policies");

const habits = (assignment: FreshHabits["assignment"]): FreshHabits => ({
  moves: "once",
  hold: "on-value",
  upgrades: false,
  levels: "need",
  assignment,
});

/** The Research Lab's roof, with The Rail Depot's order placed and a thin fleet. */
function railDepotOrderMountain(): Mountain {
  const base = createMountain();
  return withFactors(LAB_FACTORS, () =>
    placeOrder({
      ...base,
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      stockyard: 4,
      research: { ...base.research, done: [...RESEARCH_IDS] },
      owned: {
        ...base.owned,
        helper: 104,
        cart: 10,
        drill: 8,
        borer: 1,
        hoist: 6,
        machine: 2,
      },
      mineLevels: {
        granite: {
          machines: { cart: 4, drill: 3, borer: 1, train: 0 },
          piles: { face: 0, shaft: 0, saw: 0 },
        },
        crystal: {
          machines: { cart: 2, drill: 2, borer: 0, train: 0 },
          piles: { face: 0, shaft: 0, saw: 0 },
        },
      },
      cages: { assigned: { topsoil: 4, granite: 4, crystal: 0 }, trips: {} },
      makers: {
        kiln: 18,
        saw: 6,
        glassworks: 2,
        partsPress: 2,
        precisionAssembly: 1,
      },
      fleet: { horseWagon: 1, truck: 6, train: 0 },
      jobs: {
        drilling: 12,
        haulage: 8,
        graniteDrilling: 8,
        graniteHaulage: 6,
        crystalDrilling: 4,
        crystalHaulage: 3,
        hoisting: 6,
        kilns: 18,
        saws: 6,
        glassworks: 4,
        partsPress: 4,
        precisionAssembly: 3,
        driving: 7,
        building: 15,
      },
      stock: {
        stones: 10_000_000,
        brick: 10_000_000,
        cutStone: 10_000_000,
        glass: 4_000_000,
        parts: 8_000_000,
      },
    }),
  );
}

function applyPlan(mountain: Mountain, plan: ReturnType<typeof freshPlan>) {
  return withFactors(LAB_FACTORS, () =>
    plan.reduce((state, action) => applyAction(state, action, 0), mountain),
  );
}

describe("Slice 2 Part 3 lab (#782)", () => {
  beforeEach(() => {
    resetAssignmentWeighing();
  });

  it("plays Part 3 in both the lab and live play (#786)", () => {
    expect(LAB_FACTORS).toBe(PLAY_FACTORS);
    expect(PLAY_FACTORS[SLICE_2_PART_3_OFF]).toBe(0);
    expect(withFactors(PLAY_FACTORS, () => slice2Part3On())).toBe(true);
    expect(
      withFactors({ ...PLAY_FACTORS, [SLICE_2_PART_3_OFF]: 1 }, () =>
        slice2Part3On(),
      ),
    ).toBe(false);
  });

  it("discovers casual-assign as casual-2x10 with only the assignment habit changed", async () => {
    const policies = await discover(POLICIES_DIR, parsePolicyExport);
    const baseline = policies.find((policy) => policy.id === "casual-2x10");
    const assign = policies.find((policy) => policy.id === "casual-assign");
    if (baseline === undefined || assign === undefined) {
      throw new Error("casual policies missing");
    }
    expect(assign.fresh).toEqual({
      ...baseline.fresh,
      assignment: "starved",
    });
    expect(baseline.fresh.assignment).toBe("even");
  });

  it("dedicates one vehicle to the order's slowest run only when it shortens the build", () => {
    const m = railDepotOrderMountain();
    const even = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("even"), 1),
    );
    const starved = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("starved"), 1),
    );
    expect(even.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
    const assign = starved.find((action) => action.kind === "assignRunVehicle");
    expect(assign).toBeDefined();
    if (assign?.kind !== "assignRunVehicle") {
      throw new Error("no assignment");
    }
    const after = applyPlan(m, starved);
    const rates = withFactors(LAB_FACTORS, () => ({
      before: slice2LiveSnapshot(m).runRates[assign.run],
      after: slice2LiveSnapshot(after).runRates[assign.run],
    }));
    expect(rates.after).toBeGreaterThan(rates.before);
    expect(assign.run).toBe("stockToCity:cutStone");
  });

  it("leaves every run shared when no vehicle is free", () => {
    const allDriven = {
      ...railDepotOrderMountain(),
      assignedRuns: { pitToStockyardStones: 7 },
    };
    expect(unassignedVehicles(allDriven)).toBe(0);
    const plan = withFactors(LAB_FACTORS, () =>
      freshPlan(allDriven, habits("starved"), 1),
    );
    expect(plan.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
  });

  it("makes one plan of the assignment and then stays quiet", () => {
    const m = railDepotOrderMountain();
    const plan = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("starved"), 1),
    );
    const after = applyPlan(m, plan);
    const again = withFactors(LAB_FACTORS, () =>
      freshPlan(after, habits("starved"), 1),
    );
    expect(again.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
  });

  it("only considers runs the active order still needs", () => {
    const m = railDepotOrderMountain();
    expect(
      runSnapshots(m).some((snap) => snap.id === "pitToStockyardStones"),
    ).toBe(true);
    const plan = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("starved"), 1),
    );
    const run = plan.find((action) => action.kind === "assignRunVehicle");
    expect(
      run?.kind === "assignRunVehicle" && run.run.startsWith("stockToCity:"),
    ).toBe(true);
  });

  it("keeps every run shared when no order run can move", () => {
    const base = railDepotOrderMountain();
    const m = {
      ...base,
      stock: { ...base.stock, cutStone: 0, glass: 0, parts: 0 },
      pithead: { ...base.pithead, topsoil: 100_000 },
    };
    // The pit run can move, but it serves no order the dad is building.
    const plan = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("starved"), 1),
    );
    expect(plan.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
  });

  it("keeps every run shared on a build-limited step", () => {
    const base = railDepotOrderMountain();
    const m = {
      ...base,
      owned: { ...base.owned, helper: 94 },
      jobs: { ...base.jobs, building: 5 },
    };
    const plan = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("starved"), 1),
    );
    expect(plan.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
  });

  it("keeps every run shared with an empty fleet and no standing dedication", () => {
    const base = railDepotOrderMountain();
    const m = {
      ...base,
      owned: { ...base.owned, helper: 97 },
      fleet: { horseWagon: 0, truck: 0, train: 0 },
      jobs: { ...base.jobs, driving: 0 },
      assignedRuns: {},
    };
    expect(unassignedVehicles(m)).toBe(0);
    const plan = withFactors(LAB_FACTORS, () =>
      freshPlan(m, habits("starved"), 1),
    );
    expect(plan.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
  });

  it("keys the assignment weighing on the order's stock, not only the mine", () => {
    const base = railDepotOrderMountain();
    const empty = {
      ...base,
      stock: { ...base.stock, cutStone: 0, glass: 0, parts: 0 },
    };
    expect(assignmentKey(empty, habits("starved"), 1)).not.toBe(
      assignmentKey(base, habits("starved"), 1),
    );
    expect(assignmentKey({ ...base }, habits("starved"), 1)).toBe(
      assignmentKey(base, habits("starved"), 1),
    );
  });

  it("weighs again when the order's stock returns", () => {
    const base = railDepotOrderMountain();
    const empty = {
      ...base,
      stock: { ...base.stock, cutStone: 0, glass: 0, parts: 0 },
    };
    // The weighing sees no run that can move, so it dedicates nothing. That
    // negative is cached; the same mine with the stockpiles refilled must
    // weigh again (the mine key alone is stock-blind).
    const first = withFactors(LAB_FACTORS, () =>
      assignPlan(empty, habits("starved"), 1),
    );
    expect(first).toEqual([]);
    const filled = { ...empty, stock: base.stock };
    const second = withFactors(LAB_FACTORS, () =>
      assignPlan(filled, habits("starved"), 1),
    );
    expect(second.some((action) => action.kind === "assignRunVehicle")).toBe(
      true,
    );
  });

  it("does nothing with Part 3 off", () => {
    const m = railDepotOrderMountain();
    const plan = withFactors({ ...PLAY_FACTORS, [SLICE_2_PART_3_OFF]: 1 }, () =>
      freshPlan(m, habits("starved"), 1),
    );
    expect(plan.some((action) => action.kind === "assignRunVehicle")).toBe(
      false,
    );
  });

  it("weighed prices a spare-stone horse wagon at full production cost rather than 0s (#821)", () => {
    const base = railDepotOrderMountain();
    const lateWagonState: Mountain = {
      ...base,
      owned: { ...base.owned, helper: 150 },
      fleet: { horseWagon: 40, truck: 0, train: 0 },
      jobs: { ...base.jobs, driving: 40 },
      stock: { ...base.stock, stones: 200_000_000 },
    };
    const wagonPlan = [
      { kind: "buyVehicle" as const, id: "horseWagon" as const },
      { kind: "buyTier" as const, id: "helper" as const },
      { kind: "placeWorker" as const, job: "driving" as const, count: 1 },
    ];
    const weigh = withFactors(LAB_FACTORS, () =>
      weighed(lateWagonState, wagonPlan),
    );
    expect(weigh.earn).toBeGreaterThan(0);
    expect(pays(weigh)).toBe(false);
  });

  it("bestVehicle ranks Train over Truck and Horse Wagon when Rail Depot foundation opens (#821)", () => {
    const base = railDepotOrderMountain();
    const depotFoundation: Mountain = {
      ...base,
      project: {
        kind: "delivering",
        site: {
          building: "railDepot",
          step: 1,
          arrived: EMPTY_STOCK,
          onSite: EMPTY_STOCK,
        },
      },
      // All 230 workers placed (0 freeWorkers) so every new vehicle must hire a driver.
      owned: { ...base.owned, helper: 230 },
      fleet: { horseWagon: 20, truck: 10, train: 0 },
      jobs: { ...base.jobs, drilling: 115, driving: 30 },
      stock: {
        stones: 500_000_000,
        brick: 500_000_000,
        cutStone: 20_000_000,
        glass: 10_000_000,
        parts: 10_000_000,
      },
    };
    const picked = withFactors(LAB_FACTORS, () => bestVehicle(depotFoundation));
    expect(picked?.[0]).toEqual({ kind: "buyVehicle", id: "train" });

    // Even when every open vehicle costs 0s in zero-income stock, larger carry breaks ties (train > truck > horseWagon).
    const zeroEarnState: Mountain = {
      ...depotFoundation,
      owned: { ...depotFoundation.owned, helper: 202 },
      fleet: { horseWagon: 1, truck: 1, train: 0 },
      jobs: {
        ...depotFoundation.jobs,
        drilling: 121,
        hoisting: 0,
        driving: 2,
      },
      cages: { assigned: { topsoil: 0, granite: 0, crystal: 0 }, trips: {} },
    };
    const zeroPicked = withFactors(LAB_FACTORS, () => {
      expect(
        productionEarnSeconds(
          zeroEarnState,
          vehiclePrice(zeroEarnState, "train"),
        ),
      ).toBe(0);
      return bestVehicle(zeroEarnState);
    });
    expect(zeroPicked?.[0]).toEqual({ kind: "buyVehicle", id: "train" });
  });
});
