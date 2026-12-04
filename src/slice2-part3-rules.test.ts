import { describe, expect, it } from "vitest";
import { buildingsInPlay, nextBuilding, buildingById } from "./city";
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
  BY_LOAD,
  buyVehicle,
  drivenFleet,
  fleetRate,
  vehicleCarries,
  vehicleOpen,
  vehiclePrice,
  vehiclePriceQuote,
  vehicleRecord,
  VEHICLES,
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
});
