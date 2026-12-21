import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { runAvailability } from "@/jobs/availability/run";
import type { JobEnv } from "@/jobs/runtime/env";
import { CHANGE_COLUMNS, changeLine, type ChangeRow } from "@/lib/availability/changes";
import { SourceFormatError } from "@/lib/availability/sources/oralcare-se";

import {
  CHECKUP,
  clockAt,
  FakeEpr,
  FakeWeb,
  fixtureActivation,
  fixtureEprSlots,
  fixtureRegistry,
  fixtureWebSlots,
  SLOT_CLINIC,
  WHITENING,
} from "../support/fake-sources";

// Whole measurements against Postgres with the collector's own role, played out
// over one Swedish day (CET, UTC+1) with sources built from the recorded
// answers, whose slots start on 9 November, after every window here. The first
// run fills the registry; later runs change the offering, lose slots on the
// web, hit an incident, fail a retry and lose the registry.

const urls = inject("databaseUrls");
const env: JobEnv = {
  CRON_SECRET: "0".repeat(64),
  DATABASE_URL_COLLECTOR: urls.oc_collector,
  DATABASE_URL_APP: urls.oc_app,
};
const web = new FakeWeb();
const epr = new FakeEpr();
const runIds: Record<string, number> = {};
let owner: Client;

async function run(iso: string) {
  const now = new Date(iso);
  const outcome = await runAvailability({
    market: "se",
    now,
    env,
    deps: { sources: { web, epr }, clock: clockAt(now) },
  });
  if ("runId" in outcome) runIds[iso] = outcome.runId;
  return outcome;
}

async function rows<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await owner.query(sql, params)).rows as T[];
}

const PAIR = `
  JOIN core.clinic_external_id e ON e.clinic_id = x.clinic_id AND upper_inf(e.valid_during)
    AND e.source_system_id = (SELECT id FROM core.source_system WHERE key = 'muntra')
  JOIN core.treatment t ON t.id = x.treatment_id`;

async function measurement(runId: number, eprId: string, webKey: string, source: "oralcare_se" | "muntra") {
  const [row] = await rows<{
    status: string;
    reason: string | null;
    slots_14: number | null;
    caregivers_activated: number | null;
  }>(
    `SELECT x.status, x.reason, x.slots_14, x.caregivers_activated FROM availability.measurement x ${PAIR}
     JOIN core.source_system s ON s.id = x.source_system_id
     WHERE x.job_run_id = $1 AND e.external_id = $2 AND t.web_key = $3 AND s.key = $4`,
    [runId, eprId, webKey, source],
  );
  return row;
}

async function comparison(runId: number, eprId: string, webKey: string) {
  const [row] = await rows<{
    web_slots: number | null;
    epr_slots: number | null;
    slots_not_online: number | null;
  }>(
    `SELECT x.web_slots, x.epr_slots, x.slots_not_online FROM availability.comparison x ${PAIR}
     WHERE x.job_run_id = $1 AND e.external_id = $2 AND t.web_key = $3`,
    [runId, eprId, webKey],
  );
  return row;
}

const alertTypes = async (runId: number) =>
  (
    await rows<{ type: string }>("SELECT type FROM core.alert WHERE job_run_id = $1 ORDER BY type", [runId])
  ).map((r) => r.type);

beforeAll(async () => {
  owner = new Client({ connectionString: urls.owner });
  await owner.connect();
  // Other test files share the database. This one starts from an empty registry and run log.
  await owner.query("TRUNCATE core.job_run, core.alert, core.clinic, core.treatment, core.region CASCADE");
  web.slots.set(`${SLOT_CLINIC}|${CHECKUP}`, fixtureWebSlots());
  epr.slots.set(`${SLOT_CLINIC}|1`, fixtureEprSlots());
  epr.activation.set(SLOT_CLINIC, fixtureActivation());
});

afterAll(async () => {
  await owner.end();
});

describe("a day of measurements", () => {
  const registry = fixtureRegistry();
  const checkupClinics = registry.selectable.get(CHECKUP)!.map((c) => c.eprId);
  const whiteningClinics = registry.selectable.get(WHITENING)!.map((c) => c.eprId);

  it("fills the registry at 08, measures both sources and writes the daily value", async () => {
    expect(await run("2026-11-06T07:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T07:10:00Z"]!;

    const listed = new Set(
      [...registry.clinics, ...[...registry.selectable.values()].flat()].map((c) => c.eprId),
    );
    const [counts] = await rows<{ clinics: number; slugs: number; treatments: number }>(
      `SELECT (SELECT count(*)::int FROM core.clinic) AS clinics,
              (SELECT count(*)::int FROM core.clinic_external_id e JOIN core.source_system s ON s.id = e.source_system_id
                WHERE s.key = 'oralcare_se' AND upper_inf(e.valid_during)) AS slugs,
              (SELECT count(*)::int FROM core.treatment_name WHERE upper_inf(valid_during)) AS treatments`,
    );
    expect(counts).toEqual({
      clinics: listed.size,
      slugs: listed.size,
      treatments: registry.treatments.length,
    });

    const webSlots = fixtureWebSlots().length;
    expect(await measurement(runId, SLOT_CLINIC, CHECKUP, "oralcare_se")).toMatchObject({
      status: "measured",
      slots_14: webSlots,
    });
    const booking = await measurement(runId, SLOT_CLINIC, CHECKUP, "muntra");
    expect(booking).toMatchObject({ status: "measured", slots_14: webSlots });
    expect(booking?.caregivers_activated).toBeGreaterThan(0);
    expect(await comparison(runId, SLOT_CLINIC, CHECKUP)).toEqual({
      web_slots: webSlots,
      epr_slots: webSlots,
      slots_not_online: 0,
    });

    // No slots and nobody activated: not offered in the booking system, never 0 (plan 6.4).
    const other = checkupClinics[1]!;
    expect(await measurement(runId, other, CHECKUP, "oralcare_se")).toMatchObject({
      status: "measured",
      slots_14: 0,
    });
    expect(await measurement(runId, other, CHECKUP, "muntra")).toMatchObject({
      status: "not_offered",
      slots_14: null,
    });

    // The activation list adds pairs that are activated but not on the web, measured in the same run.
    const [akut] = await rows<{ web_selectable: boolean; epr_activated: boolean }>(
      `SELECT x.web_selectable, x.epr_activated FROM core.clinic_treatment_offering x ${PAIR}
       WHERE e.external_id = $1 AND t.web_key = 'muntra-treatment-23' AND upper_inf(x.valid_during)`,
      [SLOT_CLINIC],
    );
    expect(akut).toEqual({ web_selectable: false, epr_activated: true });
    expect(await measurement(runId, SLOT_CLINIC, "muntra-treatment-23", "muntra")).toMatchObject({
      status: "measured",
    });
    expect(await measurement(runId, SLOT_CLINIC, "muntra-treatment-23", "oralcare_se")).toMatchObject({
      status: "not_offered",
    });
    const [activatedOnly] = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM core.clinic_treatment_offering
       WHERE upper_inf(valid_during) AND NOT web_selectable AND epr_activated`,
    );

    const [daily] = await rows<{ values: number; late: number; measurements: number }>(
      `SELECT count(*)::int AS values, count(*) FILTER (WHERE is_late)::int AS late,
              (SELECT count(*)::int FROM availability.measurement WHERE job_run_id = $1) AS measurements
       FROM availability.daily_value WHERE day = '2026-11-06'`,
      [runId],
    );
    expect(daily).toEqual({ values: daily!.measurements, late: 0, measurements: daily!.measurements });
    const [kept] = await rows<{ minutes: number }>(
      `SELECT cardinality(l.start_minutes) AS minutes FROM availability.daily_slot_list l
       JOIN availability.daily_value x ON x.id = l.daily_value_id ${PAIR}
       JOIN core.source_system s ON s.id = x.source_system_id
       WHERE x.day = '2026-11-06' AND e.external_id = $1 AND t.web_key = $2 AND s.key = 'oralcare_se'`,
      [SLOT_CLINIC, CHECKUP],
    );
    expect(kept?.minutes).toBe(webSlots);

    // The first measurement only fills the registry: no changes and no alerts.
    expect(await rows("SELECT 1 FROM availability.change_event")).toHaveLength(0);
    expect(await alertTypes(runId)).toEqual([]);

    const [log] = await rows<{ status: string; window_start: Date | null; details: Record<string, unknown> }>(
      "SELECT status, window_start, details FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log?.status).toBe("succeeded");
    expect(log?.window_start).not.toBeNull();
    expect(log?.details).toMatchObject({
      pairs: checkupClinics.length + whiteningClinics.length + activatedOnly!.n,
      maxLeadDays: 90,
      leadMinutes: 20,
      activationFetched: true,
      registry: "read",
      dailyValue: true,
      changes: 0,
    });
    const coverage = log?.details.coverage as { measured: number; expected: number };
    expect(coverage.measured).toBe(coverage.expected);
  });

  it("records changes at 10, measures a differing pair twice and saves the difference", async () => {
    const changed = fixtureRegistry();
    changed.selectable.set(CHECKUP, changed.selectable.get(CHECKUP)!.slice(0, 2));
    changed.treatments = changed.treatments.filter((t) => t.internalKey !== WHITENING);
    changed.selectable.delete(WHITENING);
    changed.maxLeadDays = 60;
    web.registry = changed;
    for (const eprId of whiteningClinics) web.slots.set(`${eprId}|${WHITENING}`, "not-found");
    // The web loses 5 slots that the booking system still has.
    web.slots.set(`${SLOT_CLINIC}|${CHECKUP}`, fixtureWebSlots().slice(5));
    const callsBefore = web.calls.length;
    const activationBefore = epr.activationCalls;

    expect(await run("2026-11-06T09:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T09:10:00Z"]!;

    expect(web.calls.slice(callsBefore).filter((c) => c === `${SLOT_CLINIC}|${CHECKUP}`)).toHaveLength(2);
    expect((await comparison(runId, SLOT_CLINIC, CHECKUP))?.slots_not_online).toBe(5);
    expect(await measurement(runId, checkupClinics[2]!, CHECKUP, "oralcare_se")).toMatchObject({
      status: "not_offered",
    });

    const events = await rows<{
      kind: string;
      web_key: string | null;
      before: unknown;
      after: unknown;
      from_run_id: string;
    }>(
      `SELECT x.kind, t.web_key, x.before, x.after, x.from_run_id FROM availability.change_event x
       LEFT JOIN core.treatment t ON t.id = x.treatment_id WHERE x.to_run_id = $1 ORDER BY x.kind, t.web_key`,
      [runId],
    );
    expect(new Set(events.map((e) => e.kind))).toEqual(
      new Set(["max_lead_changed", "selectable_changed", "treatment_removed"]),
    );
    expect(events.find((e) => e.kind === "max_lead_changed")).toMatchObject({
      before: { days: 90 },
      after: { days: 60 },
    });
    expect(events.find((e) => e.kind === "treatment_removed")?.web_key).toBe(WHITENING);
    expect(events.filter((e) => e.kind === "selectable_changed")).toHaveLength(1 + whiteningClinics.length);
    expect(events.every((e) => Number(e.from_run_id) === runIds["2026-11-06T07:10:00Z"])).toBe(true);

    expect(await alertTypes(runId)).toEqual(["max_lead_changed", "treatment_withdrawn"]);
    // The activation list is read once a day, and the daily value was written at 08.
    expect(epr.activationCalls).toBe(activationBefore);
    expect(await rows("SELECT 1 FROM availability.daily_value WHERE job_run_id = $1", [runId])).toHaveLength(
      0,
    );
  });

  it("alerts slots not online after two measurements in a row", async () => {
    expect(await run("2026-11-06T11:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T11:10:00Z"]!;
    const alerts = await rows<{ type: string; status: string; payload: Record<string, unknown> }>(
      "SELECT type, status, payload FROM core.alert WHERE job_run_id = $1",
      [runId],
    );
    expect(alerts).toEqual([
      { type: "slots_not_online", status: "pending", payload: expect.objectContaining({ slots: 5 }) },
    ]);
    // Changes are relative to the previous run, so nothing repeats.
    expect(await rows("SELECT 1 FROM availability.change_event WHERE to_run_id = $1", [runId])).toHaveLength(
      0,
    );
  });

  it("registers an incident when the web shows nothing where the booking system has slots", async () => {
    web.slots.set(`${SLOT_CLINIC}|${CHECKUP}`, []);
    expect(await run("2026-11-06T13:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T13:10:00Z"]!;

    expect(await measurement(runId, SLOT_CLINIC, CHECKUP, "oralcare_se")).toMatchObject({
      status: "could_not_be_measured",
      reason: "incident",
    });
    expect((await comparison(runId, SLOT_CLINIC, CHECKUP))?.slots_not_online).toBeNull();
    expect(
      await rows("SELECT share_missing FROM availability.site_incident WHERE job_run_id = $1", [runId]),
    ).toEqual([{ share_missing: "1.0000" }]);
    expect(await alertTypes(runId)).toEqual(["incident", "low_coverage"]);
  });

  it("logs a failed retry and alerts that the point has no measurement", async () => {
    const broken = {
      now: (): number => {
        throw new Error("clock");
      },
      sleep: async () => undefined,
    };
    const outcome = await runAvailability({
      market: "se",
      now: new Date("2026-11-06T16:10:00Z"),
      env,
      deps: { sources: { web, epr }, clock: broken },
    });
    expect(outcome).toMatchObject({ status: "failed" });
    const runId = (outcome as { runId: number }).runId;
    expect(
      await rows("SELECT status, is_retry, error_codes FROM core.job_run WHERE id = $1", [runId]),
    ).toEqual([{ status: "failed", is_retry: true, error_codes: ["error:Error"] }]);
    expect(await alertTypes(runId)).toEqual(["measurement_failed"]);
  });

  it("measures the stored registry when a registry page changes format, and changes nothing in it", async () => {
    web.registry = new SourceFormatError("oralcare.se /boka", "options", "one menu", "0");
    web.slots.set(`${SLOT_CLINIC}|${CHECKUP}`, fixtureWebSlots());
    expect(await run("2026-11-06T17:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T17:10:00Z"]!;

    expect(await measurement(runId, SLOT_CLINIC, CHECKUP, "oralcare_se")).toMatchObject({
      status: "measured",
    });
    expect(await rows("SELECT 1 FROM availability.change_event WHERE to_run_id = $1", [runId])).toHaveLength(
      0,
    );
    const alerts = await rows<{ type: string; payload: Record<string, unknown> }>(
      "SELECT type, payload FROM core.alert WHERE job_run_id = $1",
      [runId],
    );
    expect(alerts).toEqual([
      {
        type: "format",
        payload: {
          source: "oralcare.se /boka",
          path: "options",
          expected: "one menu",
          received: "0",
          count: 1,
        },
      },
    ]);
    const [log] = await rows<{ details: Record<string, unknown>; error_codes: string[] }>(
      "SELECT details, error_codes FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log?.details).toMatchObject({ registry: "format", maxLeadDays: 60 });
    expect(log?.error_codes).toEqual(["registry:format"]);
  });

  it("reads Muntra's list at once for a new clinic, so Activated is never guessed", async () => {
    // A new clinic patients can choose for Undersökning, with no slots in Muntra
    // and a caregiver who has it activated.
    const changed = fixtureRegistry();
    const newClinic = {
      ...changed.clinics[0]!,
      eprId: "9999",
      slug: "ny-klinik",
      name: "Ny klinik",
    };
    changed.clinics = [...changed.clinics, newClinic];
    changed.selectable.set(CHECKUP, [...changed.selectable.get(CHECKUP)!.slice(0, 2), newClinic]);
    changed.treatments = changed.treatments.filter((t) => t.internalKey !== WHITENING);
    changed.selectable.delete(WHITENING);
    changed.maxLeadDays = 60;
    web.registry = changed;
    epr.activation.set("9999", new Map([["1", new Set(["caregiver-1"])]]));
    const activationBefore = epr.activationCalls;

    expect(await run("2026-11-06T19:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T19:10:00Z"]!;

    // Only the new clinic's list is read, outside 08.
    expect(epr.activationCalls).toBe(activationBefore + 1);
    expect(await measurement(runId, "9999", CHECKUP, "muntra")).toMatchObject({
      status: "measured",
      slots_14: 0,
      caregivers_activated: 1,
    });
    const [offering] = await rows<{ epr_activated: boolean }>(
      `SELECT o.epr_activated FROM core.clinic_treatment_offering o
       JOIN core.clinic_external_id e ON e.clinic_id = o.clinic_id AND upper_inf(e.valid_during) AND e.external_id = '9999'
       JOIN core.treatment t ON t.id = o.treatment_id AND t.web_key = $1
       WHERE upper_inf(o.valid_during)`,
      [CHECKUP],
    );
    expect(offering).toEqual({ epr_activated: true });
    // A partial read doesn't count as the day's list.
    const [log] = await rows<{ details: Record<string, unknown> }>(
      "SELECT details FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log?.details).toMatchObject({ activationFetched: false });
  });

  it("follows a clinic to a new Muntra id: the same clinic, with its slug and history", async () => {
    // oralcare.se now lists the clinic's slug with another Muntra id, only in
    // the clinic list. The old id is gone from the web.
    const changed = fixtureRegistry();
    const moved = { ...changed.clinics[0]!, eprId: "9998", slug: "ny-klinik", name: "Ny klinik" };
    changed.clinics = [...changed.clinics, moved];
    changed.selectable.set(CHECKUP, changed.selectable.get(CHECKUP)!.slice(0, 2));
    changed.treatments = changed.treatments.filter((t) => t.internalKey !== WHITENING);
    changed.selectable.delete(WHITENING);
    changed.maxLeadDays = 60;
    web.registry = changed;

    expect(await run("2026-11-06T21:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-06T21:10:00Z"]!;

    // One clinic: the old Muntra id ends and the new one starts, the slug runs on.
    const ids = await rows<{ clinic_id: number; external_id: string; current: boolean }>(
      `SELECT e.clinic_id, e.external_id, upper_inf(e.valid_during) AS current FROM core.clinic_external_id e
       WHERE e.clinic_id = (SELECT clinic_id FROM core.clinic_external_id WHERE external_id = '9999')
       ORDER BY e.external_id`,
    );
    const clinicId = ids[0]!.clinic_id;
    expect(ids).toEqual([
      { clinic_id: clinicId, external_id: "9998", current: true },
      { clinic_id: clinicId, external_id: "9999", current: false },
      { clinic_id: clinicId, external_id: "ny-klinik", current: true },
    ]);
    // Its history and this run's measurement belong to the same clinic.
    expect(await measurement(runId, "9998", CHECKUP, "muntra")).toBeDefined();
    const [history] = await rows<{ runs: number }>(
      "SELECT count(DISTINCT job_run_id)::int AS runs FROM availability.measurement WHERE clinic_id = $1",
      [clinicId],
    );
    expect(history?.runs).toBe(2);
    expect(
      await rows(
        "SELECT kind FROM availability.change_event WHERE to_run_id = $1 AND kind IN ('clinic_added', 'clinic_removed')",
        [runId],
      ),
    ).toEqual([]);
    const [log] = await rows<{ details: Record<string, unknown> }>(
      "SELECT details FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log?.details).toMatchObject({ clinicMoves: 1 });
  });
});

describe("a save that fails", () => {
  // A fault in the save that nobody has seen yet, played by a trigger that
  // rejects every insert into one table with a database error.
  async function failInserts(table: string, sqlstate: string, constraint: string) {
    await owner.query(
      `CREATE FUNCTION core.test_fail_insert() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'test fault' USING ERRCODE = '${sqlstate}', CONSTRAINT = '${constraint}'; END $$`,
    );
    await owner.query(
      `CREATE TRIGGER test_fail_insert BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION core.test_fail_insert()`,
    );
    return async () => {
      await owner.query(`DROP TRIGGER test_fail_insert ON ${table}`);
      await owner.query("DROP FUNCTION core.test_fail_insert()");
    };
  }

  // The registry the day ended with, where one clinic is now listed under a
  // new Muntra id and another has a new slug and region.
  const changed = fixtureRegistry();
  changed.clinics = [
    ...changed.clinics,
    { ...changed.clinics[0]!, eprId: "9998", slug: "ny-klinik", name: "Ny klinik" },
  ];
  changed.selectable.set(CHECKUP, changed.selectable.get(CHECKUP)!.slice(0, 2));
  changed.treatments = changed.treatments.filter((t) => t.internalKey !== WHITENING);
  changed.selectable.delete(WHITENING);
  changed.maxLeadDays = 60;
  const moving = changed.selectable.get(CHECKUP)![1]!.eprId;
  const renamed = changed.clinics.find((c) => ![SLOT_CLINIC, moving, "9998"].includes(c.eprId))!;
  const otherRegion = changed.clinics.find((c) => c.regionInternalKey !== renamed.regionInternalKey)!;
  const change = <T extends { eprId: string; slug: string; regionInternalKey: string }>(c: T): T =>
    c.eprId === moving
      ? { ...c, eprId: "9997" }
      : c.eprId === renamed.eprId
        ? { ...c, slug: `${c.slug}-ny`, regionInternalKey: otherRegion.regionInternalKey }
        : c;
  changed.clinics = changed.clinics.map(change);
  changed.selectable.set(CHECKUP, [...changed.selectable.get(CHECKUP)!, renamed].map(change));
  const code = "registry_save:db:23P01:clinic_external_id_value_no_overlap";

  it("saves the measurement for the clinics already known when the registry changes can't be saved", async () => {
    web.registry = changed;
    const restore = await failInserts(
      "core.clinic_external_id",
      "23P01",
      "clinic_external_id_value_no_overlap",
    );
    try {
      expect(await run("2026-11-07T07:10:00Z")).toMatchObject({ status: "succeeded" });
    } finally {
      await restore();
    }
    const runId = runIds["2026-11-07T07:10:00Z"]!;

    const [log] = await rows<{ details: Record<string, unknown>; error_codes: string[] }>(
      "SELECT details, error_codes FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log?.error_codes).toEqual([code]);
    expect(log?.details).toMatchObject({
      registry: "not_saved",
      activationFetched: false,
      changes: 0,
      clinicMoves: 0,
      registryNotSaved: { unmeasuredClinics: 1, leftOut: 0 },
    });

    // The clinic with a new slug is n/a on the web, never Not online, and
    // measured in Muntra. The clinic under a new Muntra id is saved under the
    // id stored for it, with what was measured. The rest is measured.
    expect(await measurement(runId, renamed.eprId, CHECKUP, "oralcare_se")).toMatchObject({
      status: "could_not_be_measured",
      reason: "registry_not_saved",
    });
    expect(await measurement(runId, renamed.eprId, CHECKUP, "muntra")).toBeDefined();
    expect(await measurement(runId, moving, CHECKUP, "oralcare_se")).toMatchObject({ status: "measured" });
    expect(await measurement(runId, moving, CHECKUP, "muntra")).toBeDefined();
    expect(await measurement(runId, SLOT_CLINIC, CHECKUP, "oralcare_se")).toMatchObject({
      status: "measured",
    });
    const [daily] = await rows<{ count: number }>(
      `SELECT count(*)::int AS count FROM availability.daily_value x ${PAIR}
       WHERE x.day = '2026-11-07' AND e.external_id = $1 AND x.status = 'measured'`,
      [SLOT_CLINIC],
    );
    expect(daily?.count).toBeGreaterThan(0);

    // Nothing in the registry changed, and the alert says why.
    expect(await rows("SELECT 1 FROM core.clinic_external_id WHERE external_id = '9997'")).toEqual([]);
    expect(await rows("SELECT 1 FROM availability.change_event WHERE to_run_id = $1", [runId])).toEqual([]);
    expect(
      await rows("SELECT payload FROM core.alert WHERE job_run_id = $1 AND type = 'registry_not_saved'", [
        runId,
      ]),
    ).toEqual([{ payload: { point: "2026-11-07T07:00:00.000Z", clinics: 1, error: code } }]);
  });

  it("saves the registry changes at the next measurement, as changes since the last saved registry", async () => {
    const [before] = await rows<{ clinic_id: number }>(
      "SELECT clinic_id FROM core.clinic_external_id WHERE external_id = $1",
      [moving],
    );
    expect(await run("2026-11-07T09:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-07T09:10:00Z"]!;

    const [log] = await rows<{ details: Record<string, unknown>; error_codes: string[] | null }>(
      "SELECT details, error_codes FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log).toMatchObject({ error_codes: null, details: { registry: "read", clinicMoves: 1 } });
    // The same clinic now has the new Muntra id, and the other its new slug.
    expect(
      await rows(
        "SELECT clinic_id FROM core.clinic_external_id WHERE external_id = '9997' AND upper_inf(valid_during)",
      ),
    ).toEqual([{ clinic_id: before!.clinic_id }]);
    expect(await measurement(runId, "9997", CHECKUP, "oralcare_se")).toMatchObject({ status: "measured" });
    expect(await measurement(runId, renamed.eprId, CHECKUP, "oralcare_se")).toMatchObject({
      status: "measured",
    });
    expect(
      await rows("SELECT 1 FROM core.clinic_external_id WHERE external_id = $1 AND upper_inf(valid_during)", [
        `${renamed.slug}-ny`,
      ]),
    ).toHaveLength(1);
    const events = await rows<{ kind: string; epr_id: string; from_run_id: string }>(
      `SELECT x.kind, e.external_id AS epr_id, x.from_run_id FROM availability.change_event x
       JOIN core.clinic_external_id e ON e.clinic_id = x.clinic_id AND upper_inf(e.valid_during)
         AND e.source_system_id = (SELECT id FROM core.source_system WHERE key = 'muntra')
       WHERE x.to_run_id = $1 AND x.kind LIKE 'clinic_%' ORDER BY x.kind`,
      [runId],
    );
    expect(events).toEqual([
      {
        kind: "clinic_region_changed",
        epr_id: renamed.eprId,
        from_run_id: String(runIds["2026-11-06T21:10:00Z"]),
      },
    ]);
  });

  it("saves and alerts the database's code when the measurement itself can't be saved", async () => {
    const restore = await failInserts("availability.measurement", "23514", "measurement_status");
    try {
      expect(await run("2026-11-07T11:10:00Z")).toMatchObject({ status: "failed" });
      expect(await run("2026-11-07T12:10:00Z")).toMatchObject({ status: "failed" });
    } finally {
      await restore();
    }
    for (const iso of ["2026-11-07T11:10:00Z", "2026-11-07T12:10:00Z"]) {
      expect(await rows("SELECT status, error_codes FROM core.job_run WHERE id = $1", [runIds[iso]])).toEqual(
        [{ status: "failed", error_codes: ["db:23514:measurement_status"] }],
      );
    }
    expect(
      await rows("SELECT payload->>'error' AS error FROM core.alert WHERE job_run_id = $1", [
        runIds["2026-11-07T12:10:00Z"],
      ]),
    ).toEqual([{ error: "db:23514:measurement_status" }]);
  });
});

describe("every active treatment on oralcare.se", () => {
  // Active on /behandlingar but not in the booking menu, so no clinic can be
  // booked for them online. Muntra has the first activated at one clinic.
  const EXISTING = {
    internalKey: "muntra-treatment-887",
    slug: "tandhygienistbehandling-befintlig",
    name: "Tandhygienistbehandling befintlig patient",
    eprTreatmentId: "887",
  };
  const CLEANING = {
    internalKey: "muntra-treatment-841",
    slug: "tandrengoring-tandhygienist",
    name: "Tandrengöring hos tandhygienist",
    eprTreatmentId: "841",
  };
  // /behandlingar also gives the booking menu's treatments their Muntra id.
  const withTreatments = (...extra: (typeof EXISTING)[]) => {
    if (web.registry instanceof Error) throw web.registry;
    const menu = web.registry.treatments.map((t) =>
      t.internalKey === CHECKUP ? { ...t, eprTreatmentId: "1" } : t,
    );
    return { ...web.registry, treatments: [...menu, ...extra] };
  };
  const current = (webKey: string) =>
    rows<{ name: string; epr_treatment_id: string | null }>(
      `SELECT n.name, n.epr_treatment_id FROM core.treatment t
       JOIN core.treatment_name n ON n.treatment_id = t.id AND upper_inf(n.valid_during) WHERE t.web_key = $1`,
      [webKey],
    );
  const events = (webKey: string) =>
    rows<{ kind: string }>(
      `SELECT e.kind FROM availability.change_event e JOIN core.treatment t ON t.id = e.treatment_id
       WHERE t.web_key = $1 ORDER BY e.kind`,
      [webKey],
    );

  it("takes in a treatment the booking menu doesn't have, and reading it for the first time is no change", async () => {
    // The release before only read the booking menu.
    await owner.query("UPDATE core.job_run SET details = details - 'treatmentList'");
    web.registry = withTreatments(EXISTING);
    epr.activation.set(SLOT_CLINIC, new Map([...fixtureActivation(), ["887", new Set(["caregiver-887"])]]));
    const activationBefore = epr.activationCalls;

    expect(await run("2026-11-07T13:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-07T13:10:00Z"]!;

    // Every clinic's list is read outside 08, so Activated is never guessed for it.
    expect(epr.activationCalls).toBeGreaterThan(activationBefore + 1);
    expect(await current(EXISTING.internalKey)).toEqual([{ name: EXISTING.name, epr_treatment_id: "887" }]);
    // A treatment the app had gets its Muntra id with the same name, which is no change.
    const [checkup] = await current(CHECKUP);
    expect(checkup?.epr_treatment_id).toBe("1");
    expect(await events(CHECKUP)).not.toContainEqual({ kind: "treatment_renamed" });
    const offering = await rows(
      `SELECT o.web_selectable, o.epr_activated FROM core.clinic_treatment_offering o
       JOIN core.clinic_external_id e ON e.clinic_id = o.clinic_id AND upper_inf(e.valid_during) AND e.external_id = $1
       JOIN core.treatment t ON t.id = o.treatment_id AND t.web_key = $2
       WHERE upper_inf(o.valid_during)`,
      [SLOT_CLINIC, EXISTING.internalKey],
    );
    expect(offering).toEqual([{ web_selectable: false, epr_activated: true }]);
    // Measured in Muntra in the same run, so the pages never say Not activated for it.
    expect(await measurement(runId, SLOT_CLINIC, EXISTING.internalKey, "muntra")).toMatchObject({
      status: "measured",
      caregivers_activated: 1,
    });
    expect(await events(EXISTING.internalKey)).toEqual([]);
    const [log] = await rows<{ details: Record<string, unknown> }>(
      "SELECT details FROM core.job_run WHERE id = $1",
      [runId],
    );
    // Every clinic's list was read, which counts as the whole list.
    expect(log?.details).toMatchObject({ treatmentList: true, activationFetched: true });
    // The release before read only the booking menu, so its removal says so.
    const removed = await rows<ChangeRow>(
      `SELECT ${CHANGE_COLUMNS} FROM availability.change_event e WHERE e.kind = 'treatment_removed'`,
    );
    expect(removed.length).toBeGreaterThan(0);
    for (const change of removed) expect(changeLine(change)).toMatch(/ was removed from the booking menu$/);
  });

  it("measures it in Muntra like the other treatments, and a treatment added later is a change", async () => {
    web.registry = withTreatments(CLEANING);

    expect(await run("2026-11-07T15:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-07T15:10:00Z"]!;

    expect(await measurement(runId, SLOT_CLINIC, EXISTING.internalKey, "muntra")).toMatchObject({
      status: "measured",
      caregivers_activated: 1,
    });
    expect(await events(EXISTING.internalKey)).toEqual([]);
    expect(await events(CLEANING.internalKey)).toEqual([{ kind: "treatment_added" }]);
  });

  it("reads every list with a Muntra id that came after the last whole list, and that is no change", async () => {
    // A booking menu treatment whose key has no Muntra id, as some have.
    const NEW_PATIENT = {
      internalKey: "tandhygienist-ny",
      slug: "tandhygienistbehandling-ny",
      name: "Tandhygienistbehandling ny patient",
      eprTreatmentId: "886",
    };
    web.registry = withTreatments(CLEANING, NEW_PATIENT);
    expect(await run("2026-11-07T17:10:00Z")).toMatchObject({ status: "succeeded" });
    // As in the release before, the run that saved the id read no whole list with it.
    await owner.query(
      `UPDATE core.job_run SET details = details || '{"activationFetched": false}' WHERE id = $1`,
      [runIds["2026-11-07T17:10:00Z"]],
    );
    // The clinic has had it activated all along.
    epr.activation.set(
      SLOT_CLINIC,
      new Map([...epr.activation.get(SLOT_CLINIC)!, ["886", new Set(["caregiver-886"])]]),
    );
    const activationBefore = epr.activationCalls;

    expect(await run("2026-11-07T19:10:00Z")).toMatchObject({ status: "succeeded" });
    const runId = runIds["2026-11-07T19:10:00Z"]!;

    expect(epr.activationCalls).toBeGreaterThan(activationBefore + 1);
    expect(await measurement(runId, SLOT_CLINIC, NEW_PATIENT.internalKey, "muntra")).toMatchObject({
      status: "measured",
      caregivers_activated: 1,
    });
    expect(await events(NEW_PATIENT.internalKey)).toEqual([{ kind: "treatment_added" }]);
    const [log] = await rows<{ details: Record<string, unknown> }>(
      "SELECT details FROM core.job_run WHERE id = $1",
      [runId],
    );
    expect(log?.details).toMatchObject({ activationFetched: true });

    // The next measurement doesn't read every list again.
    const before = epr.activationCalls;
    expect(await run("2026-11-07T21:10:00Z")).toMatchObject({ status: "succeeded" });
    expect(epr.activationCalls).toBe(before);
  });
});
