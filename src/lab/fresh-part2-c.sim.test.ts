import { describe, it } from "vitest";
import { checkSlice2Part2Policies } from "./fresh-part2.harness";

// Plays Slice 2 Part 2 to the Research Lab's roof for shard 3 of 4 (#772, #802).
describe(
  "the lab plays Slice 2 Part 2, shard 3 of 4 (#772)",
  { timeout: 1_800_000 },
  () => {
    it("brings shard 3 player types to the Research Lab's roof with Factory lines running", async () => {
      await checkSlice2Part2Policies((index) => index % 4 === 2);
    });
  },
);
