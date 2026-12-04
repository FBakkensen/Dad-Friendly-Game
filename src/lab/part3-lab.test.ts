import { describe, expect, it } from "vitest";
import { withFactors } from "../economy/factors";
import { PLAY_FACTORS, SLICE_2_PART_3_OFF, slice2Part3On } from "../part-switch";
import { LAB_FACTORS } from "./run";

describe("Slice 2 Part 3 lab (#782)", () => {
  it("plays Part 3 in the lab while live play stays on Part 2", () => {
    expect(LAB_FACTORS[SLICE_2_PART_3_OFF]).toBe(0);
    expect(withFactors(LAB_FACTORS, () => slice2Part3On())).toBe(true);
    expect(PLAY_FACTORS[SLICE_2_PART_3_OFF]).toBeUndefined();
    expect(withFactors(PLAY_FACTORS, () => slice2Part3On())).toBe(false);
  });
});
