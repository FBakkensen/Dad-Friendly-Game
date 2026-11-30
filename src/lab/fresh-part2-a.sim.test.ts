import { describe, it } from "vitest";
import { checkSlice2Part2Policies } from "./fresh-part2.harness";

// Plays Slice 2 Part 2 to the Research Lab's roof for even-indexed player types (#772).
// Paired with fresh-part2-b.sim.test.ts so Vitest runs the 11 policies across CPU cores (#802).
describe(
  "the lab plays Slice 2 Part 2, even policies (#772)",
  { timeout: 900_000 },
  () => {
    it("brings every even-indexed player type to the Research Lab's roof with Factory lines running", async () => {
      await checkSlice2Part2Policies((index) => index % 2 === 0);
    });
  },
);
