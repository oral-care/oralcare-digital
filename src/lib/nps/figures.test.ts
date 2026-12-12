import { describe, expect, it } from "vitest";

import { npsWorkbook } from "./export";
import {
  average,
  emptyNps,
  FEW_ANSWERS,
  nps,
  npsByTime,
  npsByType,
  npsPerWeek,
  npsTotals,
  responseRate,
  scoreCounts,
  shareOf,
  type NpsDay,
} from "./figures";

// NPS's figures (plan 4.16 and 15.1).

const row = (day: string, clinic: string, scores: number[], extra: Partial<NpsDay> = {}): NpsDay => ({
  ...emptyNps(),
  day,
  clinic,
  visits: scores.length * 2,
  sent: scores.length + 1,
  responded: scores.length,
  scored: scores.length,
  promoters: scores.filter((s) => s >= 9).length,
  passives: scores.filter((s) => s === 7 || s === 8).length,
  detractors: scores.filter((s) => s <= 6).length,
  scoreSum: scores.reduce((a, b) => a + b, 0),
  ...extra,
});
const ALL = new Set(["1", "2"]);

describe("the score", () => {
  it("shows the average from 0 to 10 and NPS from -100 to 100", () => {
    const c = npsTotals(
      [row("2026-12-01", "1", [10, 10, 9, 8, 3]), row("2026-12-01", "3", [0])],
      { from: "2026-12-01", to: "2026-12-01" },
      ALL,
    );
    expect(average(c)).toBe(8);
    // 3 of 5 gave 9 or 10, 1 of 5 gave 0 to 6: 60 minus 20.
    expect(nps(c)).toBe(40);
    expect(shareOf(c.promoters, c)).toBe(60);
    expect(responseRate(c)).toBeCloseTo((100 * 5) / 6);
  });

  it("has no score without answers", () => {
    expect(nps(emptyNps())).toBeNull();
    expect(average(emptyNps())).toBeNull();
    expect(FEW_ANSWERS).toBe(30);
  });

  it("counts answers per score and adds weeks from Monday", () => {
    expect(
      scoreCounts(
        [
          { day: "2026-12-01", clinic: "1", score: 10, count: 4 },
          { day: "2026-12-01", clinic: "3", score: 0, count: 9 },
        ],
        { from: "2026-12-01", to: "2026-12-01" },
        ALL,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4]);
    expect(
      npsPerWeek([row("2026-12-01", "1", [10]), row("2026-12-07", "2", [9])], ALL).map((w) => [
        w.week,
        w.scored,
      ]),
    ).toEqual([
      ["2026-11-30", 1],
      ["2026-12-07", 1],
    ]);
  });

  it("groups visits by treatment, with no type as its own row", () => {
    const types = [
      { ...row("2026-12-01", "1", [10]), label: "Hygienistbesök" },
      { ...row("2026-12-01", "1", [3]), label: null },
    ];
    expect(
      npsByType(types, { from: "2026-12-01", to: "2026-12-01" }, ALL, "treatment").map((r) => [
        r.name,
        nps(r),
      ]),
    ).toEqual([
      ["Tandhygienist", 100],
      ["No type in Muntra", -100],
    ]);
  });

  it("puts visits on their weekday, Monday first, and their hour", () => {
    const times = npsByTime(
      [{ ...row("2026-12-07", "1", [10]), hour: 9 }],
      { from: "2026-12-01", to: "2026-12-31" },
      ALL,
    );
    expect(times.weekdays[0]!.scored).toBe(1);
    expect(times.hours.get(9)!.scored).toBe(1);
  });
});

describe("the Excel file", () => {
  it("says when it was made and holds no comments, caregivers or phone numbers", () => {
    const sheets = npsWorkbook({
      created: "2026-12-12 16:25",
      market: "se",
      first: "2026-12-01",
      today: "2026-12-02",
      range: { from: "2026-12-01", to: "2026-12-02" },
      prev: null,
      clinics: [{ name: "Oral Care Alfa", region: "Norr", epr: "1" }],
      days: [row("2026-12-01", "1", [10, 9, 3])],
      scores: [{ day: "2026-12-01", clinic: "1", score: 10, count: 1 }],
      types: [],
      hours: [],
    });
    expect(sheets.map((s) => s.name)).toEqual([
      "About",
      "Summary",
      "Clinics",
      "Per week",
      "Scores",
      "Treatments",
      "Booking types",
      "Visit time",
    ]);
    expect(sheets[1]!.rows[1]).toEqual(["Average score", 7.3, null, 7.3]);
    expect(JSON.stringify(sheets)).not.toMatch(/caregiver_name|phone_hash|response_body/i);
  });
});
