import { addDays, weekday } from "@/lib/time";

import { treatmentGroup, type SiteTreatment } from "./groups";

// Booking statistics' figures (plan 4.15), from the booking log's counts per
// day. Every function takes the days to count and the clinics to count, by
// their Muntra id, so the pages, the cards and the Excel file add up the same.
// Pure module.

export type DayRange = { from: string; to: string };
export const inRange = (day: string, range: DayRange) => day >= range.from && day <= range.to;

/** One day at one clinic. */
export type BookingDay = {
  day: string;
  clinic: string;
  created: number;
  rescheduled: number;
  cancelled: number;
  createFailed: number;
  rescheduleFailed: number;
  cancelFailed: number;
};
/** Successful bookings of one booking type, one day at one clinic. */
export type BookingTypeDay = {
  day: string;
  clinic: string;
  typeId: string | null;
  label: string | null;
  created: number;
  rescheduled: number;
  cancelled: number;
};
/** Successful bookings in one hour, one day at one clinic. */
export type BookingHour = {
  day: string;
  clinic: string;
  hour: number;
  created: number;
  rescheduled: number;
  cancelled: number;
};
export type FailureKind = "create" | "reschedule" | "cancel";
/** One failed attempt: the day and time in the market's time zone, the clinic, what it was and Muntra's code. */
export type Failure = { day: string; time: string; clinic: string; kind: FailureKind; code: string };
/** Visits in Muntra, one day at one clinic. */
export type VisitDay = { day: string; clinic: string; visits: number };

export type BookingCounts = Omit<BookingDay, "day" | "clinic">;
export const EVENTS = ["created", "rescheduled", "cancelled"] as const;
export type EventKey = (typeof EVENTS)[number];

const emptyCounts = (): BookingCounts => ({
  created: 0,
  rescheduled: 0,
  cancelled: 0,
  createFailed: 0,
  rescheduleFailed: 0,
  cancelFailed: 0,
});

function addTo(total: BookingCounts, row: BookingCounts) {
  total.created += row.created;
  total.rescheduled += row.rescheduled;
  total.cancelled += row.cancelled;
  total.createFailed += row.createFailed;
  total.rescheduleFailed += row.rescheduleFailed;
  total.cancelFailed += row.cancelFailed;
}

/** The counts for the clinics in the period. */
export function bookingTotals(rows: BookingDay[], range: DayRange, clinics: Set<string>): BookingCounts {
  const total = emptyCounts();
  for (const row of rows) if (clinics.has(row.clinic) && inRange(row.day, range)) addTo(total, row);
  return total;
}

/** The counts per clinic in the period; a clinic without a booking gets zeros. */
export function bookingsByClinic(
  rows: BookingDay[],
  range: DayRange,
  clinics: Set<string>,
): Map<string, BookingCounts> {
  const byClinic = new Map([...clinics].map((c) => [c, emptyCounts()]));
  for (const row of rows) {
    const total = byClinic.get(row.clinic);
    if (total && inRange(row.day, range)) addTo(total, row);
  }
  return byClinic;
}

/** Visits in Muntra per clinic in the period. */
export function visitsByClinic(rows: VisitDay[], range: DayRange, clinics: Set<string>): Map<string, number> {
  const byClinic = new Map([...clinics].map((c) => [c, 0]));
  for (const row of rows) {
    if (byClinic.has(row.clinic) && inRange(row.day, range)) {
      byClinic.set(row.clinic, byClinic.get(row.clinic)! + row.visits);
    }
  }
  return byClinic;
}

/** New online bookings per 100 visits, or null without visits. */
export const per100 = (created: number, visits: number): number | null =>
  visits > 0 ? (100 * created) / visits : null;

export type DayPoint = {
  day: string;
  created: number;
  rescheduled: number;
  cancelled: number;
  failed: number;
};

/** Every day from the first to the last, also days without a booking. */
export function bookingsPerDay(rows: BookingDay[], range: DayRange, clinics: Set<string>): DayPoint[] {
  const points = new Map<string, DayPoint>();
  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    points.set(day, { day, created: 0, rescheduled: 0, cancelled: 0, failed: 0 });
  }
  for (const row of rows) {
    const point = points.get(row.day);
    if (!point || !clinics.has(row.clinic)) continue;
    point.created += row.created;
    point.rescheduled += row.rescheduled;
    point.cancelled += row.cancelled;
    point.failed += row.createFailed + row.rescheduleFailed + row.cancelFailed;
  }
  return [...points.values()];
}

/** The Monday a day belongs to. */
export const weekStart = (day: string) => addDays(day, -weekday(day));

export type WeekPoint = DayPoint & { week: string; days: number; visits: number };

/** The days added up per week from Monday, with the week's visits and how many of its days are counted. */
export function bookingsPerWeek(days: DayPoint[], visits: VisitDay[], clinics: Set<string>): WeekPoint[] {
  const weeks = new Map<string, WeekPoint>();
  for (const d of days) {
    const week = weekStart(d.day);
    const w = weeks.get(week) ?? {
      ...d,
      day: week,
      week,
      days: 0,
      visits: 0,
      created: 0,
      rescheduled: 0,
      cancelled: 0,
      failed: 0,
    };
    w.created += d.created;
    w.rescheduled += d.rescheduled;
    w.cancelled += d.cancelled;
    w.failed += d.failed;
    w.days += 1;
    weeks.set(week, w);
  }
  for (const v of visits) {
    const w = weeks.get(weekStart(v.day));
    if (w && clinics.has(v.clinic) && days.some((d) => d.day === v.day)) w.visits += v.visits;
  }
  return [...weeks.values()];
}

export type TreatmentRow = {
  name: string;
  group: string;
  /** An active treatment on oralcare.se, shown also without bookings (plan 4.15). */
  site: boolean;
  created: number;
  rescheduled: number;
  cancelled: number;
};

/**
 * Successful bookings per treatment, or per Muntra booking type with the
 * treatment it counts as. Per treatment, every active treatment on oralcare.se
 * has a row, also one without bookings.
 */
export function bookingsByType(
  rows: BookingTypeDay[],
  range: DayRange,
  clinics: Set<string>,
  by: "treatment" | "type",
  site: SiteTreatment[] = [],
): TreatmentRow[] {
  const result = new Map<string, TreatmentRow>();
  const zero = { created: 0, rescheduled: 0, cancelled: 0 };
  if (by === "treatment")
    for (const s of site) result.set(s.name, { name: s.name, group: s.name, site: true, ...zero });
  for (const row of rows) {
    if (!clinics.has(row.clinic) || !inRange(row.day, range)) continue;
    const group = treatmentGroup(row.label, row.typeId, undefined, site);
    const name = by === "treatment" ? group : row.label?.trim() || "No name in Muntra";
    const t = result.get(name) ?? { name, group, site: false, ...zero };
    if (t.group !== group) t.group = "Mixed";
    t.created += row.created;
    t.rescheduled += row.rescheduled;
    t.cancelled += row.cancelled;
    result.set(name, t);
  }
  return [...result.values()];
}

export type Heat = Record<EventKey, number[][]>;

/** Successful bookings per weekday (Monday first) and hour. */
export function bookingHeat(rows: BookingHour[], range: DayRange, clinics: Set<string>): Heat {
  const grid = () => Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const heat: Heat = { created: grid(), rescheduled: grid(), cancelled: grid() };
  for (const row of rows) {
    if (!clinics.has(row.clinic) || !inRange(row.day, range)) continue;
    const dow = weekday(row.day);
    for (const key of EVENTS) heat[key][dow]![row.hour]! += row[key];
  }
  return heat;
}

/** The share made before 08, after 17 or at weekends, and the busiest weekday and hour. */
export function heatSummary(grid: number[][]): {
  total: number;
  outside: number | null;
  peak: { dow: number; hour: number } | null;
} {
  let total = 0;
  let outside = 0;
  let peak: { dow: number; hour: number; n: number } | null = null;
  grid.forEach((row, dow) =>
    row.forEach((n, hour) => {
      total += n;
      if (dow >= 5 || hour < 8 || hour >= 17) outside += n;
      if (n > 0 && (!peak || n > peak.n)) peak = { dow, hour, n };
    }),
  );
  const top = peak as { dow: number; hour: number; n: number } | null;
  return {
    total,
    outside: total ? (100 * outside) / total : null,
    peak: top ? { dow: top.dow, hour: top.hour } : null,
  };
}

/** The failures in the period at the clinics, newest first. */
export function failuresIn(
  failures: Failure[],
  range: DayRange,
  clinics: Set<string>,
  kind: FailureKind | "all" = "all",
): Failure[] {
  return failures
    .filter((f) => clinics.has(f.clinic) && inRange(f.day, range) && (kind === "all" || f.kind === kind))
    .sort((a, b) => (a.day + a.time < b.day + b.time ? 1 : -1));
}

/** A change in percent from the period before, or null when there is nothing to compare with. */
export function percentChange(now: number, before: number | null): number | null {
  if (before === null || before === 0) return null;
  return Math.round((100 * (now - before)) / before);
}
