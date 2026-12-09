import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildIn,
  buildingById,
  buildingsInPlay,
  holdOrder,
  nextBuilding,
  placeOrder,
  receive,
} from "./city";
import { roadVehicles } from "./city-scene";
import {
  actionPrice,
  applyMove,
  listActions,
  valueOf,
} from "./economy/actions";
import { withFactors } from "./economy/factors";
import { fieldEntry } from "./field-log";
import { makerInputRoom, MAKER_IDS } from "./makers";
import { openLevels } from "./mine-levels";
import { accrue, createMountain, type Mountain } from "./mountain";
import {
  PLAY_FACTORS,
  SLICE_2_PART_2_OFF,
  SLICE_2_PART_3_OFF,
  slice2Part3On,
} from "./part-switch";
import { readSave, SAVE_VERSION, serializeSave } from "./persist";
import {
  cancelResearch,
  installResearch,
  receiveResearch,
  researchPrice,
  startResearch,
} from "./research";
import {
  accrueSlice2Live,
  accrueSlice2Stretches,
  slice2GrossRockRate,
  slice2OrderRates,
  stretchSlice2,
} from "./slice2-flow";
import { GOOD_IDS, priceAmount } from "./stock";
import {
  BY_LOAD,
  RUN_ORDER,
  allocateRunRates,
  applyTransportTransfer,
  assignRunVehicles,
  assignedVehicleTotal,
  buyVehicle,
  drivenFleet,
  fleetRate,
  fleetSize,
  orderLimit,
  planTransportTransfer,
  runRecord,
  transportRunBudgets,
  unassignRunVehicles,
  unassignedVehicles,
  vehicleCarries,
  vehicleOpen,
  vehiclePrice,
  vehiclePriceQuote,
  vehicleRecord,
  VEHICLES,
  type RunId,
} from "./transport";

const PART_2_ONLY_FACTORS = {
  ...PLAY_FACTORS,
  [SLICE_2_PART_3_OFF]: 1,
};

const PART_3_FACTORS = PLAY_FACTORS;

const ALL_PART_2_BUILDINGS = [
  "lightTower",
  "warehouse",
  "foundry",
  "researchLab",
] as const;

const ALL_PART_3_BUILDINGS = [...ALL_PART_2_BUILDINGS, "railDepot"] as const;

function withPart3Ready(overrides: Partial<Mountain> = {}): Mountain {
  const base = createMountain();
  return {
    ...base,
    operational: [...ALL_PART_3_BUILDINGS],
    ...overrides,
  };
}

describe("Slice 2 Part 3 switch, Rail Depot, and Trains (#781)", () => {
  describe("part-switch gating", () => {
    it("is on in live play and turns off when Part 2 or Part 3 switch is disabled", () => {
      withFactors(PART_2_ONLY_FACTORS, () => {
        expect(slice2Part3On()).toBe(false);
      });
      withFactors(PLAY_FACTORS, () => {
        expect(slice2Part3On()).toBe(true);
      });
      withFactors(
        {
          ...PLAY_FACTORS,
          [SLICE_2_PART_2_OFF]: 1,
        },
        () => {
          expect(slice2Part3On()).toBe(false);
        },
      );
    });
  });

  describe("Building 5: The Rail Depot", () => {
    it("stays hidden while Part 3 switch is off", () => {
      withFactors(PART_2_ONLY_FACTORS, () => {
        expect(buildingsInPlay().map((b) => b.id)).not.toContain("railDepot");
        const afterLab = {
          ...createMountain(),
          operational: [...ALL_PART_2_BUILDINGS],
        };
        expect(nextBuilding(afterLab)).toBeUndefined();
      });
    });

    it("opens after The Research Lab when Part 3 is on and requires cutStone, glass, and parts", () => {
      withFactors(PART_3_FACTORS, () => {
        expect(buildingsInPlay().map((b) => b.id)).toEqual([
          "lightTower",
          "warehouse",
          "foundry",
          "researchLab",
          "railDepot",
        ]);
        const afterLab = {
          ...createMountain(),
          operational: [...ALL_PART_2_BUILDINGS],
        };
        const next = nextBuilding(afterLab);
        expect(next?.id).toBe("railDepot");
        const depot = buildingById("railDepot");
        expect(depot.name).toBe("The Rail Depot");
        expect(depot.power).toEqual({});
        for (const step of depot.steps) {
          expect(step.map((line) => line.good)).toEqual([
            "cutStone",
            "glass",
            "parts",
          ]);
          for (const line of step) {
            expect(line.amount).toBeGreaterThan(0);
          }
        }
      });
    });
  });

  describe("Trains (fleet.train)", () => {
    it("stays closed and unbuyable while Part 3 switch is off", () => {
      withFactors(PART_2_ONLY_FACTORS, () => {
        const rich = withPart3Ready({
          stock: {
            ...createMountain().stock,
            cutStone: 100_000_000,
            glass: 100_000_000,
          },
        });
        expect(vehicleOpen(rich, "train")).toBe(false);
        expect(buyVehicle(rich, "train")).toBe(rich);
      });
    });

    it("opens at The Rail Depot foundation and stays open at its roof, prices in cutStone + glass, and carries 800/s", () => {
      withFactors(PART_3_FACTORS, () => {
        const beforeDepot = {
          ...createMountain(),
          operational: [...ALL_PART_2_BUILDINGS],
        };
        expect(vehicleOpen(beforeDepot, "train")).toBe(false);

        const ordered = placeOrder({
          ...beforeDepot,
          stock: {
            ...beforeDepot.stock,
            cutStone: 100_000_000,
            glass: 100_000_000,
          },
        });
        expect(vehicleOpen(ordered, "train")).toBe(false);
        const foundation =
          ordered.project.kind === "delivering"
            ? {
                ...ordered,
                project: {
                  ...ordered.project,
                  site: { ...ordered.project.site, step: 1 as const },
                },
              }
            : ordered;
        expect(vehicleOpen(foundation, "train")).toBe(true);

        const ready = withPart3Ready();
        expect(vehicleOpen(ready, "train")).toBe(true);
        expect(vehiclePrice(ready, "train")).toEqual([
          { good: "cutStone", amount: 400_000 },
          { good: "glass", amount: 100_000 },
        ]);

        const oneOwned = withPart3Ready({
          fleet: { ...vehicleRecord(0), horseWagon: 1, train: 1 },
        });
        expect(vehiclePrice(oneOwned, "train")).toEqual([
          { good: "cutStone", amount: Math.ceil(400_000 * 1.18) },
          { good: "glass", amount: Math.ceil(100_000 * 1.18) },
        ]);

        const trainRow = VEHICLES.find((v) => v.id === "train");
        expect(trainRow).toBeDefined();
        if (trainRow === undefined) {
          throw new Error("missing train row");
        }
        expect(vehicleCarries(trainRow)).toBe(800);

        withFactors(
          {
            ...PART_3_FACTORS,
            "price.train": 2,
            "vehicle.train.growth": 1.5,
            "vehicle.train.carries": 0.5,
          },
          () => {
            expect(vehiclePrice(ready, "train")).toEqual([
              { good: "cutStone", amount: 800_000 },
              { good: "glass", amount: 200_000 },
            ]);
            expect(vehiclePrice(oneOwned, "train")).toEqual([
              {
                good: "cutStone",
                amount: Math.ceil(
                  Number((800_000 * (1.18 * 1.5)).toPrecision(12)),
                ),
              },
              {
                good: "glass",
                amount: Math.ceil(
                  Number((200_000 * (1.18 * 1.5)).toPrecision(12)),
                ),
              },
            ]);
            expect(vehicleCarries(trainRow)).toBe(400);
          },
        );

        const glassLimited = withPart3Ready({
          stock: {
            ...createMountain().stock,
            cutStone: 50_000_000,
            glass: 240_000,
          },
        });
        const quote = vehiclePriceQuote(glassLimited, "train", "max");
        expect(quote.count).toBe(2);
        expect(quote.price).toEqual([
          { good: "cutStone", amount: 400_000 + Math.ceil(400_000 * 1.18) },
          { good: "glass", amount: 100_000 + Math.ceil(100_000 * 1.18) },
        ]);

        const bought = buyVehicle(glassLimited, "train");
        expect(bought.fleet.train).toBe(1);
        expect(bought.stock.cutStone).toBe(50_000_000 - 400_000);
        expect(bought.stock.glass).toBe(240_000 - 100_000);
      });
    });

    it("sorts BY_LOAD strongest-first and staffs trains before trucks and wagons", () => {
      expect(BY_LOAD.map((v) => v.id)).toEqual([
        "train",
        "truck",
        "horseWagon",
      ]);
      withFactors(PART_3_FACTORS, () => {
        const base = withPart3Ready({
          fleet: { horseWagon: 2, truck: 2, train: 1 },
          jobs: { ...createMountain().jobs, driving: 2 },
        });
        expect(drivenFleet(base)).toEqual({
          horseWagon: 0,
          truck: 1,
          train: 1,
        });
        expect(fleetRate(base)).toBe(800 + 200);

        const coupled = {
          ...base,
          research: { done: ["heavyCouplings" as const] },
        };
        expect(fleetRate(coupled)).toBeCloseTo((800 + 200) * 1.4, 9);
      });
    });
  });

  describe("Save v11 compatibility and city-scene safety", () => {
    it("keeps SAVE_VERSION at 11 and round-trips railDepot, train, and assignedRuns", () => {
      expect(SAVE_VERSION).toBe(11);
      const start = withPart3Ready({
        fleet: { horseWagon: 1, truck: 2, train: 3 },
        assignedRuns: {
          pitToStockyardStones: 2,
          "stockToCity:parts": 1,
        },
      });
      const json = serializeSave({ mountain: start, lastSeen: 1000 });
      const loaded = readSave(json);
      expect(loaded.kind).toBe("ok");
      if (loaded.kind === "ok") {
        expect(loaded.save.mountain.operational).toContain("railDepot");
        expect(loaded.save.mountain.fleet).toEqual({
          horseWagon: 1,
          truck: 2,
          train: 3,
        });
        expect(loaded.save.mountain.assignedRuns).toEqual({
          pitToStockyardStones: 2,
          "stockToCity:parts": 1,
        });
      }
    });

    it("draws trains first in roadVehicles ahead of trucks and wagons (#784, #785)", () => {
      expect(roadVehicles({ horseWagon: 1, truck: 1, train: 2 }, 3)).toEqual([
        "train",
        "train",
        "truck",
      ]);
    });
  });

  describe("Manual transport assignment mutators", () => {
    it("refuses assignRunVehicles when Part 3 is off, run is closed, count invalid, or none free", () => {
      const base = withPart3Ready({
        fleet: { horseWagon: 2, truck: 1, train: 0 },
        jobs: { ...createMountain().jobs, driving: 1 },
      });
      withFactors(PART_2_ONLY_FACTORS, () => {
        expect(assignRunVehicles(base, "pitToStockyardStones", 1)).toBe(base);
      });
      withFactors(PART_3_FACTORS, () => {
        // pitTopsoilToKilns is closed when no kilns are owned
        expect(assignRunVehicles(base, "pitTopsoilToKilns", 1)).toBe(base);
        expect(assignRunVehicles(base, "pitToStockyardStones", 0)).toBe(base);
        expect(assignRunVehicles(base, "pitToStockyardStones", -2)).toBe(base);
        expect(
          assignRunVehicles(base, "pitToStockyardStones", Number.NaN),
        ).toBe(base);
        const full = assignRunVehicles(base, "pitToStockyardStones", 3);
        expect(unassignedVehicles(full)).toBe(0);
        expect(assignRunVehicles(full, "pitToStockyardStones", 1)).toBe(full);
      });
    });

    it("floors fractional count, caps Infinity, and never clamps on jobs.driving", () => {
      withFactors(PART_3_FACTORS, () => {
        const base = withPart3Ready({
          fleet: { horseWagon: 2, truck: 2, train: 0 },
          jobs: { ...createMountain().jobs, driving: 1 },
          makers: { ...createMountain().makers, kiln: 1 },
        });
        expect(assignedVehicleTotal(base.assignedRuns)).toBe(0);
        expect(unassignedVehicles(base)).toBe(4);

        const one = assignRunVehicles(base, "pitToStockyardStones", 1.9);
        expect(one.assignedRuns).toEqual({ pitToStockyardStones: 1 });
        expect(unassignedVehicles(one)).toBe(3);

        // Assigning all 3 remaining vehicles succeeds even though only 1 driver is on Driving
        const all = assignRunVehicles(one, "pitTopsoilToKilns", Infinity);
        expect(all.assignedRuns).toEqual({
          pitToStockyardStones: 1,
          pitTopsoilToKilns: 3,
        });
        expect(assignedVehicleTotal(all.assignedRuns)).toBe(4);
        expect(unassignedVehicles(all)).toBe(0);
      });
    });

    it("allows unassignRunVehicles with no lock (even Part 3 off or run closed) and keeps assignedRuns sparse", () => {
      const assigned = withPart3Ready({
        fleet: { horseWagon: 2, truck: 0, train: 0 },
        assignedRuns: {
          pitToStockyardStones: 1,
          pitTopsoilToKilns: 1,
        },
      });
      withFactors(PART_2_ONLY_FACTORS, () => {
        expect(unassignRunVehicles(assigned, "pitTopsoilToKilns", 0)).toBe(
          assigned,
        );
        expect(unassignRunVehicles(assigned, "pitTopsoilToKilns", -1)).toBe(
          assigned,
        );
        expect(
          unassignRunVehicles(assigned, "pitTopsoilToKilns", Number.NaN),
        ).toBe(assigned);
        const freed = unassignRunVehicles(assigned, "pitTopsoilToKilns", 5);
        expect(freed.assignedRuns).toEqual({ pitToStockyardStones: 1 });
        expect("pitTopsoilToKilns" in freed.assignedRuns).toBe(false);
      });
    });
  });

  describe("BY_LOAD transportRunBudgets and buy monotonicity", () => {
    it("ignores assignedRuns while Part 3 switch is off", () => {
      withFactors(PART_2_ONLY_FACTORS, () => {
        const m = withPart3Ready({
          fleet: { horseWagon: 2, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 3 },
          assignedRuns: { pitToStockyardStones: 2 },
        });
        const b = transportRunBudgets(m);
        expect(b.dedicatedRate.pitToStockyardStones).toBe(0);
        expect(b.dedicatedStaffed.pitToStockyardStones).toBe(0);
        expect(b.sharedRate).toBe(fleetRate(m));
        expect(b.sharedStaffed).toBe(3);
      });
    });

    it("hands staffed vehicles out strongest-first in RUN_ORDER, keeps partial drivers intact, reserves idle/onHold runs, and scales with Heavy Couplings", () => {
      withFactors(PART_3_FACTORS, () => {
        const base = withPart3Ready({
          fleet: { horseWagon: 3, truck: 2, train: 1 },
          jobs: { ...createMountain().jobs, driving: 4 },
          makers: { ...createMountain().makers, kiln: 1 },
          assignedRuns: {
            pitToStockyardStones: 2,
            pitTopsoilToKilns: 1,
          },
        });
        const b = transportRunBudgets(base);
        // 4 drivers staff 1 train (800) + 2 trucks (200 each) + 1 wagon (18)
        expect(b.dedicatedStaffed.pitToStockyardStones).toBe(2);
        expect(b.dedicatedRate.pitToStockyardStones).toBe(800 + 200);
        expect(b.dedicatedStaffed.pitTopsoilToKilns).toBe(1);
        expect(b.dedicatedRate.pitTopsoilToKilns).toBe(200);
        expect(b.sharedStaffed).toBe(1);
        expect(b.sharedRate).toBe(18);
        const totalDed = RUN_ORDER.reduce(
          (sum, id) => sum + b.dedicatedRate[id],
          0,
        );
        expect(totalDed + b.sharedRate).toBe(fleetRate(base));

        // Partial drivers: 1 driver staffs only pitToStockyardStones' first slot; assignedRuns unchanged
        const partial = {
          ...base,
          jobs: { ...base.jobs, driving: 1 },
        };
        const bp = transportRunBudgets(partial);
        expect(bp.dedicatedStaffed.pitToStockyardStones).toBe(1);
        expect(bp.dedicatedRate.pitToStockyardStones).toBe(800);
        expect(bp.dedicatedStaffed.pitTopsoilToKilns).toBe(0);
        expect(bp.dedicatedRate.pitTopsoilToKilns).toBe(0);
        expect(bp.sharedStaffed).toBe(0);
        expect(bp.sharedRate).toBe(0);
        expect(partial.assignedRuns).toEqual(base.assignedRuns);

        // onHold City order keeps dedicated vehicles reserved (not returned to shared pool)
        const ordered = placeOrder({
          ...createMountain(),
          operational: ["lightTower"],
          fleet: { horseWagon: 2, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 3 },
          assignedRuns: { "stockToCity:stones": 1 },
        });
        const held = holdOrder(ordered);
        const bh = transportRunBudgets(held);
        expect(bh.dedicatedStaffed["stockToCity:stones"]).toBe(1);
        expect(bh.dedicatedRate["stockToCity:stones"]).toBe(200);
        expect(bh.sharedStaffed).toBe(2);
        expect(bh.sharedRate).toBe(36);

        // Heavy Couplings (+40%) scales dedicated and shared rates equally
        const coupled = {
          ...base,
          research: { done: ["heavyCouplings" as const] },
        };
        const bc = transportRunBudgets(coupled);
        expect(bc.dedicatedRate.pitToStockyardStones).toBeCloseTo(
          1000 * 1.4,
          9,
        );
        expect(bc.dedicatedRate.pitTopsoilToKilns).toBeCloseTo(200 * 1.4, 9);
        expect(bc.sharedRate).toBeCloseTo(18 * 1.4, 9);
      });
    });

    it("guarantees buy-monotonicity across arbitrary fleets, drivers, and assignedRuns", () => {
      const subsetRuns: readonly RunId[] = [
        "pitToStockyardStones",
        "pitTopsoilToKilns",
        "pitGraniteToSaws",
        "stockToCity:stones",
      ];
      withFactors(PART_3_FACTORS, () => {
        fc.assert(
          fc.property(
            fc.integer({ min: 1, max: 10 }),
            fc.integer({ min: 0, max: 10 }),
            fc.integer({ min: 0, max: 5 }),
            fc.integer({ min: 0, max: 25 }),
            fc.array(fc.integer({ min: 0, max: 5 }), {
              minLength: subsetRuns.length,
              maxLength: subsetRuns.length,
            }),
            fc.constantFrom(
              "horseWagon" as const,
              "truck" as const,
              "train" as const,
            ),
            fc.constantFrom(0, 1),
            (
              wagons,
              trucks,
              trains,
              driving,
              rawAssign,
              buyKind,
              addDriver,
            ) => {
              const totalVeh = wagons + trucks + trains;
              let budget = totalVeh;
              const assigned: Partial<Record<RunId, number>> = {};
              for (const [i, run] of subsetRuns.entries()) {
                const take = Math.min(budget, rawAssign[i] ?? 0);
                if (take > 0) {
                  assigned[run] = take;
                  budget -= take;
                }
              }
              const openMap = runRecord(false);
              for (const id of subsetRuns) {
                openMap[id] = true;
              }
              const beforeM: Mountain = withPart3Ready({
                fleet: { horseWagon: wagons, truck: trucks, train: trains },
                jobs: { ...createMountain().jobs, driving },
                assignedRuns: assigned,
              });
              const afterM: Mountain = {
                ...beforeM,
                fleet: {
                  ...beforeM.fleet,
                  [buyKind]: beforeM.fleet[buyKind] + 1,
                },
                jobs: {
                  ...beforeM.jobs,
                  driving: beforeM.jobs.driving + addDriver,
                },
              };
              const before = transportRunBudgets(beforeM, openMap);
              const after = transportRunBudgets(afterM, openMap);
              for (const id of RUN_ORDER) {
                expect(after.dedicatedRate[id]).toBeGreaterThanOrEqual(
                  before.dedicatedRate[id],
                );
              }
              expect(after.sharedRate).toBeGreaterThanOrEqual(
                before.sharedRate,
              );
            },
          ),
          { numRuns: 200 },
        );
      });
    });
  });

  describe("Ephemeral run cleanup", () => {
    it("clears completed single-good City runs in receive, unused runs in buildIn, all City runs at roof, and keeps them on holdOrder", () => {
      withFactors(PART_3_FACTORS, () => {
        // Warehouse step 0 requires 8_000_000 stones + 1_000_000 brick
        const ordered = placeOrder({
          ...createMountain(),
          operational: ["lightTower"],
          fleet: { horseWagon: 5, truck: 0, train: 0 },
          assignedRuns: {
            "stockToCity:stones": 2,
            "stockToCity:brick": 1,
            pitToStockyardStones: 1,
          },
        });

        // holdOrder preserves all City assignments
        const held = holdOrder(ordered);
        expect(held.assignedRuns).toEqual(ordered.assignedRuns);

        // receive finishing stones immediately clears stockToCity:stones while keeping brick & pitToStockyardStones
        const stonesDone = receive(ordered, { stones: 8_000_000 });
        expect(stonesDone.assignedRuns).toEqual({
          "stockToCity:brick": 1,
          pitToStockyardStones: 1,
        });

        // Step 1 requires stones + brick; Step 2 (roof) requires only brick
        const step1 = {
          ...ordered,
          project: {
            kind: "delivering" as const,
            site: {
              building: "warehouse" as const,
              step: 1 as const,
              arrived: {
                stones: 15_000_000,
                brick: 4_000_000,
                cutStone: 0,
                glass: 0,
                parts: 0,
              },
              onSite: {
                stones: 15_000_000,
                brick: 4_000_000,
                cutStone: 0,
                glass: 0,
                parts: 0,
              },
            },
          },
        };
        const toRoof = buildIn(step1, {
          stones: 15_000_000,
          brick: 4_000_000,
        });
        expect(toRoof.project.kind).toBe("delivering");
        // Roof requires only brick, so stockToCity:stones is dropped while brick & pit stay
        expect(toRoof.assignedRuns).toEqual({
          "stockToCity:brick": 1,
          pitToStockyardStones: 1,
        });

        // Finishing the roof clears every stockToCity:* assignment while keeping non-City runs
        const roofReady = receive(toRoof, { brick: 12_000_000 });
        const finished = buildIn(roofReady, { brick: 12_000_000 });
        expect(finished.project.kind).toBe("unordered");
        expect(finished.operational).toContain("warehouse");
        expect(finished.assignedRuns).toEqual({ pitToStockyardStones: 1 });
      });
    });

    it("clears completed single-good Research runs in receiveResearch and all Research runs on cancel/install", () => {
      withFactors(PART_3_FACTORS, () => {
        const started = startResearch(
          withPart3Ready({
            fleet: { horseWagon: 5, truck: 0, train: 0 },
          }),
          "heavyCouplings",
        );
        const price = researchPrice("heavyCouplings");
        const glassAmt = priceAmount(price, "glass");
        const partsAmt = priceAmount(price, "parts");
        expect(glassAmt).toBeGreaterThan(0);
        expect(partsAmt).toBeGreaterThan(0);

        const withAssigned: Mountain = {
          ...started,
          assignedRuns: {
            "stockToResearch:glass": 2,
            "stockToResearch:parts": 1,
            pitToStockyardStones: 1,
          },
        };

        // Finishing glass immediately clears stockToResearch:glass while keeping parts
        const glassDone = receiveResearch(withAssigned, { glass: glassAmt });
        expect(glassDone.assignedRuns).toEqual({
          "stockToResearch:parts": 1,
          pitToStockyardStones: 1,
        });

        // Cancel clears all remaining research runs
        const canceled = cancelResearch(glassDone);
        expect(canceled.assignedRuns).toEqual({ pitToStockyardStones: 1 });

        // Finishing all goods + install clears all research runs
        const allDelivered = receiveResearch(glassDone, { parts: partsAmt });
        expect(allDelivered.assignedRuns).toEqual({ pitToStockyardStones: 1 });
        const installed = installResearch({
          ...allDelivered,
          assignedRuns: {
            "stockToResearch:parts": 1,
            pitToStockyardStones: 1,
          },
        });
        expect(installed.assignedRuns).toEqual({ pitToStockyardStones: 1 });
      });
    });
  });

  describe("Dedicated + shared allocation in planTransportTransfer & allocateRunRates", () => {
    it("gives a dedicated run its full dedicated capacity alongside competing active runs", () => {
      withFactors(PART_3_FACTORS, () => {
        // 1 truck (200) dedicated to pitTopsoilToKilns, 2 wagons (36) shared across unassigned runs
        const m = withPart3Ready({
          fleet: { horseWagon: 2, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 3 },
          makers: { ...createMountain().makers, kiln: 5, saw: 5 },
          pithead: { topsoil: 1000, granite: 1000, crystal: 0 },
          mineLevels: {
            granite: {
              machines: { cart: 0, drill: 0, borer: 0, train: 0 },
              piles: { face: 0, shaft: 0, saw: 0 },
            },
          },
          assignedRuns: { pitTopsoilToKilns: 1 },
        });
        const budgets = transportRunBudgets(m);
        const transfer = planTransportTransfer(m, fleetRate(m), undefined, 0, {
          dedicatedCap: budgets.dedicatedRate,
          sharedCap: budgets.sharedRate,
          assigned: m.assignedRuns,
        });
        expect(transfer.moved.pitTopsoilToKilns).toBe(200);
        // 36 shared splits evenly across the 2 unassigned active runs (pitToStockyardStones, pitGraniteToSaws)
        expect(transfer.moved.pitToStockyardStones).toBe(18);
        expect(transfer.moved.pitGraniteToSaws).toBe(18);

        const open = runRecord(false);
        open.pitToStockyardStones = true;
        open.pitTopsoilToKilns = true;
        open.pitGraniteToSaws = true;
        const destCaps = runRecord(0);
        destCaps.pitToStockyardStones = Infinity;
        destCaps.pitTopsoilToKilns = Infinity;
        destCaps.pitGraniteToSaws = Infinity;
        const rates = allocateRunRates(
          fleetRate(m),
          open,
          destCaps,
          {
            openLvls: ["topsoil", "granite"],
            pitheadCap: { topsoil: 1000, granite: 1000, crystal: 0 },
            pitheadWeight: { topsoil: 1000, granite: 1000, crystal: 0 },
            stockCap: { stones: 0, brick: 0, cutStone: 0, glass: 0, parts: 0 },
          },
          budgets,
          m.assignedRuns,
        );
        expect(rates.runRates.pitTopsoilToKilns).toBeCloseTo(200, 6);
        expect(rates.runRates.pitToStockyardStones).toBeCloseTo(18, 6);
        expect(rates.runRates.pitGraniteToSaws).toBeCloseTo(18, 6);
      });
    });

    it("keeps idle dedicated runs (empty pithead, full destination, or onHold City) out of the shared pool", () => {
      withFactors(PART_3_FACTORS, () => {
        // Case 1: empty pithead on pitGraniteToSaws with 1 dedicated truck (200) + 1 shared wagon (18)
        const emptyPit = withPart3Ready({
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2 },
          makers: { ...createMountain().makers, saw: 2 },
          pithead: { topsoil: 500, granite: 0, crystal: 0 },
          mineLevels: {
            granite: {
              machines: { cart: 0, drill: 0, borer: 0, train: 0 },
              piles: { face: 0, shaft: 0, saw: 0 },
            },
          },
          assignedRuns: { pitGraniteToSaws: 1 },
        });
        const b1 = transportRunBudgets(emptyPit);
        const t1 = planTransportTransfer(
          emptyPit,
          fleetRate(emptyPit),
          undefined,
          0,
          {
            dedicatedCap: b1.dedicatedRate,
            sharedCap: b1.sharedRate,
            assigned: emptyPit.assignedRuns,
          },
        );
        expect(t1.moved.pitGraniteToSaws).toBe(0);
        expect(t1.moved.pitToStockyardStones).toBe(18);

        // Case 2: full kiln buffer on pitTopsoilToKilns with 1 dedicated truck (200) + 1 shared wagon (18)
        const kilnRoom = makerInputRoom(
          withPart3Ready({ makers: { ...createMountain().makers, kiln: 1 } }),
          "kiln",
          "topsoilRock",
        );
        const fullBuf = withPart3Ready({
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2 },
          makers: { ...createMountain().makers, kiln: 1 },
          pithead: { topsoil: 500, granite: 0, crystal: 0 },
          makerBuffers: {
            ...createMountain().makerBuffers,
            kiln: { topsoilRock: kilnRoom },
          },
          assignedRuns: { pitTopsoilToKilns: 1 },
        });
        const b2 = transportRunBudgets(fullBuf);
        const t2 = planTransportTransfer(
          fullBuf,
          fleetRate(fullBuf),
          undefined,
          0,
          {
            dedicatedCap: b2.dedicatedRate,
            sharedCap: b2.sharedRate,
            assigned: fullBuf.assignedRuns,
          },
        );
        expect(t2.moved.pitTopsoilToKilns).toBe(0);
        expect(t2.moved.pitToStockyardStones).toBe(18);

        // Case 3: onHold City order with 1 dedicated truck (200) + 1 shared wagon (18)
        const ordered = placeOrder({
          ...createMountain(),
          operational: ["lightTower"],
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2 },
          pithead: { topsoil: 500, granite: 0, crystal: 0 },
          stock: { ...createMountain().stock, stones: 5_000 },
          assignedRuns: { "stockToCity:stones": 1 },
        });
        const held = holdOrder(ordered);
        const b3 = transportRunBudgets(held);
        const t3 = planTransportTransfer(held, fleetRate(held), undefined, 0, {
          dedicatedCap: b3.dedicatedRate,
          sharedCap: b3.sharedRate,
          assigned: held.assignedRuns,
        });
        expect(t3.moved["stockToCity:stones"]).toBe(0);
        expect(t3.moved.pitToStockyardStones).toBe(18);
      });
    });

    it("gives shared pool to unassigned runs first, then spills leftover shared capacity to dedicated runs' residual wants", () => {
      withFactors(PART_3_FACTORS, () => {
        // 1 truck (200) dedicated to pitToStockyardStones, 1 wagon (18) unassigned.
        // Unassigned pitTopsoilToKilns only wants 6 (buffer room = 6), so 12 of shared spills to pitToStockyardStones -> 212!
        const kilnBase = withPart3Ready({
          makers: { ...createMountain().makers, kiln: 1 },
        });
        const kilnCap = makerInputRoom(kilnBase, "kiln", "topsoilRock");
        const m = withPart3Ready({
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2 },
          makers: { ...createMountain().makers, kiln: 1 },
          pithead: { topsoil: 500, granite: 0, crystal: 0 },
          makerBuffers: {
            ...createMountain().makerBuffers,
            kiln: { topsoilRock: kilnCap - 6 },
          },
          assignedRuns: { pitToStockyardStones: 1 },
        });
        const budgets = transportRunBudgets(m);
        const t = planTransportTransfer(m, fleetRate(m), undefined, 0, {
          dedicatedCap: budgets.dedicatedRate,
          sharedCap: budgets.sharedRate,
          assigned: m.assignedRuns,
        });
        expect(t.moved.pitTopsoilToKilns).toBe(6);
        expect(t.moved.pitToStockyardStones).toBe(200 + 12);

        const open = runRecord(false);
        open.pitToStockyardStones = true;
        open.pitTopsoilToKilns = true;
        const destCaps = runRecord(0);
        destCaps.pitToStockyardStones = Infinity;
        destCaps.pitTopsoilToKilns = 6;
        const rates = allocateRunRates(
          fleetRate(m),
          open,
          destCaps,
          {
            openLvls: ["topsoil"],
            pitheadCap: { topsoil: 500, granite: 0, crystal: 0 },
            pitheadWeight: { topsoil: 500, granite: 0, crystal: 0 },
            stockCap: { stones: 0, brick: 0, cutStone: 0, glass: 0, parts: 0 },
          },
          budgets,
          m.assignedRuns,
        );
        expect(rates.runRates.pitTopsoilToKilns).toBeCloseTo(6, 6);
        expect(rates.runRates.pitToStockyardStones).toBeCloseTo(212, 6);
      });
    });

    it("serves Refinery runs before shared Stone overflow even when a Truck is unassigned (#821)", () => {
      withFactors(PART_3_FACTORS, () => {
        const m = withPart3Ready({
          fleet: { horseWagon: 0, truck: 1, train: 1 },
          jobs: { ...createMountain().jobs, driving: 2 },
          makers: { ...createMountain().makers, kiln: 10 },
          pithead: { topsoil: 500, granite: 0, crystal: 0 },
          assignedRuns: { pitTopsoilToKilns: 1 },
        });
        const budgets = transportRunBudgets(m);
        const t = planTransportTransfer(m, fleetRate(m), undefined, 0, {
          dedicatedCap: budgets.dedicatedRate,
          sharedCap: budgets.sharedRate,
          assigned: m.assignedRuns,
        });
        expect(t.moved.pitTopsoilToKilns).toBe(500);
        expect(t.moved.pitToStockyardStones).toBe(0);

        const open = runRecord(false);
        open.pitToStockyardStones = true;
        open.pitTopsoilToKilns = true;
        const destCaps = runRecord(0);
        destCaps.pitToStockyardStones = Infinity;
        destCaps.pitTopsoilToKilns = Infinity;
        const rates = allocateRunRates(
          fleetRate(m),
          open,
          destCaps,
          {
            openLvls: ["topsoil"],
            pitheadCap: { topsoil: 500, granite: 0, crystal: 0 },
            pitheadWeight: { topsoil: 500, granite: 0, crystal: 0 },
            stockCap: { stones: 0, brick: 0, cutStone: 0, glass: 0, parts: 0 },
          },
          budgets,
          m.assignedRuns,
        );
        expect(rates.runRates.pitTopsoilToKilns).toBeCloseTo(500, 4);
        expect(rates.runRates.pitToStockyardStones).toBeCloseTo(0, 4);
      });
    });

    it("lets explicitly dedicated Stone draw before unassigned Refinery runs (#821)", () => {
      withFactors(PART_3_FACTORS, () => {
        // 1 Truck (200) dedicated to pitToStockyardStones, 1 Truck (200) unassigned (goes to Kilns).
        const m = withPart3Ready({
          fleet: { horseWagon: 0, truck: 2, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2 },
          makers: { ...createMountain().makers, kiln: 10 },
          pithead: { topsoil: 300, granite: 0, crystal: 0 },
          assignedRuns: { pitToStockyardStones: 1 },
        });
        const budgets = transportRunBudgets(m);
        const t = planTransportTransfer(m, fleetRate(m), undefined, 0, {
          dedicatedCap: budgets.dedicatedRate,
          sharedCap: budgets.sharedRate,
          assigned: m.assignedRuns,
        });
        expect(t.moved.pitToStockyardStones).toBe(200);
        expect(t.moved.pitTopsoilToKilns).toBe(100);

        const open = runRecord(false);
        open.pitToStockyardStones = true;
        open.pitTopsoilToKilns = true;
        const destCaps = runRecord(0);
        destCaps.pitToStockyardStones = Infinity;
        destCaps.pitTopsoilToKilns = Infinity;
        const rates = allocateRunRates(
          fleetRate(m),
          open,
          destCaps,
          {
            openLvls: ["topsoil"],
            pitheadCap: { topsoil: 300, granite: 0, crystal: 0 },
            pitheadWeight: { topsoil: 300, granite: 0, crystal: 0 },
            stockCap: { stones: 0, brick: 0, cutStone: 0, glass: 0, parts: 0 },
          },
          budgets,
          m.assignedRuns,
        );
        expect(rates.runRates.pitToStockyardStones).toBeCloseTo(200, 4);
        expect(rates.runRates.pitTopsoilToKilns).toBeCloseTo(100, 4);
      });
    });

    it("splits shared pithead proportionally when both Stone and Refinery have dedicated capacity (#821)", () => {
      withFactors(PART_3_FACTORS, () => {
        // RUN_ORDER assigns Train (800) to pitToStockyardStones and Truck (200) to pitTopsoilToKilns.
        const m = withPart3Ready({
          fleet: { horseWagon: 0, truck: 1, train: 1 },
          jobs: { ...createMountain().jobs, driving: 2 },
          makers: { ...createMountain().makers, kiln: 10 },
          pithead: { topsoil: 500, granite: 0, crystal: 0 },
          assignedRuns: { pitToStockyardStones: 1, pitTopsoilToKilns: 1 },
        });
        const budgets = transportRunBudgets(m);
        const t = planTransportTransfer(m, fleetRate(m), undefined, 0, {
          dedicatedCap: budgets.dedicatedRate,
          sharedCap: budgets.sharedRate,
          assigned: m.assignedRuns,
        });
        expect(t.moved.pitToStockyardStones + t.moved.pitTopsoilToKilns).toBe(
          500,
        );
        expect(t.moved.pitToStockyardStones).toBe(
          Math.round((500 * 500) / 700),
        );
        expect(t.moved.pitTopsoilToKilns).toBe(
          500 - t.moved.pitToStockyardStones,
        );

        const open = runRecord(false);
        open.pitToStockyardStones = true;
        open.pitTopsoilToKilns = true;
        const destCaps = runRecord(0);
        destCaps.pitToStockyardStones = Infinity;
        destCaps.pitTopsoilToKilns = Infinity;
        const rates = allocateRunRates(
          fleetRate(m),
          open,
          destCaps,
          {
            openLvls: ["topsoil"],
            pitheadCap: { topsoil: 500, granite: 0, crystal: 0 },
            pitheadWeight: { topsoil: 500, granite: 0, crystal: 0 },
            stockCap: { stones: 0, brick: 0, cutStone: 0, glass: 0, parts: 0 },
          },
          budgets,
          m.assignedRuns,
        );
        expect(rates.runRates.pitToStockyardStones).toBeCloseTo(
          (500 * 500) / 700,
          4,
        );
        expect(rates.runRates.pitTopsoilToKilns).toBeCloseTo(
          (500 * 200) / 700,
          4,
        );
      });
    });
  });

  describe("Review Focus #1 guards in src/slice2-flow.ts", () => {
    it("never credits an idle non-City dedicated truck to cityCarry in slice2OrderRates", () => {
      withFactors(PART_3_FACTORS, () => {
        const ordered = placeOrder({
          ...createMountain(),
          operational: ["lightTower"],
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2, building: 10 },
          makers: { ...createMountain().makers, saw: 2 },
          mineLevels: {
            granite: {
              machines: { cart: 0, drill: 0, borer: 0, train: 0 },
              piles: { face: 0, shaft: 0, saw: 0 },
            },
          },
          stock: { ...createMountain().stock, stones: 50_000, brick: 50_000 },
          assignedRuns: { pitGraniteToSaws: 1 },
        });
        const rates = slice2OrderRates(ordered);
        // Only the 18/s unassigned wagon is available for City + Stones; the 200/s truck sits idle on pitGraniteToSaws (0 granite)
        expect(rates.cityCarry).toBeLessThanOrEqual(18 + 1e-6);
      });
    });

    it("never inflates cityCarry or shortens City ETA with an idle dedicated City truck whose good has no source", () => {
      withFactors(PART_3_FACTORS, () => {
        // Part 1 order path: Warehouse step 0 needs stones + brick; brick has 0 stock and 0 income.
        // Truck (200/s) is dedicated to stockToCity:brick; 1 Horse Wagon (18/s) is unassigned.
        const part1Order = placeOrder({
          ...createMountain(),
          operational: ["lightTower"],
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2, building: 10 },
          stock: { ...createMountain().stock, stones: 50_000, brick: 0 },
          assignedRuns: { "stockToCity:brick": 1 },
        });
        const r1 = slice2OrderRates(part1Order);
        expect(r1.cityCarry).toBeLessThanOrEqual(18 + 1e-6);
        const lim1 = orderLimit(part1Order, r1.income, r1.cityCarry);
        expect(lim1.kind).toBe("delivering");
        const live1 = accrue({
          mountain: part1Order,
          from: 0,
          to: 1_000,
          pay: 1,
          live: true,
        }).mountain;
        expect(live1.project.kind).toBe("delivering");
        if (lim1.kind === "delivering" && live1.project.kind === "delivering") {
          expect(live1.project.site.arrived.stones).toBe(18);
          expect(live1.project.site.arrived.brick).toBe(0);
          expect(lim1.perSecond).toBeLessThanOrEqual(18 + 1e-6);
        }

        // Part 2 order path: Rail Depot needs cutStone + glass + parts; parts has 0 stock and 0 output.
        // partsPress triggers steadyPart2Solve while wanting 0 glass, leaving the 18/s wagon free for glass.
        const part2Order = placeOrder({
          ...createMountain(),
          operational: ["lightTower", "warehouse", "foundry", "researchLab"],
          makers: { ...createMountain().makers, partsPress: 1 },
          fleet: { horseWagon: 1, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2, building: 10 },
          stock: {
            ...createMountain().stock,
            cutStone: 0,
            glass: 50_000,
            parts: 0,
          },
          assignedRuns: { "stockToCity:parts": 1 },
        });
        const r2 = slice2OrderRates(part2Order);
        expect(r2.cityCarry).toBeLessThanOrEqual(18 + 1e-6);
        const lim2 = orderLimit(part2Order, r2.income, r2.cityCarry);
        expect(lim2.kind).toBe("delivering");
        const live2 = accrue({
          mountain: part2Order,
          from: 0,
          to: 1_000,
          pay: 1,
          live: true,
        }).mountain;
        expect(live2.project.kind).toBe("delivering");
        if (lim2.kind === "delivering" && live2.project.kind === "delivering") {
          expect(live2.project.site.arrived.glass).toBe(18);
          expect(live2.project.site.arrived.parts).toBe(0);
          expect(lim2.perSecond).toBeLessThanOrEqual(18 + 1e-6);
        }
      });
    });

    it("never spills a dedicated kiln truck's unused capacity into pitToStockyardStones on a 1-second stretch", () => {
      withFactors(PART_3_FACTORS, () => {
        const base = withPart3Ready({
          makers: { ...createMountain().makers, kiln: 1 },
        });
        const kilnCap = makerInputRoom(base, "kiln", "topsoilRock");
        // Kiln buffer has room for 25 rock (not at ceiling so destCap=Infinity -> runRates.pitTopsoilToKilns = 200),
        // 1 dedicated truck (200) on pitTopsoilToKilns, 0 shared vehicles.
        const m = withPart3Ready({
          fleet: { horseWagon: 0, truck: 1, train: 0 },
          jobs: { ...createMountain().jobs, driving: 1, kilns: 1 },
          makers: { ...createMountain().makers, kiln: 1 },
          pithead: { topsoil: 1_000, granite: 0, crystal: 0 },
          makerBuffers: {
            ...createMountain().makerBuffers,
            kiln: { topsoilRock: kilnCap - 25 },
          },
          assignedRuns: { pitTopsoilToKilns: 1 },
        });
        const live = accrue({
          mountain: m,
          from: 0,
          to: 1_000,
          pay: 1,
          live: true,
        });
        const away = stretchSlice2(m, { from: 0, end: 1_000 }, 1, false);
        expect(live.mountain.stock.stones).toBe(m.stock.stones);
        expect(away.gained.stones ?? 0).toBe(0);
        expect(away.mountain.stock.stones).toBe(m.stock.stones);
      });
    });
  });

  describe("Fast-check invariants (conservation, buy-monotonicity, no-lock)", () => {
    function totalInventory(m: Mountain): number {
      let sum = 0;
      for (const l of openLevels(m)) {
        sum += m.pithead[l];
      }
      for (const g of GOOD_IDS) {
        sum += m.stock[g];
      }
      for (const id of MAKER_IDS) {
        for (const amt of Object.values(m.makerBuffers[id])) {
          sum += amt;
        }
      }
      sum += m.factoryOutput.parts;
      if (m.project.kind !== "unordered") {
        for (const g of GOOD_IDS) {
          sum += m.project.site.onSite[g];
        }
      }
      if (m.research.active !== undefined) {
        for (const g of GOOD_IDS) {
          sum += m.research.active.arrived[g];
        }
      }
      return sum;
    }

    it("conserves every rock and good unit across planTransportTransfer + applyTransportTransfer with random assignedRuns", () => {
      const candidateRuns: readonly RunId[] = [
        "pitToStockyardStones",
        "pitTopsoilToKilns",
        "pitGraniteToSaws",
        "stockToFactoryBrick",
        "stockToCity:stones",
        "stockToResearch:glass",
      ];
      withFactors(PART_3_FACTORS, () => {
        fc.assert(
          fc.property(
            fc.integer({ min: 1, max: 6 }),
            fc.integer({ min: 0, max: 6 }),
            fc.integer({ min: 0, max: 3 }),
            fc.integer({ min: 0, max: 15 }),
            fc.integer({ min: 0, max: 500 }),
            fc.integer({ min: 0, max: 500 }),
            fc.integer({ min: 0, max: 500 }),
            fc.integer({ min: 0, max: 500 }),
            fc.integer({ min: 0, max: 500 }),
            fc.array(fc.integer({ min: 0, max: 4 }), {
              minLength: candidateRuns.length,
              maxLength: candidateRuns.length,
            }),
            (
              wagons,
              trucks,
              trains,
              driving,
              topPit,
              granPit,
              stones,
              brick,
              glass,
              rawAssign,
            ) => {
              let m = withPart3Ready({
                fleet: { horseWagon: wagons, truck: trucks, train: trains },
                jobs: { ...createMountain().jobs, driving },
                makers: {
                  kiln: 2,
                  saw: 2,
                  glassworks: 0,
                  partsPress: 1,
                  precisionAssembly: 0,
                },
                pithead: { topsoil: topPit, granite: granPit, crystal: 0 },
                mineLevels: {
                  granite: {
                    machines: { cart: 0, drill: 0, borer: 0, train: 0 },
                    piles: { face: 0, shaft: 0, saw: 0 },
                  },
                },
                stock: {
                  stones,
                  brick,
                  cutStone: 0,
                  glass,
                  parts: 0,
                },
              });
              // Give an open City order (railDepot operational? Use warehouse on fresh operational) and active research
              m = startResearch(m, "heavyCouplings");
              m = placeOrder({ ...m, operational: ["lightTower"] });
              // Restore operational so factory & trains remain valid while warehouse order is active
              m = { ...m, operational: [...ALL_PART_3_BUILDINGS] };

              let budget = fleetSize(m);
              const assigned: Partial<Record<RunId, number>> = {};
              for (const [i, run] of candidateRuns.entries()) {
                const take = Math.min(budget, rawAssign[i] ?? 0);
                if (take > 0) {
                  assigned[run] = take;
                  budget -= take;
                }
              }
              m = { ...m, assignedRuns: assigned };

              const before = totalInventory(m);
              const budgets = transportRunBudgets(m);
              const transfer = planTransportTransfer(
                m,
                fleetRate(m),
                undefined,
                0,
                {
                  dedicatedCap: budgets.dedicatedRate,
                  sharedCap: budgets.sharedRate,
                  assigned: m.assignedRuns,
                },
              );
              const applied = applyTransportTransfer(m, transfer, 0);
              const after = totalInventory(applied.mountain);
              expect(after).toBe(before);
              expect(
                assignedVehicleTotal(applied.mountain.assignedRuns),
              ).toBeLessThanOrEqual(fleetSize(applied.mountain));
            },
          ),
          { numRuns: 150 },
        );
      });
    });

    it("never lowers slice2GrossRockRate when buying and staffing a vehicle under arbitrary assignedRuns", () => {
      const pitRuns: readonly RunId[] = [
        "pitToStockyardStones",
        "pitTopsoilToKilns",
        "pitGraniteToSaws",
      ];
      withFactors(PART_3_FACTORS, () => {
        fc.assert(
          fc.property(
            fc.integer({ min: 1, max: 8 }),
            fc.integer({ min: 0, max: 8 }),
            fc.integer({ min: 0, max: 4 }),
            fc.integer({ min: 0, max: 20 }),
            fc.array(fc.integer({ min: 0, max: 4 }), {
              minLength: pitRuns.length,
              maxLength: pitRuns.length,
            }),
            fc.constantFrom(
              "horseWagon" as const,
              "truck" as const,
              "train" as const,
            ),
            fc.constantFrom(0, 1),
            (
              wagons,
              trucks,
              trains,
              driving,
              rawAssign,
              buyKind,
              addDriver,
            ) => {
              let budget = wagons + trucks + trains;
              const assigned: Partial<Record<RunId, number>> = {};
              for (const [i, run] of pitRuns.entries()) {
                const take = Math.min(budget, rawAssign[i] ?? 0);
                if (take > 0) {
                  assigned[run] = take;
                  budget -= take;
                }
              }
              const before = withPart3Ready({
                owned: {
                  ...createMountain().owned,
                  helper: 50,
                  cart: 6,
                  drill: 4,
                  hoist: 4,
                },
                cages: {
                  assigned: { topsoil: 2, granite: 2, crystal: 0 },
                  trips: {},
                },
                mineLevels: {
                  granite: {
                    machines: { cart: 3, drill: 2, borer: 0, train: 0 },
                    piles: { face: 0, shaft: 0, saw: 0 },
                  },
                },
                makers: { ...createMountain().makers, kiln: 2, saw: 2 },
                fleet: { horseWagon: wagons, truck: trucks, train: trains },
                jobs: {
                  ...createMountain().jobs,
                  drilling: 4,
                  haulage: 4,
                  graniteDrilling: 4,
                  graniteHaulage: 4,
                  hoisting: 4,
                  kilns: 2,
                  saws: 2,
                  driving,
                },
                assignedRuns: assigned,
              });
              const after: Mountain = {
                ...before,
                fleet: {
                  ...before.fleet,
                  [buyKind]: before.fleet[buyKind] + 1,
                },
                jobs: {
                  ...before.jobs,
                  driving: before.jobs.driving + addDriver,
                },
              };
              expect(slice2GrossRockRate(after)).toBeGreaterThanOrEqual(
                slice2GrossRockRate(before) - 1e-6,
              );
              expect(fleetRate(after)).toBeGreaterThanOrEqual(
                fleetRate(before),
              );
            },
          ),
          { numRuns: 150 },
        );
      });
    });

    it("never locks the player out of Stones even when every vehicle is dedicated elsewhere", () => {
      withFactors(PART_3_FACTORS, () => {
        const locked = withPart3Ready({
          fleet: { horseWagon: 2, truck: 0, train: 0 },
          jobs: { ...createMountain().jobs, driving: 2, kilns: 1 },
          makers: { ...createMountain().makers, kiln: 1 },
          pithead: { topsoil: 200, granite: 0, crystal: 0 },
          stock: { ...createMountain().stock, stones: 0 },
          assignedRuns: { pitTopsoilToKilns: 2 },
        });
        const blocked = accrue({
          mountain: locked,
          from: 0,
          to: 1_000,
          pay: 1,
          live: true,
        });
        expect(blocked.mountain.stock.stones).toBe(0);

        // Unassigning is free (0 stock required) and immediately restores Stone income
        const freed = unassignRunVehicles(locked, "pitTopsoilToKilns", 1);
        expect(freed.stock).toEqual(locked.stock);
        const resumed = accrue({
          mountain: freed,
          from: 0,
          to: 1_000,
          pay: 1,
          live: true,
        });
        expect(resumed.mountain.stock.stones).toBeGreaterThan(0);
      });
    });

    it("matches live Option A pithead priority in offline stretches when pitToStockyardStones combines dedicated and shared capacity", () => {
      withFactors(PART_3_FACTORS, () => {
        const kilnBase = withPart3Ready({
          fleet: { horseWagon: 10, truck: 0, train: 0 },
          makers: { ...createMountain().makers, kiln: 2 },
          jobs: { ...createMountain().jobs, driving: 10, kilns: 2 },
          pithead: { topsoil: 50, granite: 0, crystal: 0 },
        });
        const kilnRoom = makerInputRoom(kilnBase, "kiln", "topsoilRock");
        const mSharedKilns: Mountain = {
          ...kilnBase,
          makerBuffers: {
            ...kilnBase.makerBuffers,
            kiln: { topsoilRock: kilnRoom - 48 },
          },
          assignedRuns: { pitToStockyardStones: 1 },
        };

        const live1 = accrueSlice2Live(mSharedKilns, 0, 1_000, 1);
        const away1 = accrueSlice2Stretches(mSharedKilns, 0, 1_000, 1);
        expect(live1.gained.stones).toBe(18);
        expect(away1.gained.stones).toBe(18);
        expect(live1.gained.brick).toBe(24);
        expect(away1.gained.brick).toBe(24);
        expect(away1.mountain.pithead.topsoil).toBe(
          live1.mountain.pithead.topsoil,
        );
        expect(away1.mountain.makerBuffers.kiln.topsoilRock).toBe(
          live1.mountain.makerBuffers.kiln.topsoilRock,
        );

        // Both dedicated (18/s each) + remaining 144/s shared: 18 dedicated stone, 32 to kilns, 0 pithead left
        const mBothDed: Mountain = {
          ...mSharedKilns,
          assignedRuns: {
            pitToStockyardStones: 1,
            pitTopsoilToKilns: 1,
          },
        };
        const live2 = accrueSlice2Live(mBothDed, 0, 1_000, 1);
        const away2 = accrueSlice2Stretches(mBothDed, 0, 1_000, 1);
        expect(live2.gained.stones).toBe(18);
        expect(away2.gained.stones).toBe(18);
        expect(away2.mountain.pithead.topsoil).toBe(0);
        expect(away2.mountain.makerBuffers.kiln.topsoilRock).toBe(
          live2.mountain.makerBuffers.kiln.topsoilRock,
        );

        // Scarce pithead (20) with both dedicated (18/s each): splits 10/10 proportionally on both live and offline
        const mScarce: Mountain = {
          ...mBothDed,
          pithead: { topsoil: 20, granite: 0, crystal: 0 },
        };
        const live3 = accrueSlice2Live(mScarce, 0, 1_000, 1);
        const away3 = accrueSlice2Stretches(mScarce, 0, 1_000, 1);
        expect(live3.gained.stones).toBe(10);
        expect(away3.gained.stones).toBe(10);
        expect(away3.mountain.makerBuffers.kiln.topsoilRock).toBe(
          live3.mountain.makerBuffers.kiln.topsoilRock,
        );
      });
    });
  });

  describe("Economy actions (assignRunVehicle / unassignRunVehicle / Train) & field log", () => {
    it("hides Part 3 actions while Part 3 switch is off while still allowing unassignRunVehicle (no lock)", () => {
      const m = withPart3Ready({
        fleet: { horseWagon: 2, truck: 1, train: 0 },
        makers: { ...createMountain().makers, kiln: 1 },
        assignedRuns: { pitTopsoilToKilns: 1 },
      });
      withFactors(PART_2_ONLY_FACTORS, () => {
        const actions = listActions(m, 0);
        expect(
          actions.some(
            (a) =>
              a.kind === "assignRunVehicle" ||
              a.kind === "unassignRunVehicle" ||
              (a.kind === "buyVehicle" && a.id === "train"),
          ),
        ).toBe(false);

        const refused = applyMove(
          m,
          { kind: "assignRunVehicle", run: "pitToStockyardStones", count: 1 },
          0,
        );
        expect(refused.kind).toBe("refused");

        const freed = applyMove(
          m,
          { kind: "unassignRunVehicle", run: "pitTopsoilToKilns", count: 1 },
          0,
        );
        expect(freed.kind).toBe("applied");
        if (freed.kind === "applied") {
          expect(freed.mountain.assignedRuns).toEqual({});
          expect(freed.events).toEqual([
            { kind: "runUnassigned", run: "pitTopsoilToKilns", count: 0 },
          ]);
          expect(freed.events.map(fieldEntry)).toEqual([
            {
              code: "transport.unassign",
              data: { id: "pitTopsoilToKilns", count: 0 },
            },
          ]);
        }
      });
    });

    it("lists, applies, prices, values, and logs assignRunVehicle / unassignRunVehicle and buyVehicle(train) when Part 3 is on", () => {
      withFactors(PART_3_FACTORS, () => {
        const m = withPart3Ready({
          owned: {
            ...createMountain().owned,
            helper: 40,
            cart: 4,
            drill: 4,
            hoist: 4,
          },
          cages: {
            assigned: { topsoil: 2, granite: 2, crystal: 0 },
            trips: {},
          },
          mineLevels: {
            granite: {
              machines: { cart: 2, drill: 2, borer: 0, train: 0 },
              piles: { face: 0, shaft: 0, saw: 0 },
            },
          },
          makers: { ...createMountain().makers, kiln: 2, saw: 2 },
          fleet: { horseWagon: 2, truck: 1, train: 0 },
          jobs: {
            ...createMountain().jobs,
            drilling: 4,
            haulage: 4,
            graniteDrilling: 4,
            graniteHaulage: 4,
            hoisting: 4,
            kilns: 2,
            saws: 2,
            driving: 3,
          },
          stock: {
            ...createMountain().stock,
            stones: 5_000_000,
            cutStone: 5_000_000,
            glass: 2_000_000,
          },
          assignedRuns: { pitTopsoilToKilns: 1 },
        });

        const actions = listActions(m, 0);
        const assignMoves = actions.filter(
          (a) => a.kind === "assignRunVehicle",
        );
        const unassignMoves = actions.filter(
          (a) => a.kind === "unassignRunVehicle",
        );
        expect(assignMoves).toEqual([
          { kind: "assignRunVehicle", run: "pitToStockyardStones", count: 1 },
          { kind: "assignRunVehicle", run: "pitTopsoilToKilns", count: 1 },
          { kind: "assignRunVehicle", run: "pitGraniteToSaws", count: 1 },
        ]);
        expect(unassignMoves).toEqual([
          { kind: "unassignRunVehicle", run: "pitTopsoilToKilns", count: 1 },
        ]);

        const assignAct = {
          kind: "assignRunVehicle" as const,
          run: "pitToStockyardStones" as const,
          count: 1,
        };
        const unassignAct = {
          kind: "unassignRunVehicle" as const,
          run: "pitTopsoilToKilns" as const,
          count: 1,
        };
        expect(actionPrice(m, assignAct)).toEqual([]);
        expect(actionPrice(m, unassignAct)).toEqual([]);
        const liveCtx = { liveSeconds: 1, awaySeconds: 0 };
        expect(valueOf(m, assignAct, 3600, liveCtx, 0)).toEqual({
          gainPerSec: 0,
          cost: 0,
          paybackSec: Infinity,
        });
        expect(valueOf(m, unassignAct, 3600, liveCtx, 0)).toEqual({
          gainPerSec: 0,
          cost: 0,
          paybackSec: Infinity,
        });

        const applied = applyMove(m, assignAct, 0);
        expect(applied.kind).toBe("applied");
        if (applied.kind === "applied") {
          expect(applied.spent).toEqual({
            stones: 0,
            brick: 0,
            cutStone: 0,
            glass: 0,
            parts: 0,
          });
          expect(applied.gained).toEqual({
            stones: 0,
            brick: 0,
            cutStone: 0,
            glass: 0,
            parts: 0,
          });
          expect(applied.events).toEqual([
            { kind: "runAssigned", run: "pitToStockyardStones", count: 1 },
          ]);
          expect(applied.events.map(fieldEntry)).toEqual([
            {
              code: "transport.assign",
              data: { id: "pitToStockyardStones", count: 1 },
            },
          ]);
        }

        // Train buy action listed, 2-good price, finite payback when transport bottlenecks
        // with both cutStone and glass in steady production.
        const buyTrain = { kind: "buyVehicle" as const, id: "train" as const };
        expect(actions).toContainEqual(buyTrain);
        expect(actionPrice(m, buyTrain)).toEqual([
          { good: "cutStone", amount: 400_000 },
          { good: "glass", amount: 100_000 },
        ]);
        const withGlassLine: Mountain = {
          ...m,
          owned: { ...m.owned, helper: 60, hoist: 6 },
          cages: {
            assigned: { topsoil: 2, granite: 2, crystal: 2 },
            trips: {},
          },
          mineLevels: {
            ...m.mineLevels,
            crystal: {
              machines: { cart: 2, drill: 2, borer: 0, train: 0 },
              piles: { face: 0, shaft: 0, saw: 0 },
            },
          },
          makers: { ...m.makers, glassworks: 2 },
          jobs: {
            ...m.jobs,
            hoisting: 6,
            crystalDrilling: 4,
            crystalHaulage: 4,
            glassworks: 2,
          },
        };
        const trainVal = valueOf(withGlassLine, buyTrain, 3600, liveCtx, 0);
        expect(Number.isFinite(trainVal.paybackSec)).toBe(true);
        expect(trainVal.gainPerSec).toBeGreaterThan(0);
      });
    });
  });
});
