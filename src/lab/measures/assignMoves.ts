import { defineMeasure } from "../measure";
import { sittingsOf } from "../sittings";
import { mean } from "../stats";

/** #782, report-only (spec, "A chore in Part 1 or Part 3"). NaN when Part 3 is off. */
export default defineMeasure({
  id: "assignMoves",
  label: "Taps that set the transport assignments",
  unit: "taps a sitting",
  why: "Setting which run gets a dedicated vehicle is a few taps now and then, never a chore every sitting.",
  aggregate: (samples) => {
    const taps = sittingsOf(samples).flatMap((event) =>
      event.assignTaps === undefined ? [] : [event.assignTaps],
    );
    return taps.length === 0 ? Number.NaN : mean(taps);
  },
});
