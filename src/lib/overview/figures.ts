import type { ClinicAvailability, ClinicWaitingTime } from "@/lib/availability/figures";
import { per100, type BookingCounts } from "@/lib/bookings/figures";
import { emptyNps, FEW_ANSWERS, nps, type NpsCounts } from "@/lib/nps/figures";

// Clinic overview (plan 4.18): every clinic with its part from Availability,
// Booking statistics, NPS and Google Analytics, the signals that stand out,
// and the same per region. Only facts from the sources, never a cause. A part
// is null when the viewer doesn't have that view. Pure.

/** The limits for a signal (plan 4.18). */
export const RULES = {
  slotsNotOnline: 10,
  bookingsDownPercent: 30,
  bookingsDownFrom: 10,
  failed: 5,
  npsDownPoints: 5,
  detractors: 4,
  /** Needs attention: at least this many sources, or this many signals. */
  sources: 2,
  signals: 3,
  /** Shown before "Show all". */
  shown: 8,
} as const;

export type Source = "availability" | "bookings" | "nps";

export type Signal =
  | { source: "availability"; kind: "low" | "notOnline" | "longWait" }
  | { source: "availability"; kind: "noSlots14"; firstSlot: string | null }
  | { source: "availability"; kind: "slotsNotOnline"; slots: number }
  | { source: "bookings"; kind: "bookingsDown"; percent: number; before: number }
  | { source: "bookings"; kind: "failed"; count: number }
  | { source: "nps"; kind: "npsDown"; points: number; now: number }
  | { source: "nps"; kind: "detractors"; count: number };

export type AvailabilityPart = {
  status: ClinicAvailability;
  waiting: ClinicWaitingTime;
  /** Treatments online, of all on oralcare.se. */
  online: number;
  treatments: number;
  /** Null is n/a: it could not be compared. */
  slotsNotOnline: number | null;
  firstSlot: string | null;
};
export type BookingsPart = { now: BookingCounts; before: BookingCounts | null; visits: number };
export type NpsPart = { now: NpsCounts; before: NpsCounts | null };
export type GaPart = { newPatients: number; existing: number };

export type OverviewClinic = { id: number; name: string; region: string };

export type OverviewRow = {
  clinic: OverviewClinic;
  availability: AvailabilityPart | null;
  bookings: BookingsPart | null;
  nps: NpsPart | null;
  /** Google Analytics per clinic, when it has been fetched. */
  ga: GaPart | null;
  signals: Signal[];
};

/** A change in percent from before, or null without a before. */
export function percentChange(now: number, before: number | null): number | null {
  return before ? Math.round((100 * (now - before)) / before) : null;
}

/** What stands out for a clinic, source by source (plan 4.18). */
export function signalsOf(row: Omit<OverviewRow, "signals">): Signal[] {
  const signals: Signal[] = [];
  const a = row.availability;
  if (a) {
    if (a.status === "low") signals.push({ source: "availability", kind: "low" });
    if (a.status === "notOnline") signals.push({ source: "availability", kind: "notOnline" });
    if (a.status === "later" || a.status === "noneInWindow")
      signals.push({ source: "availability", kind: "noSlots14", firstSlot: a.firstSlot });
    if (a.waiting === "long") signals.push({ source: "availability", kind: "longWait" });
    if ((a.slotsNotOnline ?? 0) >= RULES.slotsNotOnline)
      signals.push({ source: "availability", kind: "slotsNotOnline", slots: a.slotsNotOnline ?? 0 });
  }
  const b = row.bookings;
  if (b) {
    const before = b.before?.created ?? 0;
    const change = percentChange(b.now.created, before);
    if (before >= RULES.bookingsDownFrom && change !== null && change <= -RULES.bookingsDownPercent)
      signals.push({ source: "bookings", kind: "bookingsDown", percent: -change, before });
    if (b.now.createFailed >= RULES.failed)
      signals.push({ source: "bookings", kind: "failed", count: b.now.createFailed });
  }
  const n = row.nps;
  if (n) {
    const now = nps(n.now);
    const before = n.before ? nps(n.before) : null;
    // Few answers swing too much to compare (plan 4.16).
    const enough = n.now.scored >= FEW_ANSWERS && (n.before?.scored ?? 0) >= FEW_ANSWERS;
    if (enough && now !== null && before !== null && before - now >= RULES.npsDownPoints)
      signals.push({ source: "nps", kind: "npsDown", points: before - now, now });
    if (n.now.detractors >= RULES.detractors)
      signals.push({ source: "nps", kind: "detractors", count: n.now.detractors });
  }
  return signals;
}

export function withSignals(row: Omit<OverviewRow, "signals">): OverviewRow {
  return { ...row, signals: signalsOf(row) };
}

export const sourcesOf = (row: OverviewRow): number => new Set(row.signals.map((s) => s.source)).size;

const byName = (a: OverviewRow, b: OverviewRow) => a.clinic.name.localeCompare(b.clinic.name, "sv");

/** Clinics where two sources, or three signals, show something; the most first. */
export function needsAttention(rows: OverviewRow[]): OverviewRow[] {
  return rows
    .filter((r) => sourcesOf(r) >= RULES.sources || r.signals.length >= RULES.signals)
    .sort((a, b) => sourcesOf(b) - sourcesOf(a) || b.signals.length - a.signals.length || byName(a, b));
}

export type Totals = {
  clinics: number;
  /** Clinics by availability status, and with short or long waiting time. */
  status: { good: number; mixed: number; low: number; notOnline: number; unknown: number };
  online: number;
  short: number;
  long: number;
  slotsNotOnline: number;
  bookings: BookingsPart | null;
  nps: NpsPart | null;
  ga: GaPart | null;
  signals: number;
};

function addBookings(total: BookingCounts, row: BookingCounts) {
  for (const k of Object.keys(total) as (keyof BookingCounts)[]) total[k] += row[k];
}
function addNps(total: NpsCounts, row: NpsCounts) {
  for (const k of Object.keys(total) as (keyof NpsCounts)[]) total[k] += row[k];
}
const emptyBookings = (): BookingCounts => ({
  created: 0,
  rescheduled: 0,
  cancelled: 0,
  createFailed: 0,
  rescheduleFailed: 0,
  cancelFailed: 0,
});

/** The sum of some clinics: a region, or all in the filter. Counts are added, never averaged. */
export function totalsOf(rows: OverviewRow[]): Totals {
  const status = { good: 0, mixed: 0, low: 0, notOnline: 0, unknown: 0 };
  let online = 0;
  let short = 0;
  let long = 0;
  let slotsNotOnline = 0;
  const withB = rows.filter((r) => r.bookings);
  const withN = rows.filter((r) => r.nps);
  const withG = rows.filter((r) => r.ga);
  const bNow = emptyBookings();
  const nNow = emptyNps();
  const bBefore = emptyBookings();
  const nBefore = emptyNps();
  let visits = 0;
  let bHasBefore = false;
  let nHasBefore = false;
  for (const r of rows) {
    const a = r.availability;
    if (a) {
      if (a.status === "good" || a.status === "mixed" || a.status === "low") status[a.status] += 1;
      else if (a.status === "unknown") status.unknown += 1;
      else status.notOnline += 1;
      if (a.status === "good" || a.status === "mixed" || a.status === "low") online += 1;
      if (a.waiting === "short") short += 1;
      if (a.waiting === "long") long += 1;
      slotsNotOnline += a.slotsNotOnline ?? 0;
    }
    if (r.bookings) {
      addBookings(bNow, r.bookings.now);
      visits += r.bookings.visits;
      if (r.bookings.before) {
        bHasBefore = true;
        addBookings(bBefore, r.bookings.before);
      }
    }
    if (r.nps) {
      addNps(nNow, r.nps.now);
      if (r.nps.before) {
        nHasBefore = true;
        addNps(nBefore, r.nps.before);
      }
    }
  }
  return {
    clinics: rows.length,
    status,
    online,
    short,
    long,
    slotsNotOnline,
    bookings: withB.length ? { now: bNow, before: bHasBefore ? bBefore : null, visits } : null,
    nps: withN.length ? { now: nNow, before: nHasBefore ? nBefore : null } : null,
    ga: withG.length
      ? {
          newPatients: withG.reduce((s, r) => s + (r.ga?.newPatients ?? 0), 0),
          existing: withG.reduce((s, r) => s + (r.ga?.existing ?? 0), 0),
        }
      : null,
    signals: rows.reduce((s, r) => s + r.signals.length, 0),
  };
}

/** Share of new patients in percent, or null without any. */
export const newShare = (ga: GaPart | null): number | null =>
  ga && ga.newPatients + ga.existing > 0 ? (100 * ga.newPatients) / (ga.newPatients + ga.existing) : null;

export type RegionRow = { region: string; rows: OverviewRow[]; totals: Totals };

/** One row per region, most new bookings first. */
export function regionRows(rows: OverviewRow[]): RegionRow[] {
  const by = new Map<string, OverviewRow[]>();
  for (const r of rows) by.set(r.clinic.region, [...(by.get(r.clinic.region) ?? []), r]);
  return [...by]
    .map(([region, list]) => ({ region, rows: list, totals: totalsOf(list) }))
    .sort(
      (a, b) =>
        (b.totals.bookings?.now.created ?? 0) - (a.totals.bookings?.now.created ?? 0) ||
        a.region.localeCompare(b.region, "sv"),
    );
}

export const OVERVIEW_SORTS = [
  "signals",
  "name",
  "availability",
  "wait",
  "online",
  "created",
  "per100",
  "failed",
  "nps",
  "detractors",
  "ga",
] as const;
export type OverviewSort = (typeof OVERVIEW_SORTS)[number];

const AVAILABILITY_ORDER: Record<ClinicAvailability, number> = {
  notOnline: 0,
  noneInWindow: 1,
  later: 2,
  low: 3,
  mixed: 4,
  good: 5,
  unknown: 6,
};
const WAIT_ORDER: Record<ClinicWaitingTime, number> = {
  long: 0,
  noneInWindow: 1,
  mixed: 2,
  short: 3,
  notOnline: 4,
  unknown: 5,
};

/**
 * The value a column sorts on; null sorts last whichever way. Signals sort
 * by sources, then signals. The weakest comes first when `desc` is false for
 * statuses, and the most first when `desc` is true for counts.
 */
function sortValue(row: OverviewRow, key: OverviewSort): number | string | null {
  switch (key) {
    case "signals":
      return sourcesOf(row) * 100 + row.signals.length;
    case "name":
      return row.clinic.name;
    case "availability":
      return row.availability ? AVAILABILITY_ORDER[row.availability.status] : null;
    case "wait":
      return row.availability ? WAIT_ORDER[row.availability.waiting] : null;
    case "online":
      return row.availability?.online ?? null;
    case "created":
      return row.bookings?.now.created ?? null;
    case "per100":
      return row.bookings ? per100(row.bookings.now.created, row.bookings.visits) : null;
    case "failed":
      return row.bookings?.now.createFailed ?? null;
    case "nps":
      return row.nps ? nps(row.nps.now) : null;
    case "detractors":
      return row.nps?.now.detractors ?? null;
    case "ga":
      return newShare(row.ga);
  }
}

export function sortRows(rows: OverviewRow[], key: OverviewSort, desc: boolean): OverviewRow[] {
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    const order =
      typeof x === "string" && typeof y === "string" ? x.localeCompare(y, "sv") : Number(x) - Number(y);
    return (desc ? -order : order) || byName(a, b);
  });
}

/** Which way a column sorts first: the most for counts and signals, the weakest for statuses. */
export const firstDesc = (key: OverviewSort): boolean =>
  !["name", "availability", "wait", "online", "nps"].includes(key);
