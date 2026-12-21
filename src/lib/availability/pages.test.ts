import { describe, expect, it } from "vitest";

import { addDays, daySpan, dayLabel, monthStart, shortDate, weekday } from "@/lib/time";

import {
  cardCounts,
  changeFromPrevious,
  clinicStatuses,
  median,
  monthAhead,
  withStatuses,
  type PairValue,
  type WebValue,
} from "./figures";
import { filterSearch, parseFilters, periodRange, previousRange, DEFAULT_FILTERS } from "./filters";
import { formatChange, formatCount, formatShare } from "./format";
import {
  clinicListRows,
  clinicRows,
  clinicSlotsNotOnline,
  clinicTreatmentRows,
  hiddenGroups,
  treatmentRows,
  treatmentValues,
} from "./views";

// The rules behind the Availability pages (plan 4.4-4.7 and 5).

const thresholds = { goodMinSlots: 11, shortMaxDays: 3 };
const TODAY = "2026-11-02";
const web = (slots14: number | null, firstFreeDays: number | null = 1, slots30 = 0): WebValue => {
  const first = slots14 === null ? null : firstFreeDays;
  return withStatuses(
    {
      status: slots14 === null ? "not_offered" : "measured",
      slots14,
      slots30,
      firstFreeDays: first,
      firstFreeDate: first === null ? null : addDays(TODAY, first),
      searchedDays: 90,
      searchedToLimit: true,
    },
    thresholds,
  );
};
const pair = (
  clinicId: number,
  treatmentId: number,
  values: { web?: WebValue | null; epr?: number | null; epr30?: number; hidden?: number | null } = {},
): PairValue => ({
  clinicId,
  treatmentId,
  web: values.web ?? null,
  epr:
    values.epr === undefined || values.epr === null
      ? null
      : { status: "measured", slots14: values.epr, slots30: values.epr30 ?? values.epr },
  slotsNotOnline: values.hidden ?? null,
});

describe("days", () => {
  it("counts calendar days without time zones", () => {
    expect(addDays("2026-10-25", 1)).toBe("2026-10-26");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daySpan("2026-10-30", "2026-11-02")).toEqual([
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(monthStart("2026-11-15", -1)).toBe("2026-10-01");
    expect(weekday("2026-11-02")).toBe(0);
  });

  it("writes dates as on the pages", () => {
    expect(dayLabel("2026-10-31")).toBe("Sat 31 Oct");
    expect(shortDate("2026-09-29")).toBe("29 Sep");
  });
});

describe("filters in the address", () => {
  it("reads and writes the filters, without the defaults", () => {
    const filters = parseFilters({ c: "3,1,1,x", t: "2", p: "7", v: "clinic", sort: "-wait", hide: "2,all" });
    expect(filters).toMatchObject({
      clinics: [1, 3],
      treatments: [2],
      period: "7",
      view: "clinic",
      sort: { key: "wait", desc: true },
      hidden: ["2", "all"],
    });
    expect(filterSearch(filters)).toBe("?c=1,3&t=2&p=7&v=clinic&sort=-wait&hide=2,all");
    expect(filterSearch(DEFAULT_FILTERS)).toBe("");
  });

  it("falls back to the default for anything that doesn't parse", () => {
    expect(parseFilters({ p: "year", v: "map", sort: "name", from: "2026-02-30" })).toEqual(DEFAULT_FILTERS);
    // A custom period without both days is the default period.
    expect(parseFilters({ p: "custom", from: "2026-10-01" }).period).toBe("30");
  });

  it("turns the period into days", () => {
    const today = "2026-11-01";
    const range = (p: string, extra: Record<string, string> = {}) =>
      periodRange(parseFilters({ p, ...extra }), today, "2026-08-01");
    expect(range("7")).toEqual({ from: "2026-10-26", to: today });
    expect(range("30")).toEqual({ from: "2026-10-03", to: today });
    expect(range("month")).toEqual({ from: "2026-11-01", to: today });
    expect(range("last")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    // A custom period stays between the first measured day and today, in either order.
    expect(range("custom", { from: "2026-12-01", to: "2026-07-01" })).toEqual({
      from: "2026-08-01",
      to: today,
    });
    expect(previousRange({ from: "2026-10-26", to: today })).toEqual({
      from: "2026-10-19",
      to: "2026-10-25",
    });
  });
});

describe("figures", () => {
  it("gives a clinic the status its online treatments share, or Mixed", () => {
    expect(clinicStatuses([pair(1, 1, { web: web(20) }), pair(1, 2, { web: web(15) })])).toEqual({
      availability: "good",
      waitingTime: "short",
      firstSlot: null,
      noneIn: null,
    });
    expect(clinicStatuses([pair(1, 1, { web: web(20) }), pair(1, 2, { web: web(4, 8) })])).toEqual({
      availability: "mixed",
      waitingTime: "mixed",
      firstSlot: null,
      noneIn: null,
    });
    // A treatment with 0 slots is not online and doesn't count.
    expect(
      clinicStatuses([pair(1, 1, { web: web(20) }), pair(1, 2, { web: web(0, null) })]).availability,
    ).toBe("good");
    expect(clinicStatuses([pair(1, 1, { web: web(null) })]).availability).toBe("notOnline");
    expect(clinicStatuses([], true).availability).toBe("unknown");
  });

  it("shows a clinic with nothing online but later slots as its first slot, with a long wait (plan 5.1)", () => {
    const later = [pair(1, 1, { web: web(0, 35) }), pair(1, 2, { web: web(0, 25) })];
    expect(clinicStatuses(later)).toEqual({
      availability: "later",
      waitingTime: "long",
      firstSlot: "2026-11-27",
      noneIn: null,
    });
    // Something online wins: the later treatment is left out, as before.
    expect(clinicStatuses([...later, pair(1, 3, { web: web(20, 0) })])).toEqual({
      availability: "good",
      waitingTime: "short",
      firstSlot: null,
      noneIn: null,
    });
    // No slot as far ahead as patients can book, or the clinic can't be chosen: Not online.
    expect(clinicStatuses([pair(1, 1, { web: web(0, null) }), pair(1, 2, { web: web(null) })])).toEqual({
      availability: "notOnline",
      waitingTime: "notOnline",
      firstSlot: null,
      noneIn: null,
    });
    // A measurement before the change searched only 30 days: None in 30 days, never Not online.
    const old: WebValue = { ...web(0, null), searchedDays: 30, searchedToLimit: false };
    expect(clinicStatuses([pair(1, 1, { web: old }), pair(1, 2, { web: web(null) })])).toEqual({
      availability: "noneInWindow",
      waitingTime: "noneInWindow",
      firstSlot: null,
      noneIn: 30,
    });
    const rows = clinicTreatmentRows({
      clinicId: 1,
      treatments: [{ id: 1, name: "Undersökning" }],
      pairs: [pair(1, 1, { web: old, epr: 0, hidden: 0 })],
    });
    expect(rows[0]).toMatchObject({
      site: "noneInWindow",
      noneIn: 30,
      availability: { kind: "noSlotsIn14Days" },
      waitingTime: null,
    });
  });

  it("counts every clinic once per row of cards", () => {
    const statuses = [
      { availability: "good", waitingTime: "short", firstSlot: null, noneIn: null },
      { availability: "later", waitingTime: "long", firstSlot: "2026-12-07", noneIn: null },
      { availability: "notOnline", waitingTime: "notOnline", firstSlot: null, noneIn: null },
      { availability: "noneInWindow", waitingTime: "noneInWindow", firstSlot: null, noneIn: 30 },
      { availability: "unknown", waitingTime: "unknown", firstSlot: null, noneIn: null },
    ] as const;
    // A clinic with a later first slot is Long in the second row, never Not online (plan 5.2).
    // One searched only 30 days before the change is in no card of that row (plan 5.1).
    expect(cardCounts([...statuses], 1)).toEqual({
      good: 1,
      mixed: 0,
      low: 0,
      slotsNotOnline: 1,
      short: 1,
      mixedWait: 0,
      long: 1,
      notOnline: 1,
      noneInWindow: 1,
      unknown: 1,
    });
  });

  it("takes the median in whole days and compares periods by their averages", () => {
    expect(median([5, 0, 1, 8])).toBe(3);
    expect(median([0, 3])).toBe(2);
    expect(median([0, 1, 9])).toBe(1);
    expect(median([])).toBeNull();
    expect(changeFromPrevious([110, null, 110], [100, 100])).toBe(10);
    expect(changeFromPrevious([10], [null])).toBeNull();
    expect(changeFromPrevious([10], [0])).toBeNull();
  });

  it("writes Month ahead from the slots within 30 days", () => {
    const clinics = new Map([
      [1, { name: "A", region: "Norr" }],
      [2, { name: "B", region: "Norr" }],
      [3, { name: "C", region: "Syd" }],
    ]);
    const ahead = monthAhead(
      [
        pair(1, 1, { web: web(10, 1, 60) }),
        pair(2, 1, { web: web(10, 1, 30) }),
        pair(3, 1, { web: web(5, 1, 10) }),
        pair(3, 2, { web: web(null) }),
      ],
      clinics,
    );
    expect(ahead).toEqual({
      kind: "many",
      total: 100,
      clinics: 3,
      regions: 2,
      largestRegion: { name: "Norr", clinics: 2, share: 90 },
      smallestRegion: { name: "Syd", clinics: 1, share: 10 },
      mostClinic: { name: "A", share: 60 },
      fewestClinic: { name: "C", slots: 10 },
    });
    expect(monthAhead([pair(1, 1, { web: web(10, 1, 7) })], clinics)).toEqual({
      kind: "single",
      total: 7,
      clinic: "A",
    });
    expect(monthAhead([pair(1, 1, { web: web(0, null, 0) })], clinics)).toEqual({ kind: "none" });
  });

  it("formats numbers in English", () => {
    expect(formatCount(3339)).toBe("3,339");
    expect(formatShare(23.14)).toBe("23.1%");
    expect(formatChange(12)).toBe("+12%");
    expect(formatChange(-5)).toBe("-5%");
  });
});

describe("table rows", () => {
  const clinics = [
    { id: 1, name: "Alfa", region: "Norr" },
    { id: 2, name: "Beta", region: "Norr" },
    { id: 3, name: "Gamma", region: "Syd" },
  ];
  const treatments = [
    { id: 1, name: "Undersökning" },
    { id: 2, name: "Akut" },
  ];
  const pairs = [
    pair(1, 1, { web: web(20, 0), epr: 20, hidden: 0 }),
    pair(1, 2, { web: web(12, 1), epr: 12, hidden: 0 }),
    pair(2, 1, { web: web(4, 6), epr: 9, hidden: 5 }),
    pair(3, 2, { web: web(null), epr: 3, hidden: 3 }),
  ];

  it("By treatment sums the clinics in the filter", () => {
    const rows = treatmentRows({
      treatments,
      pairs,
      clinics: new Set([1, 2, 3]),
      spark: () => [1, 2],
      previous: () => [1, 1],
    });
    expect(rows.map((r) => [r.treatment.name, r.freeSlots, r.onlineAt, r.clinics, r.typicalWait])).toEqual([
      ["Undersökning", 24, 2, 3, { days: 3 }],
      ["Akut", 12, 1, 3, { days: 1 }],
    ]);
    expect(rows[0]?.change).toBe(50);
  });

  it("By treatment shows every treatment, also one no clinic has online", () => {
    const rows = treatmentRows({
      treatments: [...treatments, { id: 3, name: "Tandrengöring" }],
      pairs: [...pairs, pair(1, 3, { web: web(null), epr: 4, hidden: 4 })],
      clinics: new Set([1, 2, 3]),
      spark: () => [0, 0],
      previous: () => [null, null],
    });
    expect(rows.map((r) => [r.treatment.name, r.freeSlots, r.onlineAt, r.typicalWait, r.change])).toEqual([
      ["Undersökning", 24, 2, { days: 3 }, null],
      ["Akut", 12, 1, { days: 1 }, null],
      ["Tandrengöring", 0, 0, null, null],
    ]);
  });

  it("puts 0 on a measured day without a sum, from the day the treatment came to the app", () => {
    const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"];
    const sums = new Map<string, number | null>([["2026-11-04", null]]);
    const measured = new Set(["2026-11-01", "2026-11-02", "2026-11-04"]);
    // Not measured on the 3rd, and could not be measured on the 4th: no value either day.
    expect(treatmentValues(sums, days, measured, "2026-11-02")).toEqual([null, 0, null, null]);
    expect(treatmentValues(new Map([["2026-11-01", 7]]), days, measured, "2026-11-01")).toEqual([
      7,
      0,
      null,
      0,
    ]);
  });

  it("By clinic puts the weakest first", () => {
    const rows = clinicRows({
      clinics,
      treatments,
      pairs,
      snapshotEmpty: false,
      single: null,
      spark: () => [],
    });
    expect(rows.map((r) => [r.clinic.name, r.statuses.availability, r.online, r.fewest])).toEqual([
      ["Beta", "low", 1, { treatment: "Undersökning", slots: 4 }],
      ["Alfa", "good", 2, { treatment: "Akut", slots: 12 }],
      ["Gamma", "notOnline", 0, null],
    ]);
  });

  it("Clinics sorts by a column with the weakest first, and reverses", () => {
    const sorted = (key: "online" | "notOnline", desc = false) =>
      clinicListRows({ clinics, treatments, pairs, snapshotEmpty: false, sort: { key, desc } }).map(
        (r) => r.clinic.name,
      );
    expect(
      clinicListRows({ clinics, treatments, pairs, snapshotEmpty: false, sort: null }).map(
        (r) => r.clinic.name,
      ),
    ).toEqual(["Alfa", "Beta", "Gamma"]);
    expect(sorted("online")).toEqual(["Gamma", "Beta", "Alfa"]);
    expect(sorted("notOnline")).toEqual(["Beta", "Gamma", "Alfa"]);
    expect(sorted("notOnline", true)).toEqual(["Alfa", "Gamma", "Beta"]);
  });

  it("a clinic's page follows the rules for every column", () => {
    const rows = clinicTreatmentRows({
      clinicId: 3,
      treatments: [
        ...treatments,
        { id: 3, name: "Tandblekning" },
        { id: 4, name: "Implantat" },
        { id: 5, name: "Tandreglering" },
        { id: 6, name: "Blekning" },
      ],
      pairs: [
        ...pairs,
        pair(3, 1, { web: web(0, null), epr: 0, hidden: 0 }),
        pair(3, 3, { web: web(5, 2) }),
        pair(3, 4, { web: web(0, 35), epr: 2, hidden: 2 }),
        pair(3, 5, { web: web(0, 15), epr: 0, epr30: 4, hidden: 0 }),
        pair(3, 6, { web: web(0, null), epr: 0, epr30: 3, hidden: 0 }),
      ],
    });
    expect(rows.map((r) => r.firstSlot)).toEqual([null, null, null, "2026-12-07", "2026-11-17", null]);
    expect(
      rows.map((r) => [
        r.treatment.name,
        r.site,
        r.muntra,
        r.slotsInMuntra,
        r.slotsNotOnline,
        r.firstFree,
        r.availability,
        r.waitingTime,
      ]),
    ).toEqual([
      // Activated with 0 slots: Slots not online and First free slot stay empty.
      [
        "Undersökning",
        "notOnline",
        "activated",
        0,
        null,
        null,
        { kind: "noSlotsInMuntra", attention: false },
        null,
      ],
      // Not online, but Muntra has slots: all of them are not online.
      ["Akut", "notOnline", "activated", 3, 3, "zero", { kind: "slotsNotOnline", slots: 3 }, null],
      // Online but not activated in Muntra.
      [
        "Tandblekning",
        "online",
        "notActivated",
        null,
        null,
        { days: 2 },
        { kind: "noSlotsInMuntra", attention: true },
        "short",
      ],
      // A first slot after 14 days: its days, Muntra's slots within 14 days not online, and long.
      ["Implantat", "later", "activated", 2, 2, { days: 35 }, { kind: "slotsNotOnline", slots: 2 }, "long"],
      // A first slot after 14 days and nothing hidden: never "No slots in Muntra" (plan 4.6).
      ["Tandreglering", "later", "activated", 0, null, { days: 15 }, { kind: "noSlotsIn14Days" }, "long"],
      // Not online, but Muntra has slots after day 14: not "No slots in Muntra" either.
      ["Blekning", "notOnline", "activated", 0, null, null, { kind: "noSlotsIn14Days" }, null],
    ]);
  });

  it("Patient vs Muntra groups the rows per clinic, by name", () => {
    const groups = hiddenGroups({
      clinics,
      treatments,
      rows: [
        {
          clinicId: 3,
          treatmentId: 2,
          onSite: null,
          firstSlot: null,
          noneIn: null,
          inMuntra: 3,
          since: "2026-10-12",
        },
        {
          clinicId: 2,
          treatmentId: 1,
          onSite: 4,
          firstSlot: null,
          noneIn: null,
          inMuntra: 9,
          since: "2026-10-27",
        },
      ],
    });
    expect(groups.map((g) => [g.clinic.name, g.rows.map((r) => r.treatment.name)])).toEqual([
      ["Beta", ["Undersökning"]],
      ["Gamma", ["Akut"]],
    ]);
  });
});

describe("what could not be measured (plan 5.7)", () => {
  const unknown: WebValue = {
    status: "could_not_be_measured",
    slots14: null,
    slots30: null,
    firstFreeDays: null,
    firstFreeDate: null,
    searchedDays: 90,
    searchedToLimit: true,
    availability: null,
    waitingTime: null,
  };
  const clinics = [
    { id: 1, name: "Alfa", region: "Norr" },
    { id: 2, name: "Beta", region: "Syd" },
  ];
  const treatments = [{ id: 1, name: "Undersökning" }];

  it("makes a clinic's status n/a when any of its treatments couldn't be measured", () => {
    const statuses = clinicStatuses([pair(1, 1, { web: web(20) }), pair(1, 2, { web: unknown })]);
    expect(statuses).toEqual({
      availability: "unknown",
      waitingTime: "unknown",
      firstSlot: null,
      noneIn: null,
    });
    // Nothing online and nothing unknown is still Not online.
    expect(clinicStatuses([pair(1, 1, { web: web(null) })]).availability).toBe("notOnline");
  });

  it("makes By treatment's totals n/a, and By clinic's value n/a, for one unknown clinic", () => {
    const pairs = [pair(1, 1, { web: web(20, 0) }), pair(2, 1, { web: unknown })];
    const [row] = treatmentRows({
      treatments,
      pairs,
      clinics: new Set([1, 2]),
      spark: () => [],
      previous: () => [],
    });
    expect(row?.unknown).toBe(true);
    const byClinic = clinicRows({
      clinics,
      treatments,
      pairs,
      snapshotEmpty: false,
      single: 1,
      spark: () => [],
    });
    expect(byClinic.find((r) => r.clinic.id === 2)?.single).toMatchObject({ unknown: true });
    expect(byClinic.find((r) => r.clinic.id === 1)?.single).toMatchObject({ unknown: false, slots: 20 });
  });

  it("shows Month ahead as n/a instead of no slots", () => {
    const names = new Map(clinics.map((c) => [c.id, c]));
    expect(monthAhead([pair(1, 1, { web: web(10, 1, 30) }), pair(2, 1, { web: unknown })], names)).toEqual({
      kind: "unknown",
      clinics: 1,
    });
  });

  it("makes a clinic's slots not online n/a when a pair couldn't be compared", () => {
    expect(clinicSlotsNotOnline([pair(1, 1, { hidden: 3 }), pair(1, 2, { hidden: 0 })])).toBe(3);
    expect(clinicSlotsNotOnline([pair(1, 1, { hidden: 3 }), pair(1, 2, { hidden: null })])).toBeNull();
    const rows = clinicListRows({
      clinics,
      treatments,
      pairs: [pair(1, 1, { web: web(20), hidden: 0 }), pair(2, 1, { web: web(20), hidden: null })],
      snapshotEmpty: false,
      sort: { key: "notOnline", desc: false },
    });
    expect(rows.map((r) => [r.clinic.name, r.slotsNotOnline])).toEqual([
      ["Alfa", 0],
      ["Beta", null],
    ]);
    // n/a stays last when the column is reversed.
    const reversed = clinicListRows({
      clinics,
      treatments,
      pairs: [pair(1, 1, { web: web(20), hidden: 0 }), pair(2, 1, { web: web(20), hidden: null })],
      snapshotEmpty: false,
      sort: { key: "notOnline", desc: true },
    });
    expect(reversed.map((r) => r.clinic.name)).toEqual(["Alfa", "Beta"]);
  });
});
