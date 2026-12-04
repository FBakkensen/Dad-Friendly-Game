import { defineMeasure, type DecisionSample } from "../measure";

/** The day The Rail Depot went operational. NaN when Part 3 is off or not reached. */
function readRailDepotDay(samples: readonly DecisionSample[]): number {
  for (const sample of samples) {
    if (
      sample.railDepotDay !== undefined &&
      Number.isFinite(sample.railDepotDay)
    ) {
      return sample.railDepotDay;
    }
  }
  return Number.NaN;
}

/**
 * Report-only (Flemming, Option A on PR #793 for the Research Lab; #782).
 * Alongside docs/pacing-ledger.md, which has a The Rail Depot column. NaN when
 * Part 3 is off or the run did not reach The Rail Depot's roof.
 */
export default defineMeasure({
  id: "railDepotDays",
  label: "Days to the Rail Depot",
  unit: "days",
  why: "Tracks when The Rail Depot's roof goes on in Part 3 alongside the pacing ledger.",
  aggregate: (samples) => readRailDepotDay(samples),
});
