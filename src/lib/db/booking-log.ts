import "server-only";

import { attachDatabasePool } from "@vercel/functions";
import { Pool, type PoolClient } from "pg";

import { appEnvironment } from "@/lib/env";

// The read role to oralcare.se's database (plan 6.7): one small pool of three
// connections, made the first time it is needed, and every read in a
// read-only transaction with a time limit. Null when DATABASE_URL_BOOKING_LOG
// isn't set.

let pool: Pool | undefined;

export function bookingLogPool(): Pool | null {
  const url = appEnvironment().DATABASE_URL_BOOKING_LOG;
  if (!url) return null;
  if (!pool) {
    pool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 15_000 });
    attachDatabasePool(pool);
  }
  return pool;
}

export type BookingLogQuery = (text: string, values: unknown[]) => Promise<Record<string, unknown>[]>;

/**
 * Runs each query in its own read-only transaction that stops after 15
 * seconds, so the pool runs up to three of them at once.
 */
export function bookingLogQuery(source: Pool): BookingLogQuery {
  return (text, values) => readBookingLog(source, async (client) => (await client.query(text, values)).rows);
}

/** Runs the reads in one read-only transaction that stops after 15 seconds. */
export async function readBookingLog<T>(source: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await source.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
