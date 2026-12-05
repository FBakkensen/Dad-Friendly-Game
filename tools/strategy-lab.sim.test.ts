import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { executeLab, parseLabArgs } from "./strategy-lab";

describe("strategy lab, the gate's run", () => {
  // The depot's spec costs make this one run about 113 s on this 1-core VM
  // (measured at 864aea1, --no-log). Alone that fits 240 s, but in CI the 13
  // sim files share 4 vCPUs: deploy-hosting run 47446537069 timed it out at
  // 240 s (#827). 900 s matches src/lab/fresh-part3.sim.test.ts.
  it("the gate's run plays the whole slice: casual-2x10 seed 1 finishes on day 37.50 (#772, #782)", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "strategy-lab-"));
    const parsed = parseLabArgs([
      "--policy",
      "casual-2x10",
      "--seeds",
      "1",
      "--no-log",
      "--out",
      outDir,
    ]);
    expect(parsed).toMatchObject({ kind: "run", factors: {} });
    if (parsed.kind !== "run") {
      return;
    }
    const { ledger } = await executeLab(parsed);
    const row = ledger
      .split("\n")
      .find((line) => line.startsWith("| casual-2x10 | 1 |"));
    // The Rail Depot's roof is Part 3's end (day 37.50), after The Research Lab (day 20.00).
    expect(row?.split(" | ").at(-2)).toBe("37.50");
    expect(ledger).toContain(
      "| The Light Tower | The Warehouse | The Foundry | The Research Lab | The Rail Depot |",
    );
  }, 900_000);
});
