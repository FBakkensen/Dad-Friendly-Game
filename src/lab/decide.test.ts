import { describe, expect, it } from "vitest";
import { listActions, type Action } from "../economy/actions";
import { withFactors } from "../economy/factors";
import { promoteCost } from "../engineers";
import { createMountain, type Mountain } from "../mountain";
import {
  LEVEL_MACHINE_IDS,
  NO_GRANITE_PILES,
  NO_LEVEL_MACHINES,
} from "../mine-levels";
import { PLAY_FACTORS } from "../part-switch";
import { priceTotal, stonesPrice } from "../stock";
import { NO_UPGRADES } from "../upgrades";
import { NONE_OWNED, patched } from "../test-fixtures";
import { actionPrice, actionsOnTable, sticker } from "./decide";

const ada = {
  name: "Ada",
  rank: 0,
  trips: 0,
  post: "borer",
} as const;

describe("the spends the lab weighs", () => {
  it("includes every good-costing spend and excludes free taps and zero-price spends", () => {
    const mountain = {
      ...createMountain(),
      // Five carts open Loading crews (#250).
      owned: { ...createMountain().owned, helper: 4, cart: 5 },
      stock: { ...createMountain().stock, stones: 3_000_000 },
      engineers: [{ name: "Ada", rank: 0, trips: 0, post: "camp" } as const],
    };
    const all = listActions(mountain, 0);
    const allKinds = new Set(all.map((action) => action.kind));
    expect(allKinds).toContain("station");
    expect(allKinds).toContain("buyUpgrade");

    const weighed = actionsOnTable(mountain, 0);
    const weighedKinds = new Set(weighed.map((action) => action.kind));
    expect(weighedKinds).toContain("buyTier");
    expect(weighedKinds).toContain("buyUpgrade");
    expect(weighedKinds).toContain("buyVehicle");
    expect(weighedKinds).not.toContain("station");
    expect(weighedKinds).not.toContain("placeWorker");
    expect(weighedKinds).not.toContain("freeWorker");
    expect(weighedKinds).not.toContain("placeOrder");
    expect(
      weighed.every((action) => priceTotal(actionPrice(mountain, action)) > 0),
    ).toBe(true);
  });

  it("includes vehicles, makers, stockyard, shafts, deeper machines, and research on actionsOnTable", () => {
    withFactors(PLAY_FACTORS, () => {
      const lit: Mountain = {
        ...createMountain(),
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        mineLevels: {
          granite: {
            machines: { ...NO_LEVEL_MACHINES },
            piles: { ...NO_GRANITE_PILES },
          },
        },
      };
      const weighed = actionsOnTable(lit, 0);
      const kinds = new Set(weighed.map((action) => action.kind));
      expect(kinds).toContain("buyTier");
      expect(kinds).toContain("buyVehicle");
      expect(kinds).toContain("buyMaker");
      expect(kinds).toContain("expandStockyard");
      expect(kinds).toContain("sinkShaft");
      expect(kinds).toContain("buyGraniteMachine");
      expect(kinds).toContain("startResearch");
      // Free moves stay off the spend table.
      expect(kinds).not.toContain("placeWorker");
      expect(kinds).not.toContain("freeWorker");
      expect(kinds).not.toContain("assignHoist");
      expect(kinds).not.toContain("unassignHoist");
      expect(kinds).not.toContain("placeOrder");
      expect(kinds).not.toContain("holdOrder");
      expect(kinds).not.toContain("resumeOrder");
      expect(kinds).not.toContain("cancelResearch");
      expect(kinds).not.toContain("installResearch");
    });
  });

  it("returns full multi-good prices in actionPrice and [] for free moves", () => {
    withFactors(PLAY_FACTORS, () => {
      const m: Mountain = {
        ...createMountain(),
        operational: ["lightTower", "warehouse", "foundry", "researchLab"],
        mineLevels: {
          granite: {
            machines: { ...NO_LEVEL_MACHINES },
            piles: { ...NO_GRANITE_PILES },
          },
        },
      };
      expect(actionPrice(m, { kind: "expandStockyard" })).toEqual([
        { good: "brick", amount: 150_000 },
      ]);
      expect(actionPrice(m, { kind: "sinkShaft", level: "crystal" })).toEqual([
        { good: "brick", amount: 1_500_000 },
        { good: "cutStone", amount: 1_000_000 },
      ]);
      expect(
        actionPrice(m, { kind: "startResearch", id: "ironRails" }),
      ).toEqual([
        { good: "parts", amount: 250_000 },
        { good: "brick", amount: 12_000_000 },
      ]);
      expect(
        priceTotal(
          actionPrice(m, {
            kind: "buyGraniteMachine",
            id: LEVEL_MACHINE_IDS[0],
            count: 1,
          }),
        ),
      ).toBeGreaterThan(0);
      expect(
        actionPrice(m, { kind: "buyUpgrade", id: "boots", price: [] }),
      ).toEqual([{ good: "stones", amount: 1_625_000 }]);
      expect(
        actionPrice(
          { ...m, upgrades: { ...m.upgrades, boots: 1 } },
          { kind: "buyUpgrade", id: "boots", price: [] },
        ),
      ).toEqual([]);
      expect(
        priceTotal(actionPrice(m, { kind: "promote", price: [] })),
      ).toBeGreaterThan(0);
      const freeMoves: readonly Action[] = [
        { kind: "placeOrder" },
        { kind: "holdOrder" },
        { kind: "resumeOrder" },
        { kind: "placeWorker", job: "drilling", count: 1 },
        { kind: "freeWorker", job: "drilling", count: 1 },
        { kind: "assignHoist", level: "granite", count: 1 },
        { kind: "unassignHoist", level: "granite", count: 1 },
        { kind: "cancelResearch" },
        { kind: "installResearch" },
        { kind: "station", index: 0, post: "camp" },
      ];
      for (const action of freeMoves) {
        expect(actionPrice(m, action)).toEqual([]);
      }
    });
  });
});

describe("sticker", () => {
  it("prices every move, and a free one at 0", () => {
    const mountain = patched(
      {
        ...createMountain(),
        stock: { ...createMountain().stock, stones: 100 },
      },
      { owned: { ...NONE_OWNED, helper: 1, borer: 1 }, engineers: [ada] },
    );
    expect(
      sticker(mountain, { kind: "buyTier", id: "helper" }),
    ).toBeGreaterThan(0);
    expect(
      sticker(mountain, {
        kind: "buyUpgrade",
        id: "boots",
        price: stonesPrice(0),
      }),
    ).toBeGreaterThan(0);
    expect(
      sticker(
        { ...mountain, upgrades: { ...NO_UPGRADES, boots: 1 } },
        { kind: "buyUpgrade", id: "boots", price: stonesPrice(0) },
      ),
    ).toBe(Number.POSITIVE_INFINITY);
    expect(sticker(mountain, { kind: "promote", price: stonesPrice(0) })).toBe(
      promoteCost(mountain),
    );
    expect(sticker(mountain, { kind: "station", index: 0, post: "camp" })).toBe(
      0,
    );
    // A fresh mine's moves (#654): a wagon and a kiln have their price, an
    // order is free, and the stockyard is paid in brick.
    expect(
      sticker(
        { ...mountain, fleet: { horseWagon: 1, truck: 0, train: 0 } },
        { kind: "buyVehicle", id: "horseWagon" },
      ),
    ).toBe(500);
    expect(sticker(mountain, { kind: "buyMaker", id: "kiln" })).toBeGreaterThan(
      0,
    );
    expect(sticker(mountain, { kind: "placeOrder" })).toBe(0);
    expect(sticker(mountain, { kind: "expandStockyard" })).toBe(0);
    // Part 3's moves (#673): the shaft has its stone price, and a Granite
    // machine is free until the lab learns the Granite (#675).
    expect(sticker(mountain, { kind: "sinkShaft" })).toBe(10_000_000);
    expect(
      sticker(mountain, {
        kind: "buyGraniteMachine",
        id: LEVEL_MACHINE_IDS[0],
        count: 1,
      }),
    ).toBe(0);
  });
});
