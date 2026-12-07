/**
 * Slice 2 Part 3 end-to-end journey (#786):
 * 1. Opening from Part 2 (The Research Lab operational) in normal play shows
 *    the 5-building City skyline, the pre-foundation Train hint in Transport,
 *    and lets the player order The Rail Depot with its compact 3-good order strip.
 * 2. In a Part 3 mine with Rail Depot Structure delivering (Trains open),
 *    manual per-run −/+ assignment and buying another Train move in lockstep
 *    with the rules and carry into transport ticks.
 */
import type { Action } from "../../src/economy/actions.ts";
import {
  asGuest,
  slice2Part2Save,
  slice2Part3Save,
} from "../browser/fixtures.ts";
import { Expected, TICK_MS } from "./expected.ts";
import { expect, type Player, test } from "./player.ts";

async function make(
  player: Player,
  rules: Expected,
  action: Action,
): Promise<void> {
  const seen = rules.mountain;
  expect(rules.move(action, player.now), `the rules take ${action.kind}`).toBe(
    true,
  );
  await player.act(action, seen);
  await player.expectStones(rules.pocket);
}

test("Slice 2 Part 3: ordering The Rail Depot from Part 2 and pre-foundation Train hint", async ({
  player,
}) => {
  const json = await player.open(asGuest(slice2Part2Save(player.now)));
  const rules = Expected.opened(json ?? "", player.now).expected;
  expect(await player.cardUp()).toBe(false);
  await player.expectStones(rules.pocket);

  // City shows 5 skyline tags including The Rail Depot plot.
  await player.site("city");
  await expect(player.page.locator(".city-tag")).toHaveCount(5);

  // Before Rail Depot Foundation, Transport shows the Train hint and hides +Train.
  await player.page.locator(".frame-transport").tap();
  await expect(player.page.locator(".transport-sheet")).toBeVisible();
  await expect(player.page.locator(".transport-hint")).toHaveText(
    "Trains: after the Rail Depot foundation",
  );
  await expect(
    player.page.locator('.transport-key[data-vehicle="train"]'),
  ).toBeHidden();
  await player.page.locator(".transport-sheet .frame-sheet-close").tap();

  // Order The Rail Depot: 3-good project begins delivering with compact strip.
  await make(player, rules, { kind: "placeOrder" });
  expect(rules.mountain.project.kind).toBe("delivering");
  if (rules.mountain.project.kind === "delivering") {
    expect(rules.mountain.project.site.building).toBe("railDepot");
  }
  await expect(
    player.page.locator('.frame-order[data-compact="1"]'),
  ).toBeVisible();

  await player.wait(5 * TICK_MS);
  rules.until(player.now);
  await player.expectStones(rules.pocket);
});

test("Slice 2 Part 3: manual per-run -/+ assignment and buying a Train", async ({
  player,
}) => {
  const json = await player.open(asGuest(slice2Part3Save(player.now)));
  const rules = Expected.opened(json ?? "", player.now).expected;
  expect(await player.cardUp()).toBe(false);
  await player.expectStones(rules.pocket);

  // Transport shows Part 3 allocation summary and visible +Train key.
  await player.page.locator(".frame-transport").tap();
  await expect(player.page.locator(".transport-sheet")).toBeVisible();
  await expect(player.page.locator(".transport-rule")).toContainText(
    "2 dedicated · 3 unassigned",
  );
  await expect(
    player.page.locator('.transport-key[data-vehicle="train"]'),
  ).toBeVisible();
  await player.page.locator(".transport-sheet .frame-sheet-close").tap();

  // Dedicate onto Crystal -> Glassworks, release from Stock -> City Parts, and buy a Train.
  await make(player, rules, {
    kind: "assignRunVehicle",
    run: "pitCrystalToGlassworks",
    count: 1,
  });
  await make(player, rules, {
    kind: "unassignRunVehicle",
    run: "stockToCity:parts",
    count: 1,
  });
  await make(player, rules, { kind: "buyVehicle", id: "train" });

  expect(rules.mountain.assignedRuns.pitCrystalToGlassworks).toBe(2);
  expect(rules.mountain.assignedRuns["stockToCity:parts"] ?? 0).toBe(0);
  expect(rules.mountain.fleet.train).toBe(2);

  // Reopen Transport to confirm updated dedicated counts and unassigned summary.
  await player.page.locator(".frame-transport").tap();
  await expect(player.page.locator(".transport-sheet")).toBeVisible();
  await expect(
    player.page.locator(
      '.transport-run[data-run="pitCrystalToGlassworks"] .transport-run-ded',
    ),
  ).toHaveText("2");
  await expect(
    player.page.locator(
      '.transport-run[data-run="stockToCity:parts"] .transport-run-ded',
    ),
  ).toHaveText("0");
  await expect(player.page.locator(".transport-rule")).toContainText(
    "2 dedicated · 4 unassigned",
  );
  await player.page.locator(".transport-sheet .frame-sheet-close").tap();

  await player.wait(5 * TICK_MS);
  rules.until(player.now);
  await player.expectStones(rules.pocket);
});
