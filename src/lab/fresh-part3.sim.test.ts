import path from "node:path";
import { describe, expect, it } from "vitest";
import { withFactors } from "../economy/factors";
import { PLAY_FACTORS, SLICE_2_PART_2_OFF } from "../part-switch";
import { discover } from "./registry";
import { parsePolicyExport } from "./policy";
import { runPolicy } from "./run";

// Plays Slice 2 Part 1 alone to the Foundry's roof for every player type (#675, #767).
// Split into its own sim file so Vitest parallelizes eras across CPU cores (#802).
describe("the lab plays part 3 (#675)", { timeout: 900_000 }, () => {
  it("brings every player type to the Foundry's roof, with the shaft sunk and saws running", async () => {
    const policies = await discover(
      path.resolve("src/lab/fresh-policies"),
      parsePolicyExport,
    );
    expect(policies.length).toBeGreaterThan(0);
    withFactors({ ...PLAY_FACTORS, [SLICE_2_PART_2_OFF]: 1 }, () => {
      for (const policy of policies) {
        const run = runPolicy({ policy, seed: 1 });
        const mountain = run.world.mountain;
        expect(run.finishDay, policy.id).toBeDefined();
        expect(mountain.operational, policy.id).toEqual([
          "lightTower",
          "warehouse",
          "foundry",
        ]);
        expect(mountain.mineLevels.granite, policy.id).toBeDefined();
        expect(mountain.makers.saw, policy.id).toBeGreaterThan(0);
        expect(mountain.jobs.saws, policy.id).toBe(mountain.makers.saw);
      }
    });
  });
});
