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
  it("the gate's run plays the whole slice: casual-2x10 seed 1 finishes on day 45.00 and buys a Train (#772, #782, #821)", async () => {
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
    const { ledger, result } = await executeLab(parsed);
    const row = ledger
      .split("\n")
      .find((line) => line.startsWith("| casual-2x10 | 1 |"));
    // The Rail Depot's roof is Part 3's end (day 45.00), after The Research Lab (day 23.50).
    expect(row?.split(" | ").at(-2)).toBe("45.00");
    expect(ledger).toContain(
      "| The Light Tower | The Warehouse | The Foundry | The Research Lab | The Rail Depot |",
    );
    const buys = result.runLogs[0]?.log.buys ?? [];
    const firstTrainIdx = buys.findIndex(
      (buy) => buy.actionId === "buyVehicle:train",
    );
    expect(firstTrainIdx).toBeGreaterThanOrEqual(0);
    expect(
      buys
        .slice(firstTrainIdx + 1)
        .filter((buy) => buy.actionId === "buyVehicle:horseWagon"),
    ).toHaveLength(0);
    expect(
      buys.filter((buy) => buy.actionId === "buyVehicle:horseWagon").length,
    ).toBeLessThanOrEqual(35);
  }, 900_000);
});
