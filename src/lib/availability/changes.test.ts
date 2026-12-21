import { describe, expect, it } from "vitest";

import { changeLine, type ChangeRow } from "./changes";

// The text of a change (plan 6.5).

const row = (kind: string, treatmentList: boolean | null): ChangeRow => ({
  kind,
  clinic: null,
  treatment: "Tandrengöring hos tandhygienist",
  before: null,
  after: null,
  region_before: null,
  region_after: null,
  treatment_list: treatmentList,
});

describe("changeLine", () => {
  it("says booking menu for a treatment change saved before /behandlingar was read", () => {
    expect(changeLine(row("treatment_removed", null))).toBe(
      "Tandrengöring hos tandhygienist was removed from the booking menu",
    );
    expect(changeLine(row("treatment_added", false))).toBe(
      "Tandrengöring hos tandhygienist was added to the booking menu",
    );
    expect(changeLine(row("treatment_removed", true))).toBe(
      "Tandrengöring hos tandhygienist was removed from oralcare.se",
    );
  });
});
