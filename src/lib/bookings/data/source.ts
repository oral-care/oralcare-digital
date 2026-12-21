import "server-only";

import { z } from "zod";

import type {
  BookingDay,
  BookingHour,
  BookingTypeDay,
  Failure,
  FailureKind,
  VisitDay,
} from "@/lib/bookings/figures";
import { NO_TYPE, treatmentGroup, type SiteTreatment } from "@/lib/bookings/groups";
import type { BookingLogQuery } from "@/lib/db/booking-log";
import { answerText, hideContacts, replyText, type Comment } from "@/lib/nps/comments";
import type { NpsCounts, NpsDay, NpsHourDay, NpsScoreDay, NpsTypeDay } from "@/lib/nps/figures";

// The reads from oralcare.se's database (plan 6.7): only counts per day and
// clinic, per booking type and per hour, and the failed attempts with their
// time, clinic, kind and Muntra's code. Days and hours are in the market's time
// zone. The columns with names, phone numbers and patient ids are never read.
// The comments are read only by readComments, for those with Comments, and
// leave this module with numbers and addresses hidden. The queries run at the
// same time, each on its own connection.

const count = z.coerce.number().int().nonnegative();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const clinic = z.string().min(1).max(40);

const BOOKING = "event_type IN ('booking.create', 'booking.reschedule', 'booking.cancel')";
const DAY = (column: string) => `to_char((${column} AT TIME ZONE $1)::date, 'YYYY-MM-DD')`;
const HOUR = (column: string) => `extract(hour FROM ${column} AT TIME ZONE $1)::int`;
const SUCCESS = (type: string) =>
  `count(*) FILTER (WHERE event_type = 'booking.${type}' AND outcome = 'success')`;
const FAILURE = (type: string) =>
  `count(*) FILTER (WHERE event_type = 'booking.${type}' AND outcome = 'failure')`;

const bookingDayRow = z.object({
  day,
  clinic,
  created: count,
  rescheduled: count,
  cancelled: count,
  create_failed: count,
  reschedule_failed: count,
  cancel_failed: count,
});
const typeRow = z.object({
  day,
  clinic,
  type_id: z.string().max(80).nullable(),
  label: z.string().max(120).nullable(),
  created: count,
  rescheduled: count,
  cancelled: count,
});
const hourRow = z.object({
  day,
  clinic,
  hour: z.coerce.number().int().min(0).max(23),
  created: count,
  rescheduled: count,
  cancelled: count,
});
const labelRow = z.object({
  type_id: z.string().max(80).nullable(),
  label: z.string().max(120).nullable(),
  visits: count,
});
const failureRow = z.object({
  day,
  time: z.string().regex(/^\d{2}:\d{2}$/),
  clinic,
  kind: z.enum(["create", "reschedule", "cancel"]),
  code: z.string().max(40).nullable(),
});

/**
 * The shape of BookingSource and NpsSource. Raise it when either changes, so
 * figures an earlier release left in the shared store are not used (plan 6.7).
 */
export const SOURCE_VERSION = 1;

export type BookingSource = {
  days: BookingDay[];
  types: BookingTypeDay[];
  hours: BookingHour[];
  failures: Failure[];
  visits: VisitDay[];
};

export async function readBookings(
  query: BookingLogQuery,
  market: string,
  timeZone: string,
): Promise<BookingSource> {
  const params = [timeZone, market];
  // Three reads at once, each going through its table a single time: the
  // events grouped three ways, the failed attempts, and the visit list for
  // the visits and the names of the booking types.
  const [events, failures, visitList] = await Promise.all([
    query(
      `SELECT GROUPING(type_id, hour) AS g, day, clinic, type_id, hour,
         ${SUCCESS("create")} AS created, ${SUCCESS("reschedule")} AS rescheduled, ${SUCCESS("cancel")} AS cancelled,
         ${FAILURE("create")} AS create_failed, ${FAILURE("reschedule")} AS reschedule_failed, ${FAILURE("cancel")} AS cancel_failed
       FROM (SELECT ${DAY("occurred_at")} AS day, clinic_epr_id AS clinic, data->>'booking_type_id' AS type_id,
                    ${HOUR("occurred_at")} AS hour, event_type, outcome
             FROM event_log WHERE ${BOOKING} AND country = $2 AND clinic_epr_id IS NOT NULL) e
       GROUP BY GROUPING SETS ((day, clinic), (day, clinic, type_id), (day, clinic, hour))
       HAVING GROUPING(type_id, hour) = 3 OR count(*) FILTER (WHERE outcome = 'success') > 0`,
      params,
    ),
    query(
      `SELECT ${DAY("occurred_at")} AS day, to_char(occurred_at AT TIME ZONE $1, 'HH24:MI') AS time,
         clinic_epr_id AS clinic, replace(event_type, 'booking.', '') AS kind, data->>'error_code' AS code
       FROM event_log WHERE ${BOOKING} AND outcome = 'failure' AND country = $2 AND clinic_epr_id IS NOT NULL
       ORDER BY occurred_at DESC LIMIT 5000`,
      params,
    ),
    query(
      `SELECT GROUPING(type_id, label) AS g, day, clinic, type_id, label, count(*) AS visits
       FROM (SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, type_id, type_label AS label
             FROM nps_request WHERE country = $2) v
       GROUP BY GROUPING SETS ((day, clinic), (type_id, label))`,
      params,
    ),
  ]);
  const grouping = (r: Record<string, unknown>) => z.coerce.number().int().parse(r.g);
  const days = events.filter((r) => grouping(r) === 3);
  const hours = events.filter((r) => grouping(r) === 2);
  // A booking type's name is the one the visit list uses most for it.
  const labels = new Map<string, { label: string; count: number }>();
  for (const r of visitList.filter((v) => grouping(v) === 0)) {
    const x = labelRow.parse(r);
    if (x.type_id === null || x.label === null) continue;
    const best = labels.get(x.type_id);
    if (!best || x.visits > best.count || (x.visits === best.count && x.label < best.label))
      labels.set(x.type_id, { label: x.label, count: x.visits });
  }
  const types = events
    .filter((r) => grouping(r) === 1)
    .map((r) => ({
      ...r,
      label: typeof r.type_id === "string" ? (labels.get(r.type_id)?.label ?? null) : null,
    }));
  const visits = visitList.filter((r) => grouping(r) === 3);
  return {
    days: days.map((r) => {
      const x = bookingDayRow.parse(r);
      return {
        day: x.day,
        clinic: x.clinic,
        created: x.created,
        rescheduled: x.rescheduled,
        cancelled: x.cancelled,
        createFailed: x.create_failed,
        rescheduleFailed: x.reschedule_failed,
        cancelFailed: x.cancel_failed,
      };
    }),
    types: types.map((r) => {
      const x = typeRow.parse(r);
      return {
        day: x.day,
        clinic: x.clinic,
        typeId: x.type_id,
        label: x.label,
        created: x.created,
        rescheduled: x.rescheduled,
        cancelled: x.cancelled,
      };
    }),
    hours: hours.map((r) => hourRow.parse(r)),
    failures: failures.map((r) => {
      const x = failureRow.parse(r);
      return { day: x.day, time: x.time, clinic: x.clinic, kind: x.kind as FailureKind, code: x.code ?? "" };
    }),
    visits: visits.map((r) => z.object({ day, clinic, visits: count }).parse(r)),
  };
}

const NPS_COUNTS = `count(*) AS visits, count(message_id) AS sent,
  count(*) FILTER (WHERE status = 'responded') AS responded, count(score) AS scored,
  count(*) FILTER (WHERE score >= 9) AS promoters, count(*) FILTER (WHERE score BETWEEN 7 AND 8) AS passives,
  count(*) FILTER (WHERE score <= 6) AS detractors, coalesce(sum(score), 0) AS score_sum,
  count(*) FILTER (WHERE status = 'skipped' AND error_code = 'suppressed_recent') AS asked_recently,
  count(*) FILTER (WHERE status = 'skipped' AND error_code = 'no_phone') AS no_phone,
  count(*) FILTER (WHERE status = 'skipped' AND (error_code IS NULL OR error_code NOT IN ('suppressed_recent', 'no_phone'))) AS other_rule,
  count(*) FILTER (WHERE status = 'failed') AS failed,
  count(*) FILTER (WHERE followup_kind = 'detractor') AS followups,
  count(feedback_at) AS feedback`;

const npsCounts = z
  .object({
    visits: count,
    sent: count,
    responded: count,
    scored: count,
    promoters: count,
    passives: count,
    detractors: count,
    score_sum: count,
    asked_recently: count,
    no_phone: count,
    other_rule: count,
    failed: count,
    followups: count,
    feedback: count,
  })
  .transform((x): NpsCounts => ({
    visits: x.visits,
    sent: x.sent,
    responded: x.responded,
    scored: x.scored,
    promoters: x.promoters,
    passives: x.passives,
    detractors: x.detractors,
    scoreSum: x.score_sum,
    askedRecently: x.asked_recently,
    noPhone: x.no_phone,
    otherRule: x.other_rule,
    failed: x.failed,
    followups: x.followups,
    feedback: x.feedback,
  }));
const where = z.object({ day, clinic });

export type NpsSource = {
  days: NpsDay[];
  scores: NpsScoreDay[];
  types: NpsTypeDay[];
  hours: NpsHourDay[];
  speed: { buckets: { key: string; count: number }[]; median: number | null };
};

// How fast patients answer, by minutes from the SMS to the answer (plan 4.16).
const SPEED: readonly [number, string][] = [
  [5, "0-5"],
  [30, "5-30"],
  [60, "30-60"],
  [180, "60-180"],
  [1440, "180-1440"],
];
const SPEED_LAST = "1440+";

// GROUPING(label, hour, score, minutes) for each way the visits are grouped.
const BY = { day: 15, label: 7, hour: 11, score: 13, minutes: 14 } as const;

export async function readNps(query: BookingLogQuery, market: string, timeZone: string): Promise<NpsSource> {
  // One pass over the visit list for every grouping: the table is wide, so
  // going through it once instead of once per grouping is what keeps the
  // pages fast (plan 6.7).
  const rows = await query(
    `SELECT GROUPING(label, hour, score, minutes) AS g, day, clinic, label, hour, score, minutes, ${NPS_COUNTS}
     FROM (SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, type_label AS label, ${HOUR("start_at")} AS hour,
                  score, status, message_id, error_code, followup_kind, feedback_at,
                  CASE WHEN response_at IS NOT NULL AND sent_at IS NOT NULL
                       THEN floor(extract(epoch FROM (response_at - sent_at)) / 60)::int END AS minutes
           FROM nps_request WHERE country = $2) v
     GROUP BY GROUPING SETS ((day, clinic), (day, clinic, label), (day, clinic, hour), (day, clinic, score), (minutes))
     HAVING NOT (GROUPING(label, hour, score, minutes) IN (${BY.label}, ${BY.hour}) AND count(score) = 0)
        AND NOT (GROUPING(label, hour, score, minutes) = ${BY.score} AND score IS NULL)
        AND NOT (GROUPING(label, hour, score, minutes) = ${BY.minutes} AND minutes IS NULL)`,
    [timeZone, market],
  );
  const by = (g: number) => rows.filter((r) => z.coerce.number().int().parse(r.g) === g);

  const minutes = by(BY.minutes)
    .map((r) => ({ m: z.coerce.number().int().parse(r.minutes), n: count.parse(r.visits) }))
    .sort((a, b) => a.m - b.m);
  const buckets = new Map<string, number>();
  for (const { m, n } of minutes) {
    const key = SPEED.find(([limit]) => m < limit)?.[1] ?? SPEED_LAST;
    buckets.set(key, (buckets.get(key) ?? 0) + n);
  }

  return {
    days: by(BY.day).map((r) => ({ ...where.parse(r), ...npsCounts.parse(r) })),
    scores: by(BY.score).map((r) => ({
      ...where.parse(r),
      score: z.coerce.number().int().min(0).max(10).parse(r.score),
      count: count.parse(r.visits),
    })),
    types: by(BY.label).map((r) => ({
      ...where.parse(r),
      label: z.string().max(120).nullable().parse(r.label),
      ...npsCounts.parse(r),
    })),
    hours: by(BY.hour).map((r) => ({
      ...where.parse(r),
      hour: z.coerce.number().int().min(0).max(23).parse(r.hour),
      ...npsCounts.parse(r),
    })),
    speed: { buckets: [...buckets].map(([key, n]) => ({ key, count: n })), median: median(minutes) },
  };
}

/** The middle of the minutes, as percentile_cont(0.5) gives it, rounded. */
function median(sorted: { m: number; n: number }[]): number | null {
  const total = sorted.reduce((sum, x) => sum + x.n, 0);
  if (total === 0) return null;
  const at = (i: number) => {
    let seen = 0;
    for (const x of sorted) {
      seen += x.n;
      if (i < seen) return x.m;
    }
    return sorted.at(-1)!.m;
  };
  const middle = (total - 1) / 2;
  return Math.round((at(Math.floor(middle)) + at(Math.ceil(middle))) / 2);
}

const commentRow = z.object({
  day,
  clinic,
  label: z.string().nullable(),
  score: z.coerce.number().int().min(0).max(10).nullable(),
  answer: z.string().nullable(),
  answered_at: z.string(),
  reply: z.string().nullable(),
  reply_day: day.nullable(),
});

/**
 * What patients wrote (plan 4.16 and 6.7) about visits from `from` to `to` at
 * the given clinics: the text beyond the score and the reply to the follow-up,
 * newest first. Numbers and addresses are hidden here, before anything is
 * returned, and the texts are never kept, saved or logged.
 */
export async function readComments(
  query: BookingLogQuery,
  market: string,
  timeZone: string,
  from: string,
  to: string,
  clinics: string[],
  site: SiteTreatment[] = [],
): Promise<Comment[]> {
  const rows = await query(
    `SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, type_label AS label, score,
            response_body AS answer, to_char(response_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS answered_at,
            feedback_body AS reply, ${DAY("feedback_at")} AS reply_day
     FROM nps_request
     WHERE country = $2 AND response_at IS NOT NULL
       AND start_at >= ($3::date)::timestamp AT TIME ZONE $1 AND start_at < ($4::date + 1)::timestamp AT TIME ZONE $1
       AND clinic_epr_id = ANY($5::text[])
       AND (response_body IS NOT NULL OR feedback_body IS NOT NULL)
     ORDER BY response_at DESC`,
    [timeZone, market, from, to, clinics],
  );
  const comments: Comment[] = [];
  for (const r of rows) {
    const x = commentRow.parse(r);
    const text = answerText(x.answer, x.score);
    const reply = replyText(x.reply);
    if (text === null && reply === null) continue;
    comments.push({
      day: x.day,
      clinic: x.clinic,
      treatment: treatmentGroup(x.label, null, NO_TYPE, site),
      score: x.score,
      answeredAt: x.answered_at,
      text: text === null ? null : hideContacts(text),
      reply: reply === null ? null : { day: x.reply_day ?? x.day, text: hideContacts(reply) },
    });
  }
  return comments;
}
