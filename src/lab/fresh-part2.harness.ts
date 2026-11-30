import path from "node:path";
import { expect } from "vitest";
import { withFactors } from "../economy/factors";
import { discover } from "./registry";
import { parsePolicyExport } from "./policy";
import { LAB_FACTORS, runPolicy } from "./run";

/**
 * Shared Slice 2 Part 2 assertion harness (#772, #802): called by the split
 * `fresh-part2-{a,b,c,d}.sim.test.ts` files with disjoint index filters so the
 * Research Lab assertions live in one place while Vitest parallelizes policies.
 */
export async function checkSlice2Part2Policies(
  select: (index: number) => boolean,
): Promise<void> {
  const all = await discover(
    path.resolve("src/lab/fresh-policies"),
    parsePolicyExport,
  );
  const policies = all.filter((_, index) => select(index));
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
        expect(mountain.makers.precisionAssembly, policy.id).toBeGreaterThan(0);
      }
    }
  });
}
