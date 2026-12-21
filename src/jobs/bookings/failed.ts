import type { Client } from "pg";
import { z } from "zod";

import type { AlertDraft } from "@/lib/alerts/types";
import { aliasRows, EPR_ALIASES_SQL, eprAliases } from "@/lib/bookings/aliases";
import type { FailureKind } from "@/lib/bookings/figures";
import { zonedDay } from "@/lib/time";

import { saveAlerts } from "../runtime/alert-mail";
import { withClient } from "../runtime/db";

// New failed bookings from oralcare.se's booking log (plan 6.7 and 8.1), read
// while a measurement runs and saved as one alert per clinic. The latest
// attempt's time is kept in the alert, so the next measurement reads only
// later attempts and every attempt alerts once. Only the time, clinic, kind
// and Muntra's code of failed attempts are read, nothing else from the log.

export const FAILED_ALERT = "bookings_failed";
/** How far back the first read, or a read after a long gap, goes. */
const LOOKBACK_MS = 24 * 60 * 60_000;
/** Attempts kept in one alert; the count covers the rest. */
const KEPT = 20;
const READ_LIMIT = 1_000;
/** Muntra's codes look like muntra_422; anything else is never copied into an alert. */
const CODE = /^[a-z0-9_]{1,40}$/;

/** `at` is UTC with microseconds, as the log has it, so the next read starts exactly after it. */
export type FailedAttempt = { at: string; clinic: string; kind: FailureKind; code: string };

const attemptRow = z.object({
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  clinic: z.string().min(1).max(40),
  kind: z.enum(["create", "reschedule", "cancel"]),
  code: z.string().nullable(),
});

/** The market's failed attempts after `since` and the lookback, oldest first, in a read-only transaction. */
export async function readFailedAttempts(
  client: Client,
  market: string,
  since: string | null,
  earliest: Date,
): Promise<FailedAttempt[]> {
  await client.query("BEGIN READ ONLY");
  try {
    await client.query("SET LOCAL statement_timeout = '15s'");
    const rows = await client.query(
      `SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
         clinic_epr_id AS clinic, replace(event_type, 'booking.', '') AS kind, data->>'error_code' AS code
       FROM event_log
       WHERE event_type IN ('booking.create', 'booking.reschedule', 'booking.cancel') AND outcome = 'failure'
         AND country = $1 AND clinic_epr_id IS NOT NULL
         AND occurred_at > greatest($2::timestamptz, $3::timestamptz)
       ORDER BY occurred_at LIMIT ${READ_LIMIT}`,
      [market, since, earliest],
    );
    await client.query("COMMIT");
    return rows.rows.map((r) => {
      const x = attemptRow.parse(r);
      const code = x.code === null || x.code === "" ? "" : CODE.test(x.code) ? x.code : "other";
      return { at: x.at, clinic: x.clinic, kind: x.kind, code };
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** One alert per clinic the app knows, by its Muntra id, with the attempts oldest first. */
export function failedBookingAlerts(attempts: FailedAttempt[], clinics: Map<string, string>): AlertDraft[] {
  const byClinic = new Map<string, FailedAttempt[]>();
  for (const attempt of [...attempts].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!clinics.has(attempt.clinic)) continue;
    byClinic.set(attempt.clinic, [...(byClinic.get(attempt.clinic) ?? []), attempt]);
  }
  return [...byClinic].map(([clinic, list]): AlertDraft => {
    const last = list.at(-1)!.at;
    return {
      type: FAILED_ALERT,
      subject: `${clinic}:${last}`,
      payload: {
        clinic: clinics.get(clinic),
        count: list.length,
        attempts: list.slice(0, KEPT).map(({ at, kind, code }) => ({ at, kind, code })),
        last,
      },
    };
  });
}

export type FailedCheck = {
  collectorUrl: string;
  bookingLogUrl: string | undefined;
  market: string;
  countryId: number;
  /** The measurement's run, so the e-mail shows its time; null outside a run. */
  runId: number | null;
  now: Date;
  timeZone: string;
};

/** Reads the new failed attempts and saves their alerts as pending. Returns how many were saved. */
export async function checkFailedBookings(input: FailedCheck): Promise<number> {
  if (!input.bookingLogUrl) return 0;
  const { since, clinics, aliases } = await withClient(input.collectorUrl, async (client) => {
    const last = await client.query<{ last: string | null }>(
      "SELECT max(payload->>'last') AS last FROM core.alert WHERE type = $1 AND country_id = $2",
      [FAILED_ALERT, input.countryId],
    );
    // The clinics Booking statistics shows: on oralcare.se and in Muntra (plan 4.15).
    const known = await client.query<{ epr: string; name: string }>(
      `SELECT e.external_id AS epr, n.name
       FROM core.country k
       JOIN core.clinic c ON c.country_id = k.id
       JOIN core.market_source mw ON mw.country_id = k.id
       JOIN core.source_system sw ON sw.id = mw.source_system_id AND sw.role = 'web'
       JOIN core.clinic_external_id w ON w.clinic_id = c.id AND w.source_system_id = sw.id AND upper_inf(w.valid_during)
       JOIN core.market_source me ON me.country_id = k.id
       JOIN core.source_system se ON se.id = me.source_system_id AND se.role = 'epr'
       JOIN core.clinic_external_id e ON e.clinic_id = c.id AND e.source_system_id = se.id AND upper_inf(e.valid_during)
       JOIN core.clinic_name n ON n.clinic_id = c.id AND upper_inf(n.valid_during)
       WHERE k.code = $1`,
      [input.market],
    );
    const earlier = await client.query<{ old: string; current: string }>(EPR_ALIASES_SQL, [input.market]);
    return {
      since: last.rows[0]?.last ?? null,
      clinics: new Map(known.rows.map((r) => [r.epr, r.name])),
      aliases: eprAliases(earlier.rows),
    };
  });
  const earliest = new Date(input.now.getTime() - LOOKBACK_MS);
  const attempts = await withClient(input.bookingLogUrl, (client) =>
    readFailedAttempts(client, input.market, since, earliest),
  );
  // An attempt under a clinic's earlier Muntra id is the clinic's (plan 6.5).
  const alerts = failedBookingAlerts(aliasRows(attempts, aliases), clinics);
  if (alerts.length === 0) return 0;
  await withClient(input.collectorUrl, (client) =>
    saveAlerts(
      client,
      input.countryId,
      input.runId,
      input.market,
      zonedDay(input.now, input.timeZone),
      alerts,
    ),
  );
  return alerts.length;
}
