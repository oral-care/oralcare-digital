import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import EmbeddedPostgres from "embedded-postgres";
import { Client } from "pg";

import { runMigrations } from "../../scripts/migrate";
import { seedAvailability } from "../support/availability-seed";
import { seedBookingLog } from "../support/booking-log-seed";
import { PEOPLE } from "./people";

// The end-to-end tests' server (plan 15.3): a fresh Postgres with the roles,
// every migration and made-up data, then the built app with next start and
// APP_ENV=test, so codes go to the test inbox instead of Resend. Run by
// playwright.config.ts after pnpm build. Stops everything when Playwright does.

export const PORT = 3100;
const DB_PORT = 54339;
const ROLES = ["oc_migrator", "oc_collector", "oc_app", "oc_backup"] as const;

const ALL_VIEWS = [
  "overview",
  "availability",
  "booking-statistics",
  "nps",
  "nps-comments",
  "funnel",
  "tracking-framework",
  "monitoring",
];

async function main(): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "oralcare-digital-e2e-"));
  const postgres = new EmbeddedPostgres({
    databaseDir: dir,
    user: "postgres",
    password: "postgres",
    port: DB_PORT,
    persistent: false,
    onLog: () => undefined,
  });
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase("oralcare_digital");
  const url = (user: string, password: string) =>
    `postgresql://${user}:${password}@localhost:${DB_PORT}/oralcare_digital`;

  let script = await readFile(path.resolve("scripts/sql/create-roles.sql"), "utf8");
  for (const role of ROLES) script = script.replace(`<<PASSWORD ${role}>>`, `e2e-${role}`);
  const owner = new Client({ connectionString: url("postgres", "postgres") });
  await owner.connect();
  await owner.query(script);
  await runMigrations(url("oc_migrator", "e2e-oc_migrator"));

  // Invitations; each person's account is made by their first sign-in in the tests.
  for (const person of Object.values(PEOPLE)) {
    await owner.query(
      `INSERT INTO auth.invitation (email, first_name, last_name, role, views, markets) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        person.email,
        person.first,
        person.last,
        person.role,
        person.views === "all" ? ALL_VIEWS : person.views,
        person.markets,
      ],
    );
  }
  // Made-up measurements for the pages, ending at the last two even Swedish hours,
  // so the frame has a time and no banner.
  await seedAvailability(owner);
  // GA4 fetched by hand, as scripts/sql/ga-bookings.sql saves it (plan 6.7).
  await owner.query(`INSERT INTO core.config_version (key, value, note) VALUES ('ga_bookings', $1, 'e2e')`, [
    JSON.stringify({
      from: "2026-09-14",
      to: "2026-12-11",
      fetched: "2026-12-12",
      patients: { new: 20, existing: 80 },
      origin: { site: 60, myPages: 40 },
      channels: [
        { name: "Direct", count: 50 },
        { name: "Organic Search", count: 30 },
        { name: "Paid Search", count: 20 },
      ],
    }),
  ]);
  await owner.end();

  // A made-up booking log and visit list for Booking statistics and NPS, read
  // with a role that may only read (plan 6.7).
  await postgres.createDatabase("booking_log");
  const source = new Client({
    connectionString: `postgresql://postgres:postgres@localhost:${DB_PORT}/booking_log`,
  });
  await source.connect();
  await seedBookingLog(source);
  await source.query("CREATE ROLE booking_reader LOGIN PASSWORD 'e2e-reader'");
  await source.query("GRANT SELECT ON event_log, nps_request TO booking_reader");
  await source.end();

  const app = spawn("pnpm", ["exec", "next", "start", "-p", String(PORT)], {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      APP_ENV: "test",
      APP_URL: `http://localhost:${PORT}`,
      DATABASE_URL_APP: url("oc_app", "e2e-oc_app"),
      DATABASE_URL_COLLECTOR: url("oc_collector", "e2e-oc_collector"),
      DATABASE_URL_BOOKING_LOG: `postgresql://booking_reader:e2e-reader@localhost:${DB_PORT}/booking_log`,
      CRON_SECRET: "0".repeat(64),
      BETTER_AUTH_SECRET: "test".repeat(10),
    },
  });

  const stop = async () => {
    app.kill("SIGTERM");
    await postgres.stop();
    await rm(dir, { recursive: true, force: true });
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  app.on("exit", (code) => void stop().then(() => process.exit(code ?? 1)));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
