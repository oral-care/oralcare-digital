import type { ClinicAvailability, ClinicWaitingTime } from "@/lib/availability/figures";
import { per100, type DayRange } from "@/lib/bookings/figures";
import { average, nps } from "@/lib/nps/figures";
import type { Sheet } from "@/lib/xlsx";

import {
  needsAttention,
  newShare,
  percentChange,
  regionRows,
  RULES,
  sourcesOf,
  totalsOf,
  type OverviewRow,
  type Signal,
  type Totals,
} from "./figures";

// Clinic overview as an Excel file (plan 4.17 and 4.18): when it was made,
// the period, every rule for a signal, and the clinics, regions and the
// clinics that need attention with the same figures as the page. No
// comments, no names of people and nothing from the sources but counts. Pure.

const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

const AVAILABILITY: Record<ClinicAvailability, string> = {
  good: "Good",
  low: "Low",
  mixed: "Mixed",
  notOnline: "Not online",
  later: "First slot later",
  noneInWindow: "None in 30 days",
  unknown: "n/a",
};
const WAITING: Record<ClinicWaitingTime, string> = {
  short: "Short",
  long: "Long",
  mixed: "Mixed",
  notOnline: "Not online",
  noneInWindow: "None in 30 days",
  unknown: "n/a",
};
const SOURCE = { availability: "Availability", bookings: "Bookings", nps: "NPS" } as const;

export function signalLabel(s: Signal): string {
  switch (s.kind) {
    case "low":
      return "Low availability";
    case "notOnline":
      return "Not online on oralcare.se";
    case "noSlots14":
      return s.firstSlot ? `No slots in 14 days, first slot ${s.firstSlot}` : "No slots in 14 days";
    case "longWait":
      return "Long waiting time";
    case "slotsNotOnline":
      return `${s.slots} slots not online`;
    case "bookingsDown":
      return `New bookings down ${s.percent}% from ${s.before}`;
    case "failed":
      return `${s.count} failed bookings`;
    case "npsDown":
      return `NPS down ${s.points} points, now ${s.now}`;
    case "detractors":
      return `${s.count} detractors`;
  }
}

const signalsText = (signals: Signal[]) =>
  signals.map((s) => `${SOURCE[s.source]}: ${signalLabel(s)}`).join("; ");

function figures(x: Totals | OverviewRow) {
  const b = x.bookings;
  const n = x.nps;
  return [
    b ? b.now.created : null,
    b?.before ? b.before.created : null,
    b ? percentChange(b.now.created, b.before?.created ?? null) : null,
    b ? r1(per100(b.now.created, b.visits)) : null,
    b ? b.now.createFailed : null,
    n ? nps(n.now) : null,
    n?.before ? nps(n.before) : null,
    n ? r1(average(n.now)) : null,
    n ? n.now.scored : null,
    n ? n.now.detractors : null,
    r1(newShare(x.ga)),
  ];
}
const FIGURE_HEADS = [
  "New online bookings",
  "Period before",
  "Change %",
  "Per 100 visits",
  "Failed new bookings",
  "NPS",
  "NPS period before",
  "Average score",
  "Answers",
  "Detractors",
  "New patients % (Google Analytics)",
];

export function overviewWorkbook(input: {
  created: string;
  market: string;
  range: DayRange;
  prev: DayRange | null;
  has: { availability: boolean; bookings: boolean; nps: boolean };
  rows: OverviewRow[];
}): Sheet[] {
  const { range, prev, rows, has } = input;
  const total = totalsOf(rows);
  const span = (r: DayRange | null) => (r ? `${r.from} to ${r.to}` : "Before the data starts");
  const shown = [has.availability && "Availability", has.bookings && "Booking statistics", has.nps && "NPS"]
    .filter(Boolean)
    .join(", ");

  return [
    {
      name: "Summary",
      widths: [34, 90],
      rows: [
        ["Clinic overview", input.market.toUpperCase()],
        ["File created", input.created],
        ["Chosen period", span(range)],
        ["Period before", span(prev)],
        ["Availability", "Today, for the next 14 days"],
        ["Sources", shown],
        ["Clinics", rows.length],
        ["New patients", "Google Analytics 4, shares only, when it has been fetched per clinic."],
        [],
        ["Signals", "Only facts from the sources, never a guessed cause."],
        [
          "Availability",
          `Low, Not online, no slots in 14 days, long waiting time, or at least ${RULES.slotsNotOnline} slots not online.`,
        ],
        [
          "Bookings",
          `New bookings down ${RULES.bookingsDownPercent}% or more from at least ${RULES.bookingsDownFrom}, or at least ${RULES.failed} failed new bookings.`,
        ],
        [
          "NPS",
          `Down at least ${RULES.npsDownPoints} points with 30 answers or more, or at least ${RULES.detractors} detractors.`,
        ],
        [
          "Needs attention",
          `Signals from at least ${RULES.sources} sources, or at least ${RULES.signals} signals.`,
        ],
        [],
        ["All clinics", null],
        ...FIGURE_HEADS.map((head, i) => [head, figures(total)[i] ?? null]),
      ],
    },
    {
      name: "Clinics",
      widths: [34, 16, 14, 14, 10, 12, 14, ...FIGURE_HEADS.map(() => 14), 10, 80],
      rows: [
        [
          "Clinic",
          "Region",
          "Availability",
          "Waiting time",
          "Online treatments",
          "Treatments",
          "Slots not online",
          ...FIGURE_HEADS,
          "Signals",
          "What stands out",
        ],
        ...rows.map((r) => {
          const a = r.availability;
          return [
            r.clinic.name,
            r.clinic.region,
            a ? AVAILABILITY[a.status] : null,
            a ? WAITING[a.waiting] : null,
            a ? a.online : null,
            a ? a.treatments : null,
            a ? a.slotsNotOnline : null,
            ...figures(r),
            r.signals.length,
            signalsText(r.signals),
          ];
        }),
      ],
    },
    {
      name: "Regions",
      widths: [20, 8, 8, 8, 8, 12, 12, ...FIGURE_HEADS.map(() => 14), 10],
      rows: [
        [
          "Region",
          "Clinics",
          "Good",
          "Mixed",
          "Low",
          "Not online",
          "Short waiting",
          ...FIGURE_HEADS,
          "Signals",
        ],
        ...regionRows(rows).map(({ region, totals: t }) => [
          region,
          t.clinics,
          t.status.good,
          t.status.mixed,
          t.status.low,
          t.status.notOnline,
          t.short,
          ...figures(t),
          t.signals,
        ]),
      ],
    },
    {
      name: "Needs attention",
      widths: [34, 16, 10, 10, 90],
      rows: [
        ["Clinic", "Region", "Sources", "Signals", "What stands out"],
        ...needsAttention(rows).map((r) => [
          r.clinic.name,
          r.clinic.region,
          sourcesOf(r),
          r.signals.length,
          signalsText(r.signals),
        ]),
      ],
    },
  ];
}
