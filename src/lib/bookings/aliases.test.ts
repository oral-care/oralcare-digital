import { describe, expect, it } from "vitest";

import { aliasRows, currentEpr, eprAliases, withEarlierEprs } from "./aliases";

// Rows under a clinic's earlier Muntra id count for the clinic (plan 6.5).

const aliases = eprAliases([{ old: "100", current: "200" }]);

describe("a clinic's earlier Muntra ids", () => {
  it("rewrites rows under an earlier id to the current one and leaves the rest", () => {
    const rows = [
      { day: "2026-12-20", clinic: "100", created: 2 },
      { day: "2026-12-21", clinic: "200", created: 3 },
      { day: "2026-12-21", clinic: "300", created: 1 },
    ];
    expect(aliasRows(rows, aliases)).toEqual([
      { day: "2026-12-20", clinic: "200", created: 2 },
      { day: "2026-12-21", clinic: "200", created: 3 },
      { day: "2026-12-21", clinic: "300", created: 1 },
    ]);
    expect(aliasRows(rows, {})).toBe(rows);
  });

  it("reads the earlier ids of the chosen clinics too", () => {
    expect(withEarlierEprs(["200", "300"], aliases)).toEqual(["200", "300", "100"]);
    expect(withEarlierEprs(["300"], aliases)).toEqual(["300"]);
  });

  it("never takes an id from the object's own names", () => {
    expect(currentEpr(aliases, "constructor")).toBe("constructor");
  });
});
