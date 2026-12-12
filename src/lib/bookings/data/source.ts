import "server-only";

import type { PoolClient } from "pg";
import { z } from "zod";

import type {
  BookingDay,
  BookingHour,
  BookingTypeDay,
  Failure,
  FailureKind,
  VisitDay,
} from "@/lib/bookings/figures";
import type { NpsCounts, NpsDay, NpsHourDay, NpsScoreDay, NpsTypeDay } from "@/lib/nps/figures";

// The reads from oralcare.se's database (plan 6.7): only counts per day and
// clinic, per booking type and per hour, and the failed attempts with their
// time, clinic, kind and Muntra's code. Days and hours are in the market's time
// zone. The columns with names, phone numbers, comments and patient ids are
// never read.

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
const failureRow = z.object({
  day,
  time: z.string().regex(/^\d{2}:\d{2}$/),
  clinic,
  kind: z.enum(["create", "reschedule", "cancel"]),
  code: z.string().max(40).nullable(),
});

export type BookingSource = {
  days: BookingDay[];
  types: BookingTypeDay[];
  hours: BookingHour[];
  failures: Failure[];
  visits: VisitDay[];
};

export async function readBookings(db: PoolClient, market: string, timeZone: string): Promise<BookingSource> {
  const params = [timeZone, market];
  const [days, types, hours, failures, visits] = [
    await db.query(
      `SELECT ${DAY("occurred_at")} AS day, clinic_epr_id AS clinic,
         ${SUCCESS("create")} AS created, ${SUCCESS("reschedule")} AS rescheduled, ${SUCCESS("cancel")} AS cancelled,
         ${FAILURE("create")} AS create_failed, ${FAILURE("reschedule")} AS reschedule_failed, ${FAILURE("cancel")} AS cancel_failed
       FROM event_log WHERE ${BOOKING} AND country = $2 AND clinic_epr_id IS NOT NULL GROUP BY 1, 2`,
      params,
    ),
    await db.query(
      `WITH labels AS (
         SELECT type_id, mode() WITHIN GROUP (ORDER BY type_label) AS label
         FROM nps_request WHERE type_id IS NOT NULL AND country = $2 GROUP BY 1)
       SELECT ${DAY("e.occurred_at")} AS day, e.clinic_epr_id AS clinic, e.data->>'booking_type_id' AS type_id, l.label,
         count(*) FILTER (WHERE e.event_type = 'booking.create') AS created,
         count(*) FILTER (WHERE e.event_type = 'booking.reschedule') AS rescheduled,
         count(*) FILTER (WHERE e.event_type = 'booking.cancel') AS cancelled
       FROM event_log e LEFT JOIN labels l ON l.type_id = e.data->>'booking_type_id'
       WHERE e.${BOOKING} AND e.outcome = 'success' AND e.country = $2 AND e.clinic_epr_id IS NOT NULL
       GROUP BY 1, 2, 3, 4`,
      params,
    ),
    await db.query(
      `SELECT ${DAY("occurred_at")} AS day, clinic_epr_id AS clinic, ${HOUR("occurred_at")} AS hour,
         count(*) FILTER (WHERE event_type = 'booking.create') AS created,
         count(*) FILTER (WHERE event_type = 'booking.reschedule') AS rescheduled,
         count(*) FILTER (WHERE event_type = 'booking.cancel') AS cancelled
       FROM event_log WHERE ${BOOKING} AND outcome = 'success' AND country = $2 AND clinic_epr_id IS NOT NULL
       GROUP BY 1, 2, 3`,
      params,
    ),
    await db.query(
      `SELECT ${DAY("occurred_at")} AS day, to_char(occurred_at AT TIME ZONE $1, 'HH24:MI') AS time,
         clinic_epr_id AS clinic, replace(event_type, 'booking.', '') AS kind, data->>'error_code' AS code
       FROM event_log WHERE ${BOOKING} AND outcome = 'failure' AND country = $2 AND clinic_epr_id IS NOT NULL
       ORDER BY occurred_at DESC LIMIT 5000`,
      params,
    ),
    await db.query(
      `SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, count(*) AS visits
       FROM nps_request WHERE country = $2 GROUP BY 1, 2`,
      params,
    ),
  ];
  return {
    days: days.rows.map((r) => {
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
    types: types.rows.map((r) => {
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
    hours: hours.rows.map((r) => hourRow.parse(r)),
    failures: failures.rows.map((r) => {
      const x = failureRow.parse(r);
      return { day: x.day, time: x.time, clinic: x.clinic, kind: x.kind as FailureKind, code: x.code ?? "" };
    }),
    visits: visits.rows.map((r) => z.object({ day, clinic, visits: count }).parse(r)),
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

export async function readNps(db: PoolClient, market: string, timeZone: string): Promise<NpsSource> {
  const params = [timeZone, market];
  const [days, scores, types, hours, buckets, median] = [
    await db.query(
      `SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, ${NPS_COUNTS}
       FROM nps_request WHERE country = $2 GROUP BY 1, 2`,
      params,
    ),
    await db.query(
      `SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, score, count(*) AS count
       FROM nps_request WHERE country = $2 AND score IS NOT NULL GROUP BY 1, 2, 3`,
      params,
    ),
    await db.query(
      `SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, type_label AS label, ${NPS_COUNTS}
       FROM nps_request WHERE country = $2 GROUP BY 1, 2, 3 HAVING count(score) > 0`,
      params,
    ),
    await db.query(
      `SELECT ${DAY("start_at")} AS day, clinic_epr_id AS clinic, ${HOUR("start_at")} AS hour, ${NPS_COUNTS}
       FROM nps_request WHERE country = $2 GROUP BY 1, 2, 3 HAVING count(score) > 0`,
      params,
    ),
    await db.query(
      `SELECT CASE WHEN m < 5 THEN '0-5' WHEN m < 30 THEN '5-30' WHEN m < 60 THEN '30-60'
                   WHEN m < 180 THEN '60-180' WHEN m < 1440 THEN '180-1440' ELSE '1440+' END AS key,
              count(*) AS count, min(m) AS lo
       FROM (SELECT extract(epoch FROM (response_at - sent_at)) / 60 AS m FROM nps_request
             WHERE country = $2 AND response_at IS NOT NULL AND sent_at IS NOT NULL AND $1::text IS NOT NULL) x
       GROUP BY 1 ORDER BY min(m)`,
      params,
    ),
    await db.query(
      `SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (response_at - sent_at)) / 60))::int AS median
       FROM nps_request WHERE country = $2 AND response_at IS NOT NULL AND sent_at IS NOT NULL AND $1::text IS NOT NULL`,
      params,
    ),
  ];
  return {
    days: days.rows.map((r) => ({ ...where.parse(r), ...npsCounts.parse(r) })),
    scores: scores.rows.map((r) => ({
      ...where.parse(r),
      score: z.coerce.number().int().min(0).max(10).parse(r.score),
      count: count.parse(r.count),
    })),
    types: types.rows.map((r) => ({
      ...where.parse(r),
      label: z.string().max(120).nullable().parse(r.label),
      ...npsCounts.parse(r),
    })),
    hours: hours.rows.map((r) => ({
      ...where.parse(r),
      hour: z.coerce.number().int().min(0).max(23).parse(r.hour),
      ...npsCounts.parse(r),
    })),
    speed: {
      buckets: buckets.rows.map((r) => ({ key: z.string().parse(r.key), count: count.parse(r.count) })),
      median: z.coerce
        .number()
        .int()
        .nullable()
        .parse(median.rows[0]?.median ?? null),
    },
  };
}
