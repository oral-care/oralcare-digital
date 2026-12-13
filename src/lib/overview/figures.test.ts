import { describe, expect, it } from "vitest";

import { emptyNps, nps, type NpsCounts } from "@/lib/nps/figures";

import {
  needsAttention,
  newShare,
  regionRows,
  signalsOf,
  sortRows,
  totalsOf,
  withSignals,
  type AvailabilityPart,
  type OverviewRow,
} from "./figures";

const counts = (c: Partial<{ created: number; createFailed: number }>) => ({
  created: 0,
  rescheduled: 0,
  cancelled: 0,
  createFailed: 0,
  rescheduleFailed: 0,
  cancelFailed: 0,
  ...c,
});
/** NPS counts from the scores 9-10, 7-8 and 0-6. */
const scores = (promoters: number, passives: number, detractors: number): NpsCounts => ({
  ...emptyNps(),
  scored: promoters + passives + detractors,
  promoters,
  passives,
  detractors,
  scoreSum: promoters * 10 + passives * 8 + detractors * 3,
});
const available: AvailabilityPart = {
  status: "good",
  waiting: "short",
  online: 3,
  treatments: 9,
  slotsNotOnline: 0,
  firstSlot: null,
};

function row(
  name: string,
  region: string,
  parts: Partial<Omit<OverviewRow, "clinic" | "signals">> = {},
): OverviewRow {
  return withSignals({
    clinic: { id: name.length, name, region },
    availability: available,
    bookings: { now: counts({ created: 20 }), before: counts({ created: 20 }), visits: 400 },
    nps: { now: scores(90, 8, 2), before: scores(90, 8, 2) },
    ga: null,
    ...parts,
  });
}

describe("signals", () => {
  it("names what stands out in each source, and nothing for a calm clinic", () => {
    expect(row("Calm", "A").signals).toEqual([]);
    const busy = row("Busy", "A", {
      availability: { ...available, status: "low", waiting: "long", slotsNotOnline: 12 },
      bookings: {
        now: counts({ created: 13, createFailed: 5 }),
        before: counts({ created: 20 }),
        visits: 400,
      },
      nps: { now: scores(30, 6, 4), before: scores(90, 8, 2) },
    });
    expect(busy.signals.map((s) => s.kind)).toEqual([
      "low",
      "longWait",
      "slotsNotOnline",
      "bookingsDown",
      "failed",
      "npsDown",
      "detractors",
    ]);
  });

  it("needs enough before and enough answers to call a fall", () => {
    // From 9 to 5 is 44% fewer, but from fewer than 10.
    const few = row("Few", "A", {
      bookings: { now: counts({ created: 5 }), before: counts({ created: 9 }), visits: 100 },
    });
    expect(few.signals).toEqual([]);
    // 29 answers swing too much to compare.
    const quiet = row("Quiet", "A", { nps: { now: scores(20, 6, 3), before: scores(29, 0, 0) } });
    expect(quiet.signals).toEqual([]);
  });

  it("says when there are no slots in 14 days, with the first slot", () => {
    const later = signalsOf({
      clinic: { id: 1, name: "Later", region: "A" },
      availability: { ...available, status: "later", waiting: "long", firstSlot: "2027-02-09" },
      bookings: null,
      nps: null,
      ga: null,
    });
    expect(later).toEqual([
      { source: "availability", kind: "noSlots14", firstSlot: "2027-02-09" },
      { source: "availability", kind: "longWait" },
    ]);
  });

  it("leaves out a source the viewer doesn't have", () => {
    const low = row("Low", "A", { availability: null, nps: null });
    expect(low.signals).toEqual([]);
  });
});

describe("needs attention", () => {
  it("lists clinics with two sources or three signals, the most sources first", () => {
    const two = row("Two", "A", {
      availability: { ...available, status: "low" },
      nps: { now: scores(30, 6, 4), before: scores(30, 6, 4) },
    });
    const three = row("Three", "A", {
      availability: { ...available, status: "low", waiting: "long", slotsNotOnline: 11 },
    });
    const one = row("One", "A", { availability: { ...available, status: "low" } });
    expect(needsAttention([one, three, two]).map((r) => r.clinic.name)).toEqual(["Two", "Three"]);
  });
});

describe("regions", () => {
  it("adds the counts of a region's clinics, and never averages their NPS", () => {
    const big = row("Big", "North", { nps: { now: scores(90, 0, 10), before: null } });
    const small = row("Small", "North", { nps: { now: scores(5, 0, 5), before: null } });
    const t = totalsOf([big, small]);
    // (95 - 15) of 110 answers: 73, not the average of 80 and 0.
    expect(nps(t.nps!.now)).toBe(73);
    expect(t.bookings!.now.created).toBe(40);
    expect(t.status.good).toBe(2);
    const [north, south] = regionRows([big, small, row("Alone", "South")]);
    expect([north!.region, north!.rows.length, south!.region]).toEqual(["North", 2, "South"]);
  });

  it("gives the share of new patients from Google Analytics only when it was fetched", () => {
    expect(newShare(null)).toBeNull();
    expect(newShare({ newPatients: 1, existing: 3 })).toBe(25);
    const withGa = row("Ga", "A", { ga: { newPatients: 2, existing: 2 } });
    expect(totalsOf([withGa, row("NoGa", "A")]).ga).toEqual({ newPatients: 2, existing: 2 });
  });
});

describe("sorting", () => {
  it("sorts by a column and puts a missing value last both ways", () => {
    const a = row("A", "X", { bookings: { now: counts({ created: 5 }), before: null, visits: 100 } });
    const b = row("B", "X", { bookings: { now: counts({ created: 9 }), before: null, visits: 100 } });
    const none = row("C", "X", { bookings: null });
    expect(sortRows([a, none, b], "created", true).map((r) => r.clinic.name)).toEqual(["B", "A", "C"]);
    expect(sortRows([a, none, b], "created", false).map((r) => r.clinic.name)).toEqual(["A", "B", "C"]);
  });
});
