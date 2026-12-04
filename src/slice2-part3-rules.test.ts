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
import { withFactors } from "./economy/factors";
import { createMountain, type Mountain } from "./mountain";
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
import { priceAmount } from "./stock";
import {
  BY_LOAD,
  RUN_ORDER,
  assignRunVehicles,
  assignedVehicleTotal,
  buyVehicle,
  drivenFleet,
  fleetRate,
  transportRunBudgets,
  unassignRunVehicles,
  unassignedVehicles,
  vehicleCarries,
  vehicleOpen,
  vehiclePrice,
  vehiclePriceQuote,
  vehicleRecord,
  VEHICLES,
  type AssignedRuns,
  type RunId,
} from "./transport";

const PART_3_FACTORS = {
  ...PLAY_FACTORS,
  [SLICE_2_PART_3_OFF]: 0,
};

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
    it("is off in live play and turns on only when Part 2 and Part 3 are on", () => {
      withFactors(PLAY_FACTORS, () => {
        expect(slice2Part3On()).toBe(false);
      });
      withFactors(PART_3_FACTORS, () => {
        expect(slice2Part3On()).toBe(true);
      });
      withFactors(
        {
          ...PART_3_FACTORS,
          [SLICE_2_PART_2_OFF]: 1,
        },
        () => {
          expect(slice2Part3On()).toBe(false);
        },
      );
    });
  });

  describe("Building 5: The Rail Depot", () => {
    it("stays hidden while Part 3 is off in play", () => {
      withFactors(PLAY_FACTORS, () => {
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
    it("stays closed and unbuyable while Part 3 is off in play", () => {
      withFactors(PLAY_FACTORS, () => {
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

    it("opens once The Rail Depot is operational, prices in cutStone + glass, and carries 800/s", () => {
      withFactors(PART_3_FACTORS, () => {
        const beforeDepot = {
          ...createMountain(),
          operational: [...ALL_PART_2_BUILDINGS],
        };
        expect(vehicleOpen(beforeDepot, "train")).toBe(false);

        const ready = withPart3Ready();
        expect(vehicleOpen(ready, "train")).toBe(true);
        expect(vehiclePrice(ready, "train")).toEqual([
          { good: "cutStone", amount: 2_000_000 },
          { good: "glass", amount: 500_000 },
        ]);

        const oneOwned = withPart3Ready({
          fleet: { ...vehicleRecord(0), horseWagon: 1, train: 1 },
        });
        expect(vehiclePrice(oneOwned, "train")).toEqual([
          { good: "cutStone", amount: Math.ceil(2_000_000 * 1.18) },
          { good: "glass", amount: Math.ceil(500_000 * 1.18) },
        ]);

        const trainRow = VEHICLES.find((v) => v.id === "train");
        expect(trainRow).toBeDefined();
        expect(vehicleCarries(trainRow!)).toBe(800);

        withFactors(
          {
            ...PART_3_FACTORS,
            "price.train": 2,
            "vehicle.train.growth": 1.5,
            "vehicle.train.carries": 0.5,
          },
          () => {
            expect(vehiclePrice(ready, "train")).toEqual([
              { good: "cutStone", amount: 4_000_000 },
              { good: "glass", amount: 1_000_000 },
            ]);
            expect(vehiclePrice(oneOwned, "train")).toEqual([
              {
                good: "cutStone",
                amount: Math.ceil(Number((4_000_000 * (1.18 * 1.5)).toPrecision(12))),
              },
              {
                good: "glass",
                amount: Math.ceil(Number((1_000_000 * (1.18 * 1.5)).toPrecision(12))),
              },
            ]);
            expect(vehicleCarries(trainRow!)).toBe(400);
          },
        );

        const glassLimited = withPart3Ready({
          stock: {
            ...createMountain().stock,
            cutStone: 50_000_000,
            glass: 1_100_000,
          },
        });
        const quote = vehiclePriceQuote(glassLimited, "train", "max");
        expect(quote.count).toBe(2);
        expect(quote.price).toEqual([
          { good: "cutStone", amount: 2_000_000 + Math.ceil(2_000_000 * 1.18) },
          { good: "glass", amount: 500_000 + Math.ceil(500_000 * 1.18) },
        ]);

        const bought = buyVehicle(glassLimited, "train");
        expect(bought.fleet.train).toBe(1);
        expect(bought.stock.cutStone).toBe(50_000_000 - 2_000_000);
        expect(bought.stock.glass).toBe(1_100_000 - 500_000);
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

    it("ignores un-drawn vehicles cleanly in roadVehicles until Train art lands (#784)", () => {
      expect(
        roadVehicles({ horseWagon: 1, truck: 1, train: 2 }, 3),
      ).toEqual(["truck", "horseWagon"]);
    });
  });

  describe("Manual transport assignment mutators", () => {
    it("refuses assignRunVehicles when Part 3 is off, run is closed, count invalid, or none free", () => {
      const base = withPart3Ready({
        fleet: { horseWagon: 2, truck: 1, train: 0 },
        jobs: { ...createMountain().jobs, driving: 1 },
      });
      withFactors(PLAY_FACTORS, () => {
        expect(assignRunVehicles(base, "pitToStockyardStones", 1)).toBe(base);
      });
      withFactors(PART_3_FACTORS, () => {
        // pitTopsoilToKilns is closed when no kilns are owned
        expect(assignRunVehicles(base, "pitTopsoilToKilns", 1)).toBe(base);
        expect(assignRunVehicles(base, "pitToStockyardStones", 0)).toBe(base);
        expect(assignRunVehicles(base, "pitToStockyardStones", -2)).toBe(base);
        expect(assignRunVehicles(base, "pitToStockyardStones", Number.NaN)).toBe(
          base,
        );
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
      withFactors(PLAY_FACTORS, () => {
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
    it("ignores assignedRuns while Part 3 is off in play", () => {
      withFactors(PLAY_FACTORS, () => {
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
        expect(bc.dedicatedRate.pitToStockyardStones).toBeCloseTo(1000 * 1.4, 9);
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
            fc.constantFrom("horseWagon" as const, "truck" as const, "train" as const),
            fc.constantFrom(0, 1),
            (wagons, trucks, trains, driving, rawAssign, buyKind, addDriver) => {
              const totalVeh = wagons + trucks + trains;
              let budget = totalVeh;
              const assigned: Partial<Record<RunId, number>> = {};
              for (let i = 0; i < subsetRuns.length; i += 1) {
                const take = Math.min(budget, rawAssign[i] ?? 0);
                if (take > 0) {
                  assigned[subsetRuns[i]!] = take;
                  budget -= take;
                }
              }
              const openMap = Object.fromEntries(
                RUN_ORDER.map((id) => [id, subsetRuns.includes(id)]),
              ) as Record<RunId, boolean>;
              const beforeM: Mountain = withPart3Ready({
                fleet: { horseWagon: wagons, truck: trucks, train: trains },
                jobs: { ...createMountain().jobs, driving },
                assignedRuns: assigned as AssignedRuns,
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
              expect(after.sharedRate).toBeGreaterThanOrEqual(before.sharedRate);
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
});
