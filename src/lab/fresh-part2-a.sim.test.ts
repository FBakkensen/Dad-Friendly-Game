import path from "node:path";
import { describe, expect, it } from "vitest";
import { withFactors } from "../economy/factors";
import { discover } from "./registry";
import { parsePolicyExport } from "./policy";
import { LAB_FACTORS, runPolicy } from "./run";

// Plays Slice 2 Part 2 to the Research Lab's roof for even-indexed player types (#772).
// Paired with fresh-part2-b.sim.test.ts so Vitest runs the 11 policies across CPU cores (#802).
// Keep the Slice 2 Part 2 assertions below in sync with fresh-part2-b.sim.test.ts.
describe(
  "the lab plays Slice 2 Part 2, even policies (#772)",
  { timeout: 900_000 },
  () => {
    it("brings every even-indexed player type to the Research Lab's roof with Factory lines running", async () => {
      const all = await discover(
        path.resolve("src/lab/fresh-policies"),
        parsePolicyExport,
      );
      const policies = all.filter((_, index) => index % 2 === 0);
      expect(policies.length).toBeGreaterThan(0);
      withFactors(LAB_FACTORS, () => {
        for (const policy of policies) {
          const run = runPolicy({ policy, seed: 1 });
          const mountain = run.world.mountain;
          expect(run.finishDay, policy.id).toBeDefined();
          expect(mountain.operational, policy.id).toEqual([
            "lightTower",
            "warehouse",
            "foundry",
            "researchLab",
          ]);
          expect(
            mountain.makers.partsPress + mountain.makers.precisionAssembly,
            policy.id,
          ).toBeGreaterThan(0);
          if (policy.id === "casual-2x10") {
            expect(mountain.mineLevels.crystal, policy.id).toBeDefined();
            expect(mountain.makers.glassworks, policy.id).toBeGreaterThan(0);
            expect(
              mountain.makers.precisionAssembly,
              policy.id,
            ).toBeGreaterThan(0);
          }
        }
      });
    });
  },
);
