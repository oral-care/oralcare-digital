import { describe, expect, it } from "vitest";

import { bookingWorkbook } from "./export";
import {
  bookingHeat,
  bookingsByClinic,
  bookingsByType,
  bookingsPerDay,
  bookingsPerWeek,
  bookingTotals,
  failuresIn,
  heatSummary,
  per100,
  weekStart,
  type BookingDay,
  type Failure,
} from "./figures";
import { NO_TYPE, treatmentGroup, type SiteTreatment } from "./groups";

const SITE: SiteTreatment[] = [
  { name: "Basundersökning av tandläkare", eprTreatmentId: "1" },
  { name: "Tandhygienistbehandling befintlig patient", eprTreatmentId: "887" },
  { name: "Tandrengöring hos tandhygienist", eprTreatmentId: "841" },
];

// Booking statistics' figures (plan 4.15 and 15.1).

const day = (d: string, clinic: string, created: number, extra: Partial<BookingDay> = {}): BookingDay => ({
  day: d,
  clinic,
  created,
  rescheduled: 0,
  cancelled: 0,
  createFailed: 0,
  rescheduleFailed: 0,
  cancelFailed: 0,
  ...extra,
});
const ALL = new Set(["1", "2"]);

describe("booking counts", () => {
  const rows = [
    day("2026-11-30", "1", 2, { rescheduled: 1 }),
    day("2026-12-01", "1", 3, { createFailed: 2 }),
    day("2026-12-01", "2", 1),
    day("2026-12-02", "3", 9),
  ];

  it("adds up the chosen clinics in the period only", () => {
    expect(bookingTotals(rows, { from: "2026-12-01", to: "2026-12-02" }, ALL)).toMatchObject({
      created: 4,
      createFailed: 2,
      rescheduled: 0,
    });
    expect(bookingTotals(rows, { from: "2026-11-01", to: "2026-12-31" }, new Set(["1"])).created).toBe(5);
  });

  it("gives every chosen clinic a row, also one without bookings", () => {
    const by = bookingsByClinic(rows, { from: "2026-12-02", to: "2026-12-02" }, ALL);
    expect([...by.keys()]).toEqual(["1", "2"]);
    expect(by.get("1")!.created).toBe(0);
  });

  it("fills every day and adds weeks from Monday with their visits", () => {
    const days = bookingsPerDay(rows, { from: "2026-11-29", to: "2026-12-02" }, ALL);
    expect(days.map((d) => [d.day, d.created, d.failed])).toEqual([
      ["2026-11-29", 0, 0],
      ["2026-11-30", 2, 0],
      ["2026-12-01", 4, 2],
      ["2026-12-02", 0, 0],
    ]);
    expect(weekStart("2026-12-02")).toBe("2026-11-30");
    const weeks = bookingsPerWeek(
      days,
      [
        { day: "2026-12-01", clinic: "1", visits: 40 },
        { day: "2026-12-01", clinic: "3", visits: 99 },
      ],
      ALL,
    );
    expect(weeks.map((w) => [w.week, w.days, w.created, w.visits])).toEqual([
      ["2026-11-23", 1, 0, 0],
      ["2026-11-30", 3, 6, 40],
    ]);
  });

  it("gives online bookings per 100 visits, and none without visits", () => {
    expect(per100(4, 100)).toBe(4);
    expect(per100(4, 0)).toBeNull();
  });
});

describe("treatments", () => {
  it("counts Muntra's default procedures as our treatments and groups clinics' own types by name", () => {
    expect(treatmentGroup("Basundersökning av tandläkare", "default-procedure-1")).toBe("Basundersökning");
    expect(treatmentGroup("US 30", "4149-bookingtype-62")).toBe("Basundersökning");
    expect(treatmentGroup("Hygienistbesök", null)).toBe("Tandhygienist");
    expect(treatmentGroup("Dep", null)).toBe("Tandhygienist");
    expect(treatmentGroup("Akut värk", null)).toBe("Akut");
    expect(treatmentGroup("Cerek", null)).toBe("Other");
    expect(treatmentGroup(null, null, NO_TYPE)).toBe(NO_TYPE);
    // With oralcare.se's treatments: their names, by Muntra id, by the same name or by the rules.
    expect(treatmentGroup(null, "default-procedure-887", undefined, SITE)).toBe(
      "Tandhygienistbehandling befintlig patient",
    );
    expect(treatmentGroup("tandrengöring hos tandhygienist", "7-bookingtype-1", undefined, SITE)).toBe(
      "Tandrengöring hos tandhygienist",
    );
    expect(treatmentGroup("US 30", null, undefined, SITE)).toBe("Basundersökning av tandläkare");
    // A rule whose treatment isn't active keeps its own name.
    expect(treatmentGroup("Akut värk", null, undefined, SITE)).toBe("Akut");
  });

  it("adds up by treatment or by booking type with what it counts as", () => {
    const types = [
      {
        day: "2026-12-01",
        clinic: "1",
        typeId: "default-procedure-1",
        label: "Basundersökning av tandläkare",
        created: 2,
        rescheduled: 0,
        cancelled: 0,
      },
      {
        day: "2026-12-01",
        clinic: "1",
        typeId: "x-59",
        label: "US 30",
        created: 0,
        rescheduled: 3,
        cancelled: 1,
      },
      {
        day: "2026-12-01",
        clinic: "3",
        typeId: "x-59",
        label: "US 30",
        created: 0,
        rescheduled: 5,
        cancelled: 0,
      },
    ];
    const range = { from: "2026-12-01", to: "2026-12-01" };
    expect(bookingsByType(types, range, ALL, "treatment")).toEqual([
      {
        name: "Basundersökning",
        group: "Basundersökning",
        site: false,
        created: 2,
        rescheduled: 3,
        cancelled: 1,
      },
    ]);
    expect(bookingsByType(types, range, ALL, "type").map((r) => [r.name, r.group])).toEqual([
      ["Basundersökning av tandläkare", "Basundersökning"],
      ["US 30", "Basundersökning"],
    ]);
  });

  it("counts as oralcare.se's active treatments, each with a row also without bookings", () => {
    const types = [
      // A new booking on oralcare.se: Muntra's default procedure for the treatment.
      {
        day: "2026-12-01",
        clinic: "1",
        typeId: "default-procedure-887",
        label: null,
        created: 2,
        rescheduled: 0,
        cancelled: 0,
      },
      {
        day: "2026-12-01",
        clinic: "1",
        typeId: "x-59",
        label: "US 30",
        created: 0,
        rescheduled: 3,
        cancelled: 0,
      },
      {
        day: "2026-12-01",
        clinic: "1",
        typeId: "x-60",
        label: "Lagning 60",
        created: 0,
        rescheduled: 1,
        cancelled: 0,
      },
    ];
    const range = { from: "2026-12-01", to: "2026-12-01" };
    const rows = bookingsByType(types, range, ALL, "treatment", SITE);
    expect(rows.map((r) => [r.name, r.site, r.created + r.rescheduled + r.cancelled])).toEqual([
      ["Basundersökning av tandläkare", true, 3],
      ["Tandhygienistbehandling befintlig patient", true, 2],
      ["Tandrengöring hos tandhygienist", true, 0],
      ["Lagning", false, 1],
    ]);
    expect(bookingsByType(types, range, ALL, "type", SITE).map((r) => [r.name, r.group])).toContainEqual([
      "US 30",
      "Basundersökning av tandläkare",
    ]);
  });
});

describe("when patients book", () => {
  it("puts bookings on Monday first and finds the share outside office hours", () => {
    // 2026-12-07 is a Monday, 2026-12-12 a Saturday.
    const heat = bookingHeat(
      [
        { day: "2026-12-07", clinic: "1", hour: 9, created: 3, rescheduled: 1, cancelled: 0 },
        { day: "2026-12-12", clinic: "1", hour: 10, created: 1, rescheduled: 0, cancelled: 0 },
      ],
      { from: "2026-12-01", to: "2026-12-31" },
      ALL,
    );
    expect(heat.created[0]![9]).toBe(3);
    expect(heat.created[5]![10]).toBe(1);
    expect(heatSummary(heat.created)).toEqual({ total: 4, outside: 25, peak: { dow: 0, hour: 9 } });
  });
});

describe("failed bookings", () => {
  it("keeps the chosen kind in the period, newest first", () => {
    const failures: Failure[] = [
      { day: "2026-12-01", time: "09:00", clinic: "1", kind: "create", code: "muntra_422" },
      { day: "2026-12-02", time: "08:00", clinic: "1", kind: "reschedule", code: "muntra_422" },
      { day: "2026-12-02", time: "10:00", clinic: "1", kind: "create", code: "muntra_422" },
      { day: "2026-12-02", time: "11:00", clinic: "3", kind: "create", code: "muntra_422" },
    ];
    const range = { from: "2026-12-01", to: "2026-12-02" };
    expect(failuresIn(failures, range, ALL).map((f) => f.time)).toEqual(["10:00", "08:00", "09:00"]);
    expect(failuresIn(failures, range, ALL, "create").map((f) => f.time)).toEqual(["10:00", "09:00"]);
  });
});

describe("the Excel file", () => {
  it("says when it was made and which period, and names clinics and Muntra's reason", () => {
    const sheets = bookingWorkbook({
      created: "2026-12-12 16:25",
      market: "se",
      first: "2026-12-01",
      today: "2026-12-02",
      range: { from: "2026-12-01", to: "2026-12-02" },
      prev: null,
      clinics: [
        { name: "Oral Care Alfa", region: "Norr", epr: "1" },
        { name: "Oral Care Beta", region: "Norr", epr: null },
      ],
      days: [day("2026-12-01", "1", 2, { createFailed: 1 })],
      types: [],
      hours: [],
      failures: [{ day: "2026-12-01", time: "09:00", clinic: "1", kind: "create", code: "muntra_422" }],
      visits: [{ day: "2026-12-01", clinic: "1", visits: 50 }],
      ga: null,
    });
    expect(sheets.map((s) => s.name)).toEqual([
      "About",
      "Summary",
      "Clinics",
      "Per day",
      "Per week",
      "Treatments",
      "Booking types",
      "Hours",
      "Google Analytics",
      "Failed bookings",
    ]);
    expect(sheets[0]!.rows).toContainEqual(["File created", "2026-12-12 16:25"]);
    expect(sheets[2]!.rows[2]).toEqual(["Oral Care Beta", "Norr", null, "Not online"]);
    expect(sheets[1]!.rows).toContainEqual(["New online bookings per 100 visits", 4, null, null]);
    expect(sheets.at(-1)!.rows[1]).toEqual([
      "2026-12-01",
      "09:00",
      "Oral Care Alfa",
      "Norr",
      "New booking",
      "Not logged",
      "Muntra said no (422)",
    ]);
  });
});
