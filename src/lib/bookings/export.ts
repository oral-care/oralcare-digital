import type { Sheet } from "@/lib/xlsx";

import {
  bookingHeat,
  bookingsByClinic,
  bookingsByType,
  bookingsPerDay,
  bookingsPerWeek,
  bookingTotals,
  failuresIn,
  per100,
  visitsByClinic,
  type BookingDay,
  type BookingHour,
  type BookingTypeDay,
  type DayRange,
  type Failure,
  type VisitDay,
} from "./figures";
import type { GaBookings } from "./ga";
import type { SiteTreatment } from "@/lib/bookings/groups";

// Booking statistics as an Excel file (plan 4.17): when it was made, which
// period each part covers, and the same figures as the pages. No names of
// people, no phone numbers and nothing from the source but counts. Pure.

export type ExportClinic = { name: string; region: string; epr: string | null };

const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const KIND = { create: "New booking", reschedule: "Reschedule", cancel: "Cancellation" } as const;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hh = (h: number) => String(h % 24).padStart(2, "0");

export function bookingWorkbook(input: {
  created: string;
  market: string;
  first: string;
  today: string;
  range: DayRange;
  prev: DayRange | null;
  clinics: ExportClinic[];
  days: BookingDay[];
  types: BookingTypeDay[];
  hours: BookingHour[];
  failures: Failure[];
  visits: VisitDay[];
  ga: GaBookings | null;
  /** The active treatments on oralcare.se, each with a row (plan 4.15). */
  site?: SiteTreatment[];
}): Sheet[] {
  const { range, prev, clinics } = input;
  const all = { from: input.first, to: input.today };
  const epr = new Set(clinics.flatMap((c) => (c.epr ? [c.epr] : [])));
  const now = bookingTotals(input.days, range, epr);
  const before = prev ? bookingTotals(input.days, prev, epr) : null;
  const since = bookingTotals(input.days, all, epr);
  const visits = [...visitsByClinic(input.visits, range, epr).values()].reduce((s, n) => s + n, 0);
  const span = (r: DayRange | null) => (r ? `${r.from} to ${r.to}` : "Before the booking log starts");
  const row = (label: string, pick: (c: typeof now) => number) => [
    label,
    pick(now),
    before ? pick(before) : null,
    pick(since),
  ];

  const byClinic = bookingsByClinic(input.days, range, epr);
  const byClinicBefore = prev ? bookingsByClinic(input.days, prev, epr) : null;
  const byClinicSince = bookingsByClinic(input.days, all, epr);
  const visitsBy = visitsByClinic(input.visits, range, epr);
  const days = bookingsPerDay(input.days, all, epr);
  const weeks = bookingsPerWeek(days, input.visits, epr);
  const merge = (by: "treatment" | "type") => {
    const a = new Map(bookingsByType(input.types, range, epr, by, input.site).map((r) => [r.name, r]));
    return bookingsByType(input.types, all, epr, by, input.site)
      .sort((x, y) => y.created + y.rescheduled + y.cancelled - (x.created + x.rescheduled + x.cancelled))
      .map((s) => {
        const p = a.get(s.name);
        const lead = by === "type" ? [s.name, s.group] : [s.name];
        return [
          ...lead,
          p?.created ?? 0,
          p?.rescheduled ?? 0,
          p?.cancelled ?? 0,
          s.created,
          s.rescheduled,
          s.cancelled,
        ];
      });
  };
  const heat = bookingHeat(input.hours, range, epr);
  const failures = failuresIn(input.failures, range, epr);
  const nameOf = new Map(clinics.flatMap((c) => (c.epr ? [[c.epr, c] as const] : [])));
  const typeHead = [
    "New bookings, chosen period",
    "Rescheduled, chosen period",
    "Cancelled, chosen period",
    "New bookings since start",
    "Rescheduled since start",
    "Cancelled since start",
  ];

  const sheets: Sheet[] = [
    {
      name: "About",
      widths: [26, 100],
      rows: [
        [`Oral Care booking statistics, ${input.market.toUpperCase()}`],
        ["File created", input.created],
        ["Bookings", `Bookings on oralcare.se, ${input.first} to ${input.today}`],
        ["Chosen period", span(range)],
        ["Period before", span(prev)],
        ["Clinics", clinics.length === 0 ? "None" : `${clinics.length} clinics`],
        ["Visits", "All visits in Muntra in the chosen period"],
        [
          "New patients and channels",
          input.ga
            ? `Google Analytics 4, ${input.ga.from} to ${input.ga.to}, fetched manually on ${input.ga.fetched}. Shares only, since Google Analytics only sees visitors who accepted cookies.`
            : "Not fetched from Google Analytics yet",
        ],
        [
          "Automatic fetching",
          "Google Analytics is fetched automatically when Oral Care Database is in place, planned for Q1 2027.",
        ],
        ["New bookings", "Made online on oralcare.se and confirmed by Muntra"],
        ["Rescheduled and Cancelled", "Done online on oralcare.se and confirmed by Muntra"],
        ["Failed", "Muntra said no to the attempt. The treatment is not logged for failed attempts."],
        [
          "Per 100 visits",
          "New online bookings per 100 visits in Muntra in the same period. Not the share of visits booked online.",
        ],
      ],
    },
    {
      name: "Summary",
      widths: [36, 16, 16, 16],
      rows: [
        ["", `Chosen period, ${span(range)}`, "Period before", "Since start"],
        row("New bookings", (c) => c.created),
        row("Rescheduled", (c) => c.rescheduled),
        row("Cancelled", (c) => c.cancelled),
        row("Failed new bookings", (c) => c.createFailed),
        row("Failed reschedules", (c) => c.rescheduleFailed),
        row("Failed cancellations", (c) => c.cancelFailed),
        ["Visits in Muntra", visits, null, null],
        ["New online bookings per 100 visits", r1(per100(now.created, visits)), null, null],
      ],
    },
    {
      name: "Clinics",
      widths: [32, 14, 12, 14, 14, 10, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14],
      rows: [
        [
          "Clinic",
          "Region",
          "Muntra id",
          "New bookings, chosen period",
          "New bookings, period before",
          "Change %",
          "Rescheduled",
          "Cancelled",
          "Failed new bookings",
          "Failed reschedules",
          "Visits in Muntra",
          "Per 100 visits",
          "New bookings since start",
          "Rescheduled since start",
          "Cancelled since start",
          "Failed new bookings since start",
        ],
        ...clinics.map((c) => {
          const n = c.epr ? byClinic.get(c.epr) : undefined;
          if (!c.epr || !n) return [c.name, c.region, null, "Not online"];
          const b = byClinicBefore?.get(c.epr);
          const s = byClinicSince.get(c.epr)!;
          const v = visitsBy.get(c.epr) ?? 0;
          return [
            c.name,
            c.region,
            c.epr,
            n.created,
            b ? b.created : null,
            b && b.created ? Math.round((100 * (n.created - b.created)) / b.created) : null,
            n.rescheduled,
            n.cancelled,
            n.createFailed,
            n.rescheduleFailed,
            v,
            r1(per100(n.created, v)),
            s.created,
            s.rescheduled,
            s.cancelled,
            s.createFailed,
          ];
        }),
      ],
    },
    {
      name: "Per day",
      widths: [12, 14, 12, 12, 10],
      rows: [
        ["Date", "New bookings", "Rescheduled", "Cancelled", "Failed"],
        ...days.map((d) => [d.day, d.created, d.rescheduled, d.cancelled, d.failed]),
      ],
    },
    {
      name: "Per week",
      widths: [12, 6, 14, 12, 12, 10, 16, 18],
      rows: [
        [
          "Week from",
          "Days",
          "New bookings",
          "Rescheduled",
          "Cancelled",
          "Failed",
          "Visits in Muntra",
          "Per 100 visits",
        ],
        ...weeks.map((w) => [
          w.week,
          w.days,
          w.created,
          w.rescheduled,
          w.cancelled,
          w.failed,
          w.visits,
          r1(per100(w.created, w.visits)),
        ]),
      ],
    },
    {
      name: "Treatments",
      widths: [28, 14, 14, 14, 14, 14, 14],
      rows: [["Treatment", ...typeHead], ...merge("treatment")],
    },
    {
      name: "Booking types",
      widths: [30, 26, 14, 14, 14, 14, 14, 14],
      rows: [["Muntra booking type", "Counted as", ...typeHead], ...merge("type")],
    },
    {
      name: "Hours",
      widths: [14, ...Array<number>(24).fill(7)],
      rows: [
        [`Per weekday and hour, ${span(range)}, local time`],
        ...(["created", "rescheduled", "cancelled"] as const).flatMap((k) => [
          [],
          [
            { created: "New bookings", rescheduled: "Rescheduled", cancelled: "Cancelled" }[k],
            ...Array.from({ length: 24 }, (_, h) => `${hh(h)}-${hh(h + 1)}`),
          ],
          ...heat[k].map((r, d) => [DAYS[d]!, ...r]),
        ]),
      ],
    },
    {
      name: "Google Analytics",
      widths: [30, 14],
      rows: input.ga
        ? [
            [
              "Google Analytics 4",
              `${input.ga.from} to ${input.ga.to}, fetched manually on ${input.ga.fetched}`,
            ],
            ["Shares only, since Google Analytics only sees visitors who accepted cookies."],
            [],
            ["Patients", "Share %"],
            [
              "New",
              r1(
                (100 * input.ga.patients.new) /
                  Math.max(1, input.ga.patients.new + input.ga.patients.existing),
              ),
            ],
            [
              "Existing",
              r1(
                (100 * input.ga.patients.existing) /
                  Math.max(1, input.ga.patients.new + input.ga.patients.existing),
              ),
            ],
            [],
            ["Booked from", "Share %"],
            [
              "oralcare.se",
              r1((100 * input.ga.origin.site) / Math.max(1, input.ga.origin.site + input.ga.origin.myPages)),
            ],
            [
              "My pages",
              r1(
                (100 * input.ga.origin.myPages) / Math.max(1, input.ga.origin.site + input.ga.origin.myPages),
              ),
            ],
            [],
            ["Channel", "Share %"],
            ...input.ga.channels.map((c) => [
              c.name,
              r1(
                (100 * c.count) /
                  Math.max(
                    1,
                    input.ga!.channels.reduce((s, x) => s + x.count, 0),
                  ),
              ),
            ]),
          ]
        : [["Not fetched from Google Analytics yet"]],
    },
    {
      name: "Failed bookings",
      widths: [12, 8, 32, 14, 14, 12, 22],
      rows: [
        ["Date", "Time", "Clinic", "Region", "Kind", "Treatment", "Reason"],
        ...failures.map((f) => [
          f.day,
          f.time,
          nameOf.get(f.clinic)?.name ?? f.clinic,
          nameOf.get(f.clinic)?.region ?? "",
          KIND[f.kind],
          "Not logged",
          f.code === "muntra_422" ? "Muntra said no (422)" : f.code || "No code",
        ]),
      ],
    },
  ];
  return sheets;
}
