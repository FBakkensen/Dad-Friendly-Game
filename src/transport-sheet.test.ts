// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createMemoryAuth } from "./auth";
import { placeOrder } from "./city";
import { createMemoryCloudSave } from "./cloud-save";
import { mountFrameScreen } from "./frame-screen";
import type { FrameState } from "./frame-state";
import type { Mountain } from "./mountain";
import type { BuyAmount } from "./tiers";
import {
  levels,
  slice2Part1,
  slice2Part2,
  slice2Part3,
} from "./part-three.harness";
import { createProgressStore } from "./progress-store";
import { EMPTY_STOCK } from "./stock";
import { createTransportSheet } from "./transport-sheet";
import { NO_UNASSIGNED_VEHICLE } from "./transport-view";
import { NO_FREE_WORKER } from "./workforce-view";

function stateOf(
  mountain: Mountain,
  dispatch: (move: unknown) => Promise<void>,
  amount: () => BuyAmount = () => "one",
): FrameState {
  return {
    progress: { dispatch },
    mountain: () => mountain,
    amount,
    advanceAmount: vi.fn(),
  } as unknown as FrameState;
}

describe("global Transport sheet & Frame integration (#768)", () => {
  it("stays hidden in Slice 1 play and shows Transport chip & hidden City plate under slice2Part1", () => {
    const authOff = createMemoryAuth();
    const storeOff = createProgressStore({
      auth: authOff,
      cloudSave: createMemoryCloudSave(),
    });
    const hostOff = document.createElement("div");
    const screenOff = mountFrameScreen({
      root: hostOff,
      auth: authOff,
      progress: storeOff,
    });
    const chipOff =
      hostOff.querySelector<HTMLButtonElement>(".frame-transport");
    expect(chipOff?.hidden).toBe(true);
    expect(
      hostOff.querySelector(".frame")?.classList.contains("slice2-part1"),
    ).toBe(false);
    expect(screenOff.transportSheet.root.hidden).toBe(true);

    slice2Part1(() => {
      const auth = createMemoryAuth();
      const store = createProgressStore({
        auth,
        cloudSave: createMemoryCloudSave(),
      });
      const host = document.createElement("div");
      const screen = mountFrameScreen({ root: host, auth, progress: store });
      expect(
        host.querySelector(".frame")?.classList.contains("slice2-part1"),
      ).toBe(true);
      const chip = host.querySelector<HTMLButtonElement>(".frame-transport");
      expect(chip?.hidden).toBe(false);
      expect(chip?.textContent).toContain("0/1");
      expect(chip?.textContent).toContain("0/s");

      chip?.click();
      expect(screen.transportSheet.root.hidden).toBe(false);
      screen.transportSheet.root
        .querySelector<HTMLButtonElement>(".frame-sheet-close")
        ?.click();
      expect(screen.transportSheet.root.hidden).toBe(true);

      host
        .querySelector<HTMLButtonElement>('.frame-site[data-site="city"]')
        ?.click();
      expect(host.querySelector<HTMLElement>(".city-plate")?.hidden).toBe(true);
    });
  });

  it("renders open runs, +Wagon key, and dispatches vehicle buy and driver step moves", () => {
    slice2Part1(() => {
      const dispatch = vi.fn(() => Promise.resolve());
      const m = placeOrder(
        levels({
          sunk: false,
          operational: ["lightTower"],
          topsoil: 2,
          hoisting: 2,
          driving: 1,
          building: 1,
          kilns: 1,
          stock: { stones: 5_000 },
          pithead: { topsoil: 90 },
        }),
      );
      const sheet = createTransportSheet(stateOf(m, dispatch));
      sheet.open();
      sheet.paint(m);
      expect(sheet.root.hidden).toBe(false);
      expect(sheet.root.querySelectorAll(".transport-run").length).toBe(4);
      const stoneRun = sheet.root.querySelector<HTMLElement>(
        '.transport-run[data-run="pitToStockyardStones"]',
      );
      expect(stoneRun?.querySelector(".transport-run-good")?.textContent).toBe(
        "1 rock → 1 stone",
      );
      expect(
        stoneRun?.querySelector(".transport-run-source")?.textContent,
      ).toBe("Topsoil pithead 90 rock");

      const wagonKey = sheet.root.querySelector<HTMLButtonElement>(
        '.transport-key[data-vehicle="horseWagon"]',
      );
      expect(wagonKey?.hidden).toBe(false);
      expect(wagonKey?.textContent).toContain("+Wagon · 18/s");
      wagonKey?.click();
      expect(dispatch).toHaveBeenCalledWith({
        kind: "buyVehicle",
        id: "horseWagon",
      });

      const minus = sheet.root.querySelector<HTMLButtonElement>(
        '.frame-step[data-way="free"]',
      );
      expect(minus).not.toBeNull();
      minus?.click();
      expect(dispatch).toHaveBeenCalledWith({
        kind: "freeWorker",
        job: "driving",
        count: 1,
      });
    });
  });

  it("omits per-run steppers and +Train key when Part 3 is off, and renders + dispatches them under slice2Part3 (#785)", () => {
    const base = levels({
      sunk: true,
      operational: ["lightTower", "warehouse", "foundry", "researchLab"],
      topsoil: 2,
      granite: 2,
      hoisting: 2,
      driving: 3,
      building: 2,
      kilns: 1,
      saws: 1,
      pithead: { topsoil: 100, granite: 100 },
      stock: {
        stones: 100_000,
        brick: 200_000,
        cutStone: 5_000_000,
        glass: 2_000_000,
      },
    });
    const m: Mountain = {
      ...base,
      fleet: { horseWagon: 2, truck: 1, train: 1 },
      project: {
        kind: "delivering",
        site: {
          building: "railDepot",
          step: 1,
          arrived: EMPTY_STOCK,
          onSite: EMPTY_STOCK,
        },
      },
      assignedRuns: { pitTopsoilToKilns: 1 },
    };

    slice2Part2(() => {
      const dispatch = vi.fn(() => Promise.resolve());
      const sheet = createTransportSheet(stateOf(m, dispatch));
      sheet.open();
      sheet.paint(m);
      expect(sheet.root.querySelectorAll("[data-run-way]")).toHaveLength(0);
      expect(
        sheet.root.querySelector<HTMLButtonElement>(
          '.transport-key[data-vehicle="train"]',
        )?.hidden,
      ).toBe(true);
    });

    slice2Part3(() => {
      const dispatch = vi.fn(() => Promise.resolve());
      let curAmount: BuyAmount = "one";
      let curMountain = m;
      const state: FrameState = {
        progress: { dispatch },
        mountain: () => curMountain,
        amount: () => curAmount,
        advanceAmount: vi.fn(),
      } as unknown as FrameState;
      const sheet = createTransportSheet(state);
      sheet.open();
      sheet.paint(curMountain);

      // +Train key shows 2 price icons (cutStone + glass) and dispatches buyVehicle.
      const trainKey = sheet.root.querySelector<HTMLButtonElement>(
        '.transport-key[data-vehicle="train"]',
      );
      expect(trainKey?.hidden).toBe(false);
      expect(trainKey?.classList.contains("can")).toBe(true);
      expect(trainKey?.querySelectorAll(".mine-key-icon")).toHaveLength(2);
      trainKey?.click();
      expect(dispatch).toHaveBeenCalledWith({
        kind: "buyVehicle",
        id: "train",
      });

      // Per-run −/+ steppers respect BuyAmount (one, ten, max).
      const kilnsMore = sheet.root.querySelector<HTMLButtonElement>(
        '.transport-run[data-run="pitTopsoilToKilns"] [data-run-way="more"]',
      );
      const kilnsLess = sheet.root.querySelector<HTMLButtonElement>(
        '.transport-run[data-run="pitTopsoilToKilns"] [data-run-way="less"]',
      );
      const stoneLess = sheet.root.querySelector<HTMLButtonElement>(
        '.transport-run[data-run="pitToStockyardStones"] [data-run-way="less"]',
      );
      expect(kilnsMore).not.toBeNull();
      expect(kilnsLess).not.toBeNull();
      expect(
        sheet.root.querySelector(
          '.transport-run[data-run="pitTopsoilToKilns"] .transport-run-ded',
        )?.textContent,
      ).toBe("1");

      // Clicking − at 0 dispatches nothing.
      dispatch.mockClear();
      stoneLess?.click();
      expect(dispatch).not.toHaveBeenCalled();

      // Clicking + under "one" assigns 1; under "ten" assigns 10; under "max" assigns all unassigned (3).
      kilnsMore?.click();
      expect(dispatch).toHaveBeenLastCalledWith({
        kind: "assignRunVehicle",
        run: "pitTopsoilToKilns",
        count: 1,
      });

      curAmount = "ten";
      sheet.paint(curMountain);
      kilnsMore?.click();
      expect(dispatch).toHaveBeenLastCalledWith({
        kind: "assignRunVehicle",
        run: "pitTopsoilToKilns",
        count: 10,
      });

      curAmount = "max";
      sheet.paint(curMountain);
      kilnsMore?.click();
      expect(dispatch).toHaveBeenLastCalledWith({
        kind: "assignRunVehicle",
        run: "pitTopsoilToKilns",
        count: 3,
      });
      kilnsLess?.click();
      expect(dispatch).toHaveBeenLastCalledWith({
        kind: "unassignRunVehicle",
        run: "pitTopsoilToKilns",
        count: 1,
      });

      // Clicking + when 0 unassigned vehicles flashes NO_UNASSIGNED_VEHICLE without breaking NO_FREE_WORKER.
      curMountain = {
        ...m,
        owned: { ...m.owned, helper: m.owned.helper + 2 },
        assignedRuns: { pitTopsoilToKilns: 4 },
      };
      curAmount = "one";
      sheet.paint(curMountain);
      dispatch.mockClear();
      kilnsMore?.click();
      expect(dispatch).not.toHaveBeenCalled();
      const note = sheet.root.querySelector<HTMLElement>(".frame-sheet-note");
      expect(note?.hidden).toBe(false);
      expect(note?.textContent).toBe(NO_UNASSIGNED_VEHICLE);

      // Re-painting while canPlace is true and unassigned is still 0 keeps NO_UNASSIGNED_VEHICLE visible.
      sheet.paint(curMountain);
      expect(note?.hidden).toBe(false);
      expect(note?.textContent).toBe(NO_UNASSIGNED_VEHICLE);

      // With 0 free workers, clicking driver + flashes NO_FREE_WORKER.
      const totalAssigned = Object.values(curMountain.jobs).reduce(
        (sum, n) => sum + n,
        0,
      );
      curMountain = {
        ...curMountain,
        owned: { ...curMountain.owned, helper: totalAssigned },
      };
      sheet.paint(curMountain);
      const driverMore = sheet.root.querySelector<HTMLButtonElement>(
        '.transport-controls .frame-step[data-way="place"]',
      );
      expect(driverMore).not.toBeNull();
      driverMore?.click();
      expect(note?.hidden).toBe(false);
      expect(note?.textContent).toBe(NO_FREE_WORKER);
    });
  });
});
