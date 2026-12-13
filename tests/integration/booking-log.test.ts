import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { readBookings, readComments, readNps } from "@/lib/bookings/data/source";
import { bookingLogQuery, readBookingLog } from "@/lib/db/booking-log";
import { bookingTotals, failuresIn } from "@/lib/bookings/figures";
import { addDays } from "@/lib/time";
import type { CommentPart } from "@/lib/nps/comments";
import { average, nps, npsTotals } from "@/lib/nps/figures";

import { seedBookingLog } from "../support/booking-log-seed";

// Booking statistics and NPS read oralcare.se's database (plan 6.7 and 15.2):
// against a made-up copy, the counts per day and clinic, the failed attempts,
// the market filter, the time zone, the comments with numbers and addresses
// hidden, and a read-only role.

const urls = inject("databaseUrls");
let pool: Pool;

beforeAll(async () => {
  const owner = new Client({ connectionString: urls.owner });
  await owner.connect();
  const exists = await owner.query("SELECT 1 FROM pg_database WHERE datname = 'booking_log_test'");
  if (exists.rowCount === 0) await owner.query("CREATE DATABASE booking_log_test");
  await owner.query(
    "DO $$ BEGIN CREATE ROLE booking_reader LOGIN PASSWORD 'test-reader'; EXCEPTION WHEN duplicate_object THEN NULL; END $$",
  );
  await owner.end();
  const source = new Client({
    connectionString: urls.owner.replace("/oralcare_digital", "/booking_log_test"),
  });
  await source.connect();
  await seedBookingLog(source, 40);
  await source.query("GRANT SELECT ON event_log, nps_request TO booking_reader");
  await source.end();
  pool = new Pool({
    connectionString: urls.owner
      .replace("postgres:postgres@", "booking_reader:test-reader@")
      .replace("/oralcare_digital", "/booking_log_test"),
    max: 2,
  });
});

afterAll(async () => {
  await pool?.end();
});

const STOCKHOLM = "Europe/Stockholm";

describe("the booking log", () => {
  it("counts per day and clinic for the market only, and skips SMS errors", async () => {
    const source = await readBookings(bookingLogQuery(pool), "se", STOCKHOLM);
    const days = [...new Set(source.days.map((d) => d.day))].sort();
    expect(days).toHaveLength(40);
    const last = days.at(-1)!;
    const range = { from: addDays(last, -29), to: last };
    const total = bookingTotals(source.days, range, new Set(["9000", "9001", "9002"]));
    expect(total).toEqual({
      created: 30 * 4,
      rescheduled: 30,
      cancelled: 30,
      createFailed: 30 * 2,
      rescheduleFailed: 1,
      cancelFailed: 0,
    });
    // The other market's booking is not read.
    expect(bookingTotals(source.days, { from: last, to: last }, new Set(["9000"])).created).toBe(3);
  });

  it("lists every failed attempt with its time, clinic, kind and code, newest first", async () => {
    const source = await readBookings(bookingLogQuery(pool), "se", STOCKHOLM);
    const today = [...source.failures].sort((a, b) => (a.day < b.day ? 1 : -1))[0]!.day;
    const failures = failuresIn(source.failures, { from: today, to: today }, new Set(["9000", "9002"]));
    expect(failures.map((f) => [f.clinic, f.kind, f.code])).toEqual([
      ["9002", "create", "muntra_422"],
      ["9002", "create", "muntra_422"],
      ["9000", "reschedule", "muntra_422"],
    ]);
    // 12:00 UTC is 13:00 or 14:00 in Stockholm.
    expect(["13:00", "14:00"]).toContain(failures[0]!.time);
  });

  it("gives booking types their names from the visit list", async () => {
    const source = await readBookings(bookingLogQuery(pool), "se", STOCKHOLM);
    const labels = new Set(source.types.map((t) => `${t.typeId} ${t.label}`));
    expect(labels).toContain("9000-bookingtype-59 Hygienistbesök");
    expect(labels).toContain("default-procedure-1 Basundersökning av tandläkare");
  });

  it("counts visits, answers and scores per day of the visit", async () => {
    const source = await readNps(bookingLogQuery(pool), "se", STOCKHOLM);
    const days = [...new Set(source.days.map((d) => d.day))].sort();
    expect(days).toHaveLength(39);
    const total = npsTotals(source.days, { from: days[0]!, to: days.at(-1)! }, new Set(["9000", "9001"]));
    expect(total.visits).toBe(39 * 30);
    expect(total.sent).toBe(39 * 15);
    expect(total.scored).toBe(39 * 8);
    expect(nps(total)).not.toBeNull();
    expect(average(total)).toBeGreaterThan(5);
    expect(source.speed.median).toBe(10);
  });

  it("reads what patients wrote beyond the score, with numbers and addresses hidden", async () => {
    const source = await readNps(bookingLogQuery(pool), "se", STOCKHOLM);
    const last = [...new Set(source.days.map((d) => d.day))].sort().at(-1)!;
    const read = (market: string, clinics: string[]) =>
      readComments(bookingLogQuery(pool), market, STOCKHOLM, last, last, clinics);
    const shown = (parts: CommentPart[] | null) =>
      parts?.map((p) => ("text" in p ? p.text : `[${p.hidden}]`)).join("") ?? null;

    const comments = await read("se", ["9000", "9001"]);
    // A day: at 9000 a 10, the 8 and the 3 wrote more, and at 9001 a 10. A score alone is no comment.
    expect(comments.map((c) => `${c.clinic} ${c.score} ${shown(c.text)}`).sort()).toEqual([
      "9000 10 Trevlig personal och kort väntetid",
      "9000 3 Fick vänta 40 minuter. Ring mig på [number]",
      "9000 8 Bra, men svårt att hitta parkering",
      "9001 10 Trevlig personal och kort väntetid",
    ]);
    const three = comments.find((c) => c.score === 3)!;
    expect(three.day).toBe(last);
    expect(three.reply?.day).toBe(last);
    expect(shown(three.reply?.text ?? null)).toBe("Mejla mig hellre på [email]");
    expect(JSON.stringify(comments)).not.toMatch(/070|123 45 67|example\.com/);

    // Only the clinics and the market asked for.
    expect(await read("se", ["9001"])).toHaveLength(1);
    expect(await read("no", ["9000", "9001"])).toHaveLength(0);
  });

  it("can only read, never write", async () => {
    await expect(
      readBookingLog(pool, (db) =>
        db.query("INSERT INTO event_log (occurred_at, event_type, outcome) VALUES (now(), 'x', 'y')"),
      ),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(25006|42501)$/) });
    await expect(
      bookingLogQuery(pool)(
        "INSERT INTO event_log (occurred_at, event_type, outcome) VALUES (now(), 'x', 'y')",
        [],
      ),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(25006|42501)$/) });
  });
});
