import { clock, shortDay } from "@/lib/email/format";
import { t } from "@/lib/messages";
import { STOCKHOLM, zonedDay } from "@/lib/time";

import type { StoredAlert } from "./types";

// The headline and the fact line of each alert (plan 8.1 and 8.2). Field
// paths and error codes are shown, never values from the sources. Pure module.

export type AlertLine = { headline: string; fact: string };

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? value : "");
const instant = (value: unknown) =>
  typeof value === "string" || value instanceof Date ? new Date(value) : null;

/**
 * `day` is the day the e-mail is about (YYYY-MM-DD in the time zone). A
 * measurement on another day is named with its day, so an old alert never
 * reads as one from that day.
 */
export function alertLine(alert: StoredAlert, timeZone: string = STOCKHOLM, day?: string): AlertLine {
  const p = alert.payload;
  const key = (part: string) => `alerts.${alert.type}.${part}`;
  const time = (value: unknown) => {
    const at = instant(value);
    return at ? clock(at, timeZone) : "";
  };
  const pointAt = instant(p.point ?? alert.point);
  const pointTime = pointAt ? clock(pointAt, timeZone) : "";
  const pointHeadline = () =>
    pointAt && day !== undefined && zonedDay(pointAt, timeZone) !== day
      ? t(key("headlineOtherDay"), { time: pointTime, day: shortDay(pointAt, timeZone) })
      : t(key("headline"), { time: pointTime });

  switch (alert.type) {
    case "measurement_failed":
      return {
        headline: pointHeadline(),
        fact: t(key("fact"), { retryTime: time(p.retryAt), error: text(p.error) }),
      };
    case "registry_not_saved":
      return {
        headline: pointHeadline(),
        fact: t(key("fact"), {
          clinics: typeof p.clinics === "number" ? p.clinics : 0,
          error: text(p.error),
        }),
      };
    case "schema_version":
      return {
        headline: pointHeadline(),
        fact: t(key("fact"), { database: text(p.database), code: text(p.code) }),
      };
    case "stopped_early":
      return {
        headline: pointHeadline(),
        fact: t(key(p.reason === "failures" ? "factFailures" : "factBudget")),
      };
    case "collector_error":
      return {
        headline: t(
          key(p.variant === "slot_before_window" ? "headlineSlotBeforeWindow" : "headlineRejected"),
        ),
        fact: t(key("fact"), { treatment: text(p.treatment), clinic: text(p.clinic) }),
      };
    case "missing_measurements": {
      const points = Array.isArray(p.points) ? p.points : [];
      return {
        headline: t(key("headline"), { count: points.length }),
        fact: t(key("fact"), { times: points.map(time).join(", ") }),
      };
    }
    case "backup_old": {
      const last = instant(p.lastFinishedAt);
      if (!last) return { headline: t(key("headlineNone")), fact: t(key("factNone")) };
      return {
        headline: t(key("headline"), { hours: text(p.hours) }),
        fact: t(key("fact"), { time: `${shortDay(last, timeZone)} ${clock(last, timeZone)}` }),
      };
    }
    case "vercel_token":
      return {
        headline: t(key("headline"), { date: shortDay(new Date(`${text(p.date)}T12:00:00Z`), timeZone) }),
        fact: t(key("fact")),
      };
    case "sign_in_limit":
      return { headline: t(key("headline"), { time: time(p.at) }), fact: t(key("fact")) };
    case "bookings_failed":
      return {
        headline: t(key("headline"), { count: text(p.count), clinic: text(p.clinic) }),
        fact: failedFact(p, zonedDay(alert.createdAt, timeZone), timeZone),
      };
    default: {
      // Every other alert fills its lines straight from the payload.
      const values = Object.fromEntries(Object.entries(p).map(([name, value]) => [name, text(value)]));
      return { headline: t(key("headline"), values), fact: t(key("fact"), values) };
    }
  }
}

/** The failed attempts a bookings_failed alert names; the rest are counted. */
export const FAILED_SHOWN = 5;
const FAILURE_KINDS = new Set(["create", "reschedule", "cancel"]);
const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** "New booking at 09:12 and reschedule at 10:05. Muntra said no (422)." */
function failedFact(p: Record<string, unknown>, today: string, timeZone: string): string {
  const key = (part: string) => `alerts.bookings_failed.${part}`;
  const attempts = (Array.isArray(p.attempts) ? (p.attempts as Record<string, unknown>[]) : []).flatMap(
    (a) => {
      const at = instant(a?.at);
      const kind = a?.kind;
      if (!at || Number.isNaN(at.getTime()) || typeof kind !== "string" || !FAILURE_KINDS.has(kind))
        return [];
      return [{ at, kind, code: typeof a.code === "string" ? a.code : "" }];
    },
  );
  const shown = attempts.slice(0, FAILED_SHOWN).map((a) =>
    t(key(zonedDay(a.at, timeZone) === today ? "attempt" : "attemptOtherDay"), {
      kind: t(key(`kinds.${a.kind}`)),
      time: clock(a.at, timeZone),
      day: shortDay(a.at, timeZone),
    }),
  );
  const total = typeof p.count === "number" ? p.count : attempts.length;
  if (total > shown.length) shown.push(t(key("more"), { count: total - shown.length }));
  const named = list.format(shown);

  const codes = [...new Set(attempts.map((a) => a.code).filter((code) => code !== ""))].sort();
  const reason =
    codes.length === 0
      ? t(key("reasonNone"))
      : codes.length === 1 && codes[0] === "muntra_422"
        ? t(key("reason422"))
        : t(key("reasonCodes"), { codes: codes.join(", ") });
  return t(key("fact"), { attempts: named.charAt(0).toUpperCase() + named.slice(1), reason });
}
