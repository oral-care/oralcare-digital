import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { runAvailability } from "@/jobs/availability/run";
import { checkFailedBookings } from "@/jobs/bookings/failed";
import type { JobEnv } from "@/jobs/runtime/env";
import { alertLine } from "@/lib/alerts/lines";

import { seedBookingLog } from "../support/booking-log-seed";
import { CHECKUP, clockAt, FakeEpr, FakeWeb, fixtureWebSlots, SLOT_CLINIC } from "../support/fake-sources";

// Failed bookings as alerts (plan 6.7, 8.1 and 15.2): the measurement reads
// oralcare.se's booking log with the read role and saves one alert per clinic
// for the market's new failed attempts, once per attempt, and a log that is
// missing or can't be read leaves the measurement as it is.

const urls = inject("databaseUrls");
const LOG_DB = "failed_bookings_test";
const readerUrl = urls.owner
  .replace("postgres:postgres@", "booking_reader:test-reader@")
  .replace("/oralcare_digital", `/${LOG_DB}`);
const env: JobEnv = {
  CRON_SECRET: "0".repeat(64),
  DATABASE_URL_COLLECTOR: urls.oc_collector,
  DATABASE_URL_APP: urls.oc_app,
  DATABASE_URL_BOOKING_LOG: readerUrl,
};
const web = new FakeWeb();
web.slots.set(`${SLOT_CLINIC}|${CHECKUP}`, fixtureWebSlots());
const measure = (iso: string) => {
  const now = new Date(iso);
  return runAvailability({
    market: "se",
    now,
    env,
    deps: { sources: { web, epr: new FakeEpr() }, clock: clockAt(now) },
  });
};

let owner: Client;
let log: Client;
let countryId: number;
/** Two clinics the app knows, by Muntra id. */
let known: { epr: string; name: string }[];

beforeAll(async () => {
  owner = new Client({ connectionString: urls.owner });
  await owner.connect();
  const exists = await owner.query("SELECT 1 FROM pg_database WHERE datname = $1", [LOG_DB]);
  if (exists.rowCount === 0) await owner.query(`CREATE DATABASE ${LOG_DB}`);
  await owner.query(
    "DO $$ BEGIN CREATE ROLE booking_reader LOGIN PASSWORD 'test-reader'; EXCEPTION WHEN duplicate_object THEN NULL; END $$",
  );
  log = new Client({ connectionString: urls.owner.replace("/oralcare_digital", `/${LOG_DB}`) });
  await log.connect();
  await seedBookingLog(log, 1);
  await log.query("TRUNCATE event_log, nps_request");
  await log.query("GRANT SELECT ON event_log, nps_request TO booking_reader");

  // A measurement fills the registry with the recorded clinics.
  expect(await measure("2026-12-02T09:20:00Z")).toMatchObject({ status: "succeeded" });
  countryId = (await owner.query("SELECT id FROM core.country WHERE code = 'se'")).rows[0].id;
  const clinics = await owner.query<{ epr: string; name: string }>(
    `SELECT e.external_id AS epr, n.name FROM core.clinic c
     JOIN core.clinic_external_id e ON e.clinic_id = c.id AND upper_inf(e.valid_during)
       AND e.source_system_id = (SELECT id FROM core.source_system WHERE key = 'muntra')
     JOIN core.clinic_external_id w ON w.clinic_id = c.id AND upper_inf(w.valid_during)
       AND w.source_system_id = (SELECT id FROM core.source_system WHERE key = 'oralcare_se')
     JOIN core.clinic_name n ON n.clinic_id = c.id AND upper_inf(n.valid_during)
     WHERE c.country_id = $1 ORDER BY e.external_id <> $2, e.external_id LIMIT 2`,
    [countryId, SLOT_CLINIC],
  );
  known = clinics.rows;
  expect(known.map((c) => c.epr)[0]).toBe(SLOT_CLINIC);
  expect(known).toHaveLength(2);
});

beforeEach(async () => {
  await owner.query("DELETE FROM core.alert WHERE type = 'bookings_failed'");
  await log.query("TRUNCATE event_log");
});

afterAll(async () => {
  await owner?.query("DELETE FROM core.alert WHERE type = 'bookings_failed'");
  await owner?.end();
  await log?.end();
});

type Event = {
  at: string;
  type: string;
  outcome?: string;
  country?: string;
  clinic: string;
  code?: string | null;
};

async function logEvents(events: Event[]) {
  for (const e of events) {
    await log.query(
      `INSERT INTO event_log (occurred_at, event_type, outcome, country, clinic_epr_id, data)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        e.at,
        e.type,
        e.outcome ?? "failure",
        e.country ?? "se",
        e.clinic,
        e.code === undefined ? { error_code: "muntra_422" } : e.code === null ? {} : { error_code: e.code },
      ],
    );
  }
}

/** null checks without the booking log, as when DATABASE_URL_BOOKING_LOG isn't set. */
const check = (iso: string, bookingLogUrl: string | null = readerUrl) =>
  checkFailedBookings({
    collectorUrl: urls.oc_collector,
    bookingLogUrl: bookingLogUrl ?? undefined,
    market: "se",
    countryId,
    runId: null,
    now: new Date(iso),
    timeZone: "Europe/Stockholm",
  });

async function saved() {
  const rows = await owner.query<{
    payload: Record<string, unknown>;
    status: string;
    job_run_id: string | null;
  }>("SELECT payload, status, job_run_id FROM core.alert WHERE type = 'bookings_failed' ORDER BY id");
  return rows.rows;
}

describe("failed bookings", () => {
  it("saves one alert per clinic for the market's new failed attempts only", async () => {
    const [a, b] = known;
    await logEvents([
      { at: "2026-12-15T08:12:00.123456Z", type: "booking.create", clinic: a!.epr },
      { at: "2026-12-15T09:05:00Z", type: "booking.reschedule", clinic: a!.epr },
      { at: "2026-12-15T08:30:00Z", type: "booking.cancel", clinic: b!.epr, code: null },
      // Not failed bookings, another market, a clinic the app doesn't know, and too old.
      { at: "2026-12-15T08:31:00Z", type: "booking.create", outcome: "success", clinic: b!.epr },
      { at: "2026-12-15T08:32:00Z", type: "sms.nps", clinic: b!.epr },
      { at: "2026-12-15T08:33:00Z", type: "booking.create", country: "no", clinic: a!.epr },
      { at: "2026-12-15T08:34:00Z", type: "booking.create", clinic: "9999" },
      { at: "2026-12-13T08:00:00Z", type: "booking.create", clinic: a!.epr },
    ]);
    expect(await check("2026-12-15T09:20:00Z")).toBe(2);

    const rows = await saved();
    expect(rows.map((r) => r.status)).toEqual(["pending", "pending"]);
    const byClinic = new Map(rows.map((r) => [r.payload.clinic, r.payload]));
    expect(byClinic.get(a!.name)).toEqual({
      clinic: a!.name,
      count: 2,
      attempts: [
        { at: "2026-12-15T08:12:00.123456Z", kind: "create", code: "muntra_422" },
        { at: "2026-12-15T09:05:00.000000Z", kind: "reschedule", code: "muntra_422" },
      ],
      last: "2026-12-15T09:05:00.000000Z",
    });
    expect(byClinic.get(b!.name)).toMatchObject({
      count: 1,
      attempts: [{ at: "2026-12-15T08:30:00.000000Z", kind: "cancel", code: "" }],
    });
    const line = alertLine({
      id: 1,
      type: "bookings_failed",
      payload: byClinic.get(a!.name)!,
      createdAt: new Date("2026-12-15T09:20:00Z"),
      point: null,
    });
    expect(line.fact).toBe("New booking at 09:12 and reschedule at 10:05. Muntra said no (422).");
  });

  it("alerts once per attempt: the next check reads only later ones", async () => {
    const [a] = known;
    await logEvents([{ at: "2026-12-15T08:12:00.123456Z", type: "booking.create", clinic: a!.epr }]);
    expect(await check("2026-12-15T09:20:00Z")).toBe(1);
    expect(await check("2026-12-15T11:20:00Z")).toBe(0);

    await logEvents([{ at: "2026-12-15T10:40:00Z", type: "booking.create", clinic: a!.epr }]);
    expect(await check("2026-12-15T11:20:00Z")).toBe(1);
    const rows = await saved();
    expect(rows.map((r) => r.payload.count)).toEqual([1, 1]);
    expect(rows.map((r) => r.payload.last)).toEqual([
      "2026-12-15T08:12:00.123456Z",
      "2026-12-15T10:40:00.000000Z",
    ]);
  });

  it("counts an attempt under a clinic's earlier Muntra id for the clinic", async () => {
    const [, b] = known;
    const earlier = await owner.query<{ id: number }>(
      `INSERT INTO core.clinic_external_id (clinic_id, source_system_id, external_id, valid_during)
       SELECT clinic_id, source_system_id, '8888', tstzrange('2026-01-01', '2026-06-01')
       FROM core.clinic_external_id WHERE external_id = $1 AND upper_inf(valid_during)
       RETURNING id`,
      [b!.epr],
    );
    try {
      await logEvents([
        { at: "2026-12-15T08:12:00Z", type: "booking.create", clinic: "8888" },
        { at: "2026-12-15T08:40:00Z", type: "booking.create", clinic: b!.epr },
      ]);
      expect(await check("2026-12-15T09:20:00Z")).toBe(1);
      expect((await saved()).map((r) => [r.payload.clinic, r.payload.count])).toEqual([[b!.name, 2]]);
    } finally {
      await owner.query("DELETE FROM core.clinic_external_id WHERE id = $1", [earlier.rows[0]!.id]);
    }
  });

  it("does nothing without the booking log, and saves nothing when it can't be read", async () => {
    const [a] = known;
    await logEvents([{ at: "2026-12-15T08:12:00Z", type: "booking.create", clinic: a!.epr }]);
    expect(await check("2026-12-15T09:20:00Z", null)).toBe(0);
    await expect(check("2026-12-15T09:20:00Z", readerUrl.replace("test-reader", "wrong"))).rejects.toThrow();
    expect(await saved()).toEqual([]);
  });

  it("is read during a measurement and tied to its run", async () => {
    const [a] = known;
    await logEvents([{ at: "2026-12-03T10:05:00Z", type: "booking.create", clinic: a!.epr }]);
    const outcome = await measure("2026-12-03T11:20:00Z");
    expect(outcome).toMatchObject({ status: "succeeded" });
    const rows = await saved();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.job_run_id)).toBe("runId" in outcome ? outcome.runId : -1);
  });

  it("leaves the measurement as it is when the booking log can't be read", async () => {
    const now = new Date("2026-12-03T13:20:00Z");
    const outcome = await runAvailability({
      market: "se",
      now,
      env: { ...env, DATABASE_URL_BOOKING_LOG: readerUrl.replace("test-reader", "wrong") },
      deps: { sources: { web, epr: new FakeEpr() }, clock: clockAt(now) },
    });
    expect(outcome).toMatchObject({ status: "succeeded" });
  });
});
