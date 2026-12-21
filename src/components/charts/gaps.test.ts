import { describe, expect, it } from "vitest";

import { gapLine } from "./gaps";

describe("the dashed line over days without a value", () => {
  it("joins the value before and the value after in a straight line", () => {
    expect(gapLine([5, null, null, 11])).toEqual([5, 7, 9, 11]);
    expect(gapLine([1, 2, null, 4, null, 8])).toEqual([null, 2, 3, 4, 6, 8]);
  });

  it("is only over the gaps", () => {
    expect(gapLine([1, 2, 3])).toEqual([null, null, null]);
    expect(gapLine([4, 4, null, null, null, 0, 1])).toEqual([null, 4, 3, 2, 1, 0, null]);
  });

  it("leaves a gap at the start or end alone, since it has nothing to join", () => {
    expect(gapLine([null, 3, null])).toEqual([null, null, null]);
    expect(gapLine([null, null])).toEqual([null, null]);
    expect(gapLine([])).toEqual([]);
  });
});
