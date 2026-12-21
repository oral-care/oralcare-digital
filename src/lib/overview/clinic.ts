import type { ClinicTreatmentRow } from "@/lib/availability/views";
import { OTHER, treatmentGroup, type SiteTreatment } from "@/lib/bookings/groups";
import type { TreatmentRow, WeekPoint } from "@/lib/bookings/figures";
import type { NpsTypeRow, NpsWeek } from "@/lib/nps/figures";

// A clinic's page in Clinic overview (plan 4.18): each treatment with its
// slots on oralcare.se, its new online bookings and its NPS on one line, and
// the weeks with both. The lines are oralcare.se's active treatments, which
// Muntra's booking types are counted as (plan 4.15). Pure.

export type TreatmentLine = {
  group: string;
  /** oralcare.se's treatment on the line; empty for a group of Muntra booking types only. */
  site: ClinicTreatmentRow[];
  created: number | null;
  nps: NpsTypeRow | null;
};

export function treatmentLines(input: {
  availability: ClinicTreatmentRow[] | null;
  bookings: TreatmentRow[] | null;
  nps: NpsTypeRow[] | null;
  site?: SiteTreatment[];
}): TreatmentLine[] {
  const lines = new Map<string, TreatmentLine>();
  const line = (group: string) => {
    const found = lines.get(group) ?? { group, site: [], created: null, nps: null };
    lines.set(group, found);
    return found;
  };
  for (const row of input.availability ?? [])
    line(treatmentGroup(row.treatment.name, null, OTHER, input.site)).site.push(row);
  for (const row of input.bookings ?? []) {
    if (row.created === 0) continue;
    const l = line(row.group);
    l.created = (l.created ?? 0) + row.created;
  }
  for (const row of input.nps ?? []) line(row.group).nps = row;
  // oralcare.se's treatments first, then by new bookings, then answers.
  return [...lines.values()].sort(
    (a, b) =>
      Number(b.site.length > 0) - Number(a.site.length > 0) ||
      (b.created ?? 0) - (a.created ?? 0) ||
      (b.nps?.scored ?? 0) - (a.nps?.scored ?? 0) ||
      a.group.localeCompare(b.group, "sv"),
  );
}

export type WeekLine = {
  week: string;
  created: number | null;
  visits: number | null;
  days: number;
  nps: NpsWeek | null;
};

/** The last weeks with new online bookings and NPS side by side, newest last. */
export function weekLines(bookings: WeekPoint[] | null, nps: NpsWeek[] | null, count: number): WeekLine[] {
  const weeks = new Map<string, WeekLine>();
  const at = (week: string) => {
    const found = weeks.get(week) ?? { week, created: null, visits: null, days: 7, nps: null };
    weeks.set(week, found);
    return found;
  };
  for (const w of bookings ?? [])
    Object.assign(at(w.week), { created: w.created, visits: w.visits, days: w.days });
  for (const w of nps ?? []) at(w.week).nps = w;
  return [...weeks.values()].sort((a, b) => (a.week < b.week ? -1 : 1)).slice(-count);
}
