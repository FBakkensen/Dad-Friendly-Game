import { describe, it } from "vitest";
import { checkSlice2Part2Policies } from "./fresh-part2.harness";

// Plays Slice 2 Part 2 to the Research Lab's roof for odd-indexed player types (#772).
// Paired with fresh-part2-a.sim.test.ts so Vitest runs the 11 policies across CPU cores (#802).
describe(
  "the lab plays Slice 2 Part 2, odd policies (#772)",
  { timeout: 900_000 },
  () => {
    it("brings every odd-indexed player type to the Research Lab's roof with Factory lines running", async () => {
      await checkSlice2Part2Policies((index) => index % 2 === 1);
    });
  },
);
