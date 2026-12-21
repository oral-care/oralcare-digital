import { readFileSync } from "node:fs";
import path from "node:path";

import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

// The migration that joins a clinic that moved to a new Muntra id with the
// clinic it was before (plan 6.5), run again on the rows the earlier release
// wrote: the old clinic ended its slug in the transaction that created the new
// clinic with it, and both were measured from then on.

const urls = inject("databaseUrls");
const join = readFileSync(
  path.join(process.cwd(), "migrations/20261221062516_join-moved-clinics.sql"),
  "utf8",
);

const T0 = "2026-12-01T07:00:00.000Z";
const MOVED = "2026-12-21T05:14:00.000Z";
const LATER = "2026-12-21T07:14:00.000Z";

let owner: Client;
const rows = async <T>(sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows as T[];
const one = async (sql: string, params: unknown[] = []) =>
  Number((await rows<{ id: number | string }>(sql, params))[0]!.id);

let oldId: number;
let newId: number;
const run: Record<string, number> = {};

beforeAll(async () => {
  owner = new Client({ connectionString: urls.owner });
  await owner.connect();
  // Other test files share the database.
  await owner.query("TRUNCATE core.job_run, core.alert, core.clinic, core.treatment, core.region CASCADE");

  const country = await one("SELECT id FROM core.country WHERE code = 'se'");
  const web = await one("SELECT id FROM core.source_system WHERE key = 'oralcare_se'");
  const epr = await one("SELECT id FROM core.source_system WHERE key = 'muntra'");
  const region = await one(
    "INSERT INTO core.region (country_id, key, name) VALUES ($1, 'norr', 'Norr') RETURNING id",
    [country],
  );
  const treatment = await one(
    "INSERT INTO core.treatment (country_id, web_key) VALUES ($1, 'muntra-checkup-1') RETURNING id",
    [country],
  );
  for (const [key, at] of [
    ["before", T0],
    ["moved", MOVED],
    ["later", LATER],
  ] as const) {
    run[key] = await one(
      `INSERT INTO core.job_run (job, country_id, schedule_point, status, started_at, code_version)
       VALUES ('availability', $1, $2, 'succeeded', $2, 'test') RETURNING id`,
      [country, at],
    );
  }

  const clinic = async (
    createdAt: string,
    ids: [number, string, string, string | null][],
    offerings: [string, string | null, boolean][],
  ) => {
    const id = await one("INSERT INTO core.clinic (country_id, created_at) VALUES ($1, $2) RETURNING id", [
      country,
      createdAt,
    ]);
    for (const [source, value, from, to] of ids) {
      await owner.query(
        `INSERT INTO core.clinic_external_id (clinic_id, source_system_id, external_id, valid_during)
         VALUES ($1, $2, $3, tstzrange($4, $5))`,
        [id, source, value, from, to],
      );
    }
    await owner.query(
      "INSERT INTO core.clinic_name (clinic_id, name, city, valid_during) VALUES ($1, 'Klinik', 'Stad', tstzrange($2, null))",
      [id, createdAt],
    );
    await owner.query(
      "INSERT INTO core.clinic_region (clinic_id, region_id, valid_during) VALUES ($1, $2, tstzrange($3, null))",
      [id, region, createdAt],
    );
    for (const [from, to, selectable] of offerings) {
      await owner.query(
        `INSERT INTO core.clinic_treatment_offering (clinic_id, treatment_id, web_selectable, epr_activated, valid_during)
         VALUES ($1, $2, $3, true, tstzrange($4, $5))`,
        [id, treatment, selectable, from, to],
      );
    }
    await owner.query(
      `INSERT INTO core.treatment_epr_procedure (clinic_id, treatment_id, source_system_id, procedure_id, valid_during)
       VALUES ($1, $2, $3, '1', tstzrange($4, null))`,
      [id, treatment, epr, createdAt],
    );
    return id;
  };
  oldId = await clinic(
    T0,
    [
      [web, "oral-care-klinik", T0, MOVED],
      [epr, "100", T0, null],
    ],
    [
      [T0, MOVED, true],
      [MOVED, null, false],
    ],
  );
  newId = await clinic(
    MOVED,
    [
      [web, "oral-care-klinik", MOVED, null],
      [epr, "200", MOVED, null],
    ],
    [[MOVED, null, true]],
  );

  const measure = async (clinicId: number, runId: number, sources: number[], slots: number) => {
    for (const source of sources) {
      await owner.query(
        `INSERT INTO availability.measurement
           (job_run_id, clinic_id, treatment_id, source_system_id, status, slots_14, window_start, window_end)
         VALUES ($1, $2, $3, $4, 'measured', $5, now(), now())`,
        [runId, clinicId, treatment, source, slots],
      );
    }
    await owner.query(
      "INSERT INTO availability.comparison (job_run_id, clinic_id, treatment_id, epr_slots) VALUES ($1, $2, $3, $4)",
      [runId, clinicId, treatment, slots],
    );
  };
  await measure(oldId, run.before!, [web, epr], 5);
  await measure(oldId, run.moved!, [epr], 0);
  await measure(newId, run.moved!, [web, epr], 7);
  await measure(oldId, run.later!, [epr], 0);
  await measure(newId, run.later!, [web, epr], 8);

  const daily = async (clinicId: number, day: string, runId: number, slots: number) =>
    one(
      `INSERT INTO availability.daily_value (day, clinic_id, treatment_id, source_system_id, job_run_id, status, slots_14, code_version)
       VALUES ($1, $2, $3, $4, $5, 'measured', $6, 'test') RETURNING id`,
      [day, clinicId, treatment, epr, runId, slots],
    );
  await daily(oldId, "2026-12-01", run.before!, 5);
  const replaced = await daily(oldId, "2026-12-21", run.moved!, 0);
  await owner.query(
    "INSERT INTO availability.daily_slot_list (daily_value_id, start_minutes) VALUES ($1, '{}')",
    [replaced],
  );
  await daily(newId, "2026-12-21", run.moved!, 7);

  const event = async (
    clinicId: number,
    kind: string,
    at: string,
    before: unknown,
    after: unknown,
    withTreatment = true,
  ) =>
    owner.query(
      `INSERT INTO availability.change_event (country_id, kind, clinic_id, treatment_id, before, after, to_run_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [country, kind, clinicId, withTreatment ? treatment : null, before, after, run.moved, at],
    );
  await event(
    oldId,
    "clinic_region_changed",
    "2026-12-10T07:00:00Z",
    { region: "syd" },
    { region: "norr" },
    false,
  );
  await event(oldId, "clinic_removed", MOVED, { name: "Klinik" }, null, false);
  await event(newId, "clinic_added", MOVED, null, { name: "Klinik" }, false);
  await event(oldId, "selectable_changed", MOVED, { selectable: true }, { selectable: false });
  await event(newId, "selectable_changed", MOVED, { selectable: false }, { selectable: true });
  await event(oldId, "epr_activation_changed", LATER, { activated: true }, { activated: false });

  // Twice: the second run must find nothing.
  await owner.query(join);
  await owner.query(join);
});

afterAll(async () => {
  await owner.query("TRUNCATE core.job_run, core.clinic, core.treatment, core.region CASCADE");
  await owner.end();
});

describe("joining a clinic that moved to a new Muntra id", () => {
  it("keeps the old clinic with both Muntra ids and one slug after the other, and removes the new one", async () => {
    expect(await rows("SELECT id FROM core.clinic ORDER BY id")).toEqual([{ id: oldId }]);
    expect(
      await rows(
        `SELECT external_id, lower(valid_during) AS valid_from, upper(valid_during) AS valid_to
         FROM core.clinic_external_id WHERE clinic_id = $1 ORDER BY external_id, lower(valid_during)`,
        [oldId],
      ),
    ).toEqual([
      { external_id: "100", valid_from: new Date(T0), valid_to: new Date(MOVED) },
      { external_id: "200", valid_from: new Date(MOVED), valid_to: null },
      { external_id: "oral-care-klinik", valid_from: new Date(T0), valid_to: new Date(MOVED) },
      { external_id: "oral-care-klinik", valid_from: new Date(MOVED), valid_to: null },
    ]);
    for (const table of ["clinic_name", "clinic_region", "treatment_epr_procedure"]) {
      expect(
        await rows(
          `SELECT lower(valid_during) AS valid_from, upper(valid_during) AS valid_to
           FROM core.${table} WHERE clinic_id = $1 ORDER BY lower(valid_during)`,
          [oldId],
        ),
      ).toEqual([
        { valid_from: new Date(T0), valid_to: new Date(MOVED) },
        { valid_from: new Date(MOVED), valid_to: null },
      ]);
    }
    expect(
      await rows(
        `SELECT web_selectable, upper(valid_during) AS valid_to FROM core.clinic_treatment_offering
         WHERE clinic_id = $1 ORDER BY lower(valid_during)`,
        [oldId],
      ),
    ).toEqual([
      { web_selectable: true, valid_to: new Date(MOVED) },
      { web_selectable: true, valid_to: null },
    ]);
  });

  it("keeps the history and takes the new clinic's measurements after the move", async () => {
    expect(
      await rows(
        `SELECT job_run_id::int AS run, s.key AS source, slots_14 FROM availability.measurement x
         JOIN core.source_system s ON s.id = x.source_system_id WHERE clinic_id = $1 ORDER BY job_run_id, s.key`,
        [oldId],
      ),
    ).toEqual([
      { run: run.before, source: "muntra", slots_14: 5 },
      { run: run.before, source: "oralcare_se", slots_14: 5 },
      { run: run.moved, source: "muntra", slots_14: 7 },
      { run: run.moved, source: "oralcare_se", slots_14: 7 },
      { run: run.later, source: "muntra", slots_14: 8 },
      { run: run.later, source: "oralcare_se", slots_14: 8 },
    ]);
    expect(
      await rows(
        "SELECT job_run_id::int AS run, epr_slots FROM availability.comparison WHERE clinic_id = $1 ORDER BY job_run_id",
        [oldId],
      ),
    ).toEqual([
      { run: run.before, epr_slots: 5 },
      { run: run.moved, epr_slots: 7 },
      { run: run.later, epr_slots: 8 },
    ]);
    expect(
      await rows(
        "SELECT to_char(day, 'YYYY-MM-DD') AS day, slots_14 FROM availability.daily_value WHERE clinic_id = $1 ORDER BY day",
        [oldId],
      ),
    ).toEqual([
      { day: "2026-12-01", slots_14: 5 },
      { day: "2026-12-21", slots_14: 7 },
    ]);
    expect(await rows("SELECT 1 FROM availability.daily_slot_list")).toEqual([]);
  });

  it("drops the changes the move made and keeps the earlier ones", async () => {
    expect(await rows("SELECT clinic_id, kind FROM availability.change_event ORDER BY id")).toEqual([
      { clinic_id: oldId, kind: "clinic_region_changed" },
    ]);
  });
});
