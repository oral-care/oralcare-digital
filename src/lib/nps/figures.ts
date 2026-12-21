import { inRange, weekStart, type DayRange } from "@/lib/bookings/figures";
import { NO_TYPE, treatmentGroup, type SiteTreatment } from "@/lib/bookings/groups";
import { weekday } from "@/lib/time";

// NPS's figures (plan 4.16), from the visits in Muntra and the answers to the
// SMS after them, counted per day of the visit. The average score comes first,
// since patients answer from 0 to 10; NPS is the share who gave 9 or 10 minus
// the share who gave 0 to 6. Pure module.

/** Counts for some visits. */
export type NpsCounts = {
  visits: number;
  sent: number;
  responded: number;
  scored: number;
  promoters: number;
  passives: number;
  detractors: number;
  scoreSum: number;
  askedRecently: number;
  noPhone: number;
  otherRule: number;
  failed: number;
  followups: number;
  feedback: number;
};
export type NpsDay = NpsCounts & { day: string; clinic: string };
export type NpsScoreDay = { day: string; clinic: string; score: number; count: number };
export type NpsTypeDay = NpsCounts & { day: string; clinic: string; label: string | null };
export type NpsHourDay = NpsCounts & { day: string; clinic: string; hour: number };

/** Fewer answers than this and the score swings too much to compare (plan 4.16). */
export const FEW_ANSWERS = 30;

export const emptyNps = (): NpsCounts => ({
  visits: 0,
  sent: 0,
  responded: 0,
  scored: 0,
  promoters: 0,
  passives: 0,
  detractors: 0,
  scoreSum: 0,
  askedRecently: 0,
  noPhone: 0,
  otherRule: 0,
  failed: 0,
  followups: 0,
  feedback: 0,
});

const KEYS = Object.keys(emptyNps()) as (keyof NpsCounts)[];

/** Adds the counts only, so rows with a day, a name or a week keep them. */
function addTo(total: NpsCounts, row: NpsCounts) {
  for (const key of KEYS) total[key] += row[key];
}

/** NPS from -100 to 100, rounded, or null without answers. */
export const nps = (c: NpsCounts): number | null =>
  c.scored ? Math.round((100 * (c.promoters - c.detractors)) / c.scored) : null;
/** The average score from 0 to 10, or null without answers. */
export const average = (c: NpsCounts): number | null => (c.scored ? c.scoreSum / c.scored : null);
/** The share who answered, of those who got the SMS. */
export const responseRate = (c: NpsCounts): number | null => (c.sent ? (100 * c.responded) / c.sent : null);
/** A share of the answers, in percent. */
export const shareOf = (n: number, c: NpsCounts): number => (c.scored ? (100 * n) / c.scored : 0);

export function npsTotals(rows: NpsDay[], range: DayRange, clinics: Set<string>): NpsCounts {
  const total = emptyNps();
  for (const row of rows) if (clinics.has(row.clinic) && inRange(row.day, range)) addTo(total, row);
  return total;
}

export function npsByClinic(rows: NpsDay[], range: DayRange, clinics: Set<string>): Map<string, NpsCounts> {
  const byClinic = new Map([...clinics].map((c) => [c, emptyNps()]));
  for (const row of rows) {
    const total = byClinic.get(row.clinic);
    if (total && inRange(row.day, range)) addTo(total, row);
  }
  return byClinic;
}

/** Answers per score from 0 to 10. */
export function scoreCounts(rows: NpsScoreDay[], range: DayRange, clinics: Set<string>): number[] {
  const counts = Array<number>(11).fill(0);
  for (const row of rows) {
    if (clinics.has(row.clinic) && inRange(row.day, range) && row.score >= 0 && row.score <= 10) {
      counts[row.score]! += row.count;
    }
  }
  return counts;
}

export type NpsWeek = NpsCounts & { week: string };

/** The visits added up per week from Monday, all of the clinics. */
export function npsPerWeek(rows: NpsDay[], clinics: Set<string>): NpsWeek[] {
  const weeks = new Map<string, NpsWeek>();
  for (const row of rows) {
    if (!clinics.has(row.clinic)) continue;
    const week = weekStart(row.day);
    const w = weeks.get(week) ?? { week, ...emptyNps() };
    addTo(w, row);
    weeks.set(week, w);
  }
  return [...weeks.values()].sort((a, b) => (a.week < b.week ? -1 : 1));
}

/** `site`: an active treatment on oralcare.se, shown also without answers (plan 4.16). */
export type NpsTypeRow = NpsCounts & { name: string; group: string; site: boolean };

/**
 * The answers per treatment, or per Muntra booking type with the treatment it
 * counts as. Per treatment, every active treatment on oralcare.se has a row,
 * also one without answers.
 */
export function npsByType(
  rows: NpsTypeDay[],
  range: DayRange,
  clinics: Set<string>,
  by: "treatment" | "type",
  site: SiteTreatment[] = [],
): NpsTypeRow[] {
  const result = new Map<string, NpsTypeRow>();
  if (by === "treatment")
    for (const s of site) result.set(s.name, { name: s.name, group: s.name, site: true, ...emptyNps() });
  for (const row of rows) {
    if (!clinics.has(row.clinic) || !inRange(row.day, range)) continue;
    const group = treatmentGroup(row.label, null, NO_TYPE, site);
    const name = by === "treatment" ? group : row.label?.trim() || NO_TYPE;
    const t = result.get(name) ?? { name, group, site: false, ...emptyNps() };
    if (t.group !== group) t.group = "Mixed";
    addTo(t, row);
    result.set(name, t);
  }
  return [...result.values()].filter((t) => t.scored > 0 || t.site);
}

/** The answers per weekday of the visit (Monday first) and per hour. */
export function npsByTime(
  rows: NpsHourDay[],
  range: DayRange,
  clinics: Set<string>,
): { weekdays: NpsCounts[]; hours: Map<number, NpsCounts> } {
  const weekdays = Array.from({ length: 7 }, emptyNps);
  const hours = new Map<number, NpsCounts>();
  for (const row of rows) {
    if (!clinics.has(row.clinic) || !inRange(row.day, range)) continue;
    addTo(weekdays[weekday(row.day)]!, row);
    const h = hours.get(row.hour) ?? emptyNps();
    addTo(h, row);
    hours.set(row.hour, h);
  }
  return { weekdays, hours };
}

/** The NPS change in points from the period before, or null when there is nothing to compare with. */
export function pointsChange(now: NpsCounts, before: NpsCounts | null): number | null {
  const a = nps(now);
  const b = before ? nps(before) : null;
  return a === null || b === null ? null : a - b;
}
