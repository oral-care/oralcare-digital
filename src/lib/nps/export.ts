import type { Sheet } from "@/lib/xlsx";

import type { DayRange } from "../bookings/figures";
import {
  average,
  npsByClinic,
  npsByTime,
  npsByType,
  npsPerWeek,
  npsTotals,
  responseRate,
  scoreCounts,
  nps,
  type NpsCounts,
  type NpsDay,
  type NpsHourDay,
  type NpsScoreDay,
  type NpsTypeDay,
} from "./figures";
import type { SiteTreatment } from "@/lib/bookings/groups";

// NPS as an Excel file (plan 4.17): when it was made, which period each part
// covers, and the same figures as the pages. No comments, no caregivers, no
// phone numbers and no patient ids. Pure.

export type ExportClinic = { name: string; region: string; epr: string | null };

const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hh = (h: number) => String(h % 24).padStart(2, "0");

export function npsWorkbook(input: {
  created: string;
  market: string;
  first: string;
  today: string;
  range: DayRange;
  prev: DayRange | null;
  clinics: ExportClinic[];
  days: NpsDay[];
  scores: NpsScoreDay[];
  types: NpsTypeDay[];
  hours: NpsHourDay[];
  /** The active treatments on oralcare.se, each with a row (plan 4.16). */
  site?: SiteTreatment[];
}): Sheet[] {
  const { range, prev, clinics } = input;
  const all = { from: input.first, to: input.today };
  const epr = new Set(clinics.flatMap((c) => (c.epr ? [c.epr] : [])));
  const span = (r: DayRange | null) => (r ? `${r.from} to ${r.to}` : "Before the answers start");
  const T = {
    now: npsTotals(input.days, range, epr),
    before: prev ? npsTotals(input.days, prev, epr) : null,
    since: npsTotals(input.days, all, epr),
  };
  const row = (label: string, f: (c: NpsCounts) => number | null) => [
    label,
    f(T.now),
    T.before ? f(T.before) : null,
    f(T.since),
  ];
  const clinicCells = (c: NpsCounts | undefined) =>
    c
      ? [
          r1(average(c)),
          nps(c),
          c.scored,
          c.promoters,
          c.passives,
          c.detractors,
          r1(responseRate(c)),
          c.visits,
        ]
      : [null, null, null, null, null, null, null, null];
  const head = (p: string) => [
    `Average, ${p}`,
    `NPS, ${p}`,
    `Answers, ${p}`,
    `9 to 10, ${p}`,
    `7 to 8, ${p}`,
    `0 to 6, ${p}`,
    `Response rate %, ${p}`,
    `Visits, ${p}`,
  ];
  const byNow = npsByClinic(input.days, range, epr);
  const byBefore = prev ? npsByClinic(input.days, prev, epr) : null;
  const bySince = npsByClinic(input.days, all, epr);
  const typeRows = (by: "treatment" | "type") => {
    const now = new Map(npsByType(input.types, range, epr, by, input.site).map((r) => [r.name, r]));
    return npsByType(input.types, all, epr, by, input.site)
      .sort((a, b) => b.scored - a.scored)
      .map((s) => {
        const p = now.get(s.name);
        return [
          s.name,
          ...(by === "type" ? [s.group] : []),
          p ? r1(average(p)) : null,
          p ? nps(p) : null,
          p?.scored ?? 0,
          r1(average(s)),
          nps(s),
          s.scored,
        ];
      });
  };
  const typeHead = [
    "Average, chosen period",
    "NPS, chosen period",
    "Answers, chosen period",
    "Average since start",
    "NPS since start",
    "Answers since start",
  ];
  const times = npsByTime(input.hours, range, epr);
  const scoresNow = scoreCounts(input.scores, range, epr);
  const scoresAll = scoreCounts(input.scores, all, epr);

  return [
    {
      name: "About",
      widths: [22, 100],
      rows: [
        [`Oral Care NPS, ${input.market.toUpperCase()}`],
        ["File created", input.created],
        ["Visits", `Visits in Muntra ${input.first} to ${input.today}, by the day of the visit`],
        ["Chosen period", span(range)],
        ["Period before", span(prev)],
        ["Answers", "The score from 0 to 10 in the SMS patients get after the visit"],
        ["Not included", "Patients' comments, caregivers' names and ids, phone numbers and patient ids"],
        ["Average score", "The average of all scores from 0 to 10"],
        ["NPS", "Share of answers 9 to 10 minus share of answers 0 to 6, from -100 to 100"],
        ["Response rate", "Patients who answered, of those who got the SMS"],
      ],
    },
    {
      name: "Summary",
      widths: [34, 16, 16, 16],
      rows: [
        ["", `Chosen period, ${span(range)}`, "Period before", "Since start"],
        row("Average score", (c) => r1(average(c))),
        row("NPS", (c) => nps(c)),
        row("Answers", (c) => c.scored),
        row("9 to 10", (c) => c.promoters),
        row("7 to 8", (c) => c.passives),
        row("0 to 6", (c) => c.detractors),
        row("Response rate %", (c) => r1(responseRate(c))),
        row("Visits", (c) => c.visits),
        row("Got the SMS", (c) => c.sent),
        row("Not asked: asked recently", (c) => c.askedRecently),
        row("Not asked: no mobile number", (c) => c.noPhone),
        row("Not asked: other rule", (c) => c.otherRule),
        row("Could not send", (c) => c.failed),
        row("Follow-up SMS to detractors", (c) => c.followups),
        row("Feedback written", (c) => c.feedback),
      ],
    },
    {
      name: "Clinics",
      widths: [30, 14, 10, ...Array<number>(24).fill(12)],
      rows: [
        [
          "Clinic",
          "Region",
          "Muntra id",
          ...head("chosen period"),
          ...head("period before"),
          ...head("since start"),
        ],
        ...clinics.map((c) =>
          c.epr && bySince.get(c.epr)?.visits
            ? [
                c.name,
                c.region,
                c.epr,
                ...clinicCells(byNow.get(c.epr)),
                ...clinicCells(byBefore?.get(c.epr)),
                ...clinicCells(bySince.get(c.epr)),
              ]
            : [c.name, c.region, null, "No data"],
        ),
      ],
    },
    {
      name: "Per week",
      widths: [12, 10, 8, 10, 10, 10, 10, 10, 12, 14],
      rows: [
        [
          "Week from",
          "Average",
          "NPS",
          "Answers",
          "9 to 10",
          "7 to 8",
          "0 to 6",
          "Visits",
          "Got the SMS",
          "Response rate %",
        ],
        ...npsPerWeek(input.days, epr).map((w) => [
          w.week,
          r1(average(w)),
          nps(w),
          w.scored,
          w.promoters,
          w.passives,
          w.detractors,
          w.visits,
          w.sent,
          r1(responseRate(w)),
        ]),
      ],
    },
    {
      name: "Scores",
      widths: [8, 22, 22],
      rows: [
        ["Score", "Answers, chosen period", "Answers since start"],
        ...scoresAll.map((n, s) => [s, scoresNow[s] ?? 0, n]),
      ],
    },
    {
      name: "Treatments",
      widths: [28, 14, 12, 14, 14, 12, 14],
      rows: [["Treatment", ...typeHead], ...typeRows("treatment")],
    },
    {
      name: "Booking types",
      widths: [30, 26, 14, 12, 14, 14, 12, 14],
      rows: [["Muntra booking type", "Counted as", ...typeHead], ...typeRows("type")],
    },
    {
      name: "Visit time",
      widths: [14, 10, 8, 10],
      rows: [
        [`Visits ${span(range)}`],
        ["Weekday", "Average", "NPS", "Answers"],
        ...times.weekdays.map((c, i) => [DAYS[i]!, r1(average(c)), nps(c), c.scored]),
        [],
        ["Hour", "Average", "NPS", "Answers"],
        ...[...times.hours.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([h, c]) => [`${hh(h)}-${hh(h + 1)}`, r1(average(c)), nps(c), c.scored]),
      ],
    },
  ];
}
