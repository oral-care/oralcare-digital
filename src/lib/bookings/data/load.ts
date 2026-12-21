import "server-only";

import { waitUntil } from "@vercel/functions";
import { cache } from "react";

import { canOpenMarket, canOpenView } from "@/lib/auth/permissions";
import {
  aliasRows,
  EPR_ALIASES_SQL,
  eprAliases,
  withEarlierEprs,
  type EprAliases,
} from "@/lib/bookings/aliases";
import { gaSchema, type GaBookings } from "@/lib/bookings/ga";
import type { SiteTreatment } from "@/lib/bookings/groups";
import { getViewer } from "@/lib/auth/session";
import { appPool } from "@/lib/db/app";
import { bookingLogPool, bookingLogQuery, type BookingLogQuery } from "@/lib/db/booking-log";
import type { ViewKey } from "@/lib/db/schema/auth";
import { marketByCode, type MarketCode } from "@/lib/markets";
import type { Comment } from "@/lib/nps/comments";
import { memory } from "@/lib/remember";
import { zonedDay } from "@/lib/time";

import { runtimeStore } from "./shared-store";
import {
  readBookings,
  readComments,
  readNps,
  SOURCE_VERSION,
  type BookingSource,
  type NpsSource,
} from "./source";

// What Booking statistics and NPS need (plan 4.15, 4.16 and 6.7): the market's
// clinics with their Muntra id and region, and the counts read from
// oralcare.se's database. Each function checks the viewer, the market and the
// view itself, once per request. The counts are kept per market (plan 6.7):
// in this instance's memory, and in Vercel's Runtime Cache, which every
// instance reaches and which outlives a deployment. Younger than five minutes
// they are used as they are; older, up to an hour in memory and a day in the
// Runtime Cache, they are shown at once while they are read again in the
// background. So moving between pages, a new instance and a new deployment
// seldom wait for oralcare.se's database. The comments are read each time and
// never kept.

export type BookingClinic = { id: number; name: string; region: string; epr: string | null };
export type Registry = {
  market: MarketCode;
  timeZone: string;
  today: string;
  clinics: BookingClinic[];
  regions: { name: string; clinics: number }[];
  /** Earlier Muntra ids of the clinics, whose rows count for them (plan 6.5). */
  aliases: EprAliases;
  /** The active treatments on oralcare.se, which the bookings and answers are counted as (plan 4.15). */
  treatments: SiteTreatment[];
};

const byName = (a: string, b: string) => a.localeCompare(b, "sv");

export const registry = cache(async (market: MarketCode, view: ViewKey): Promise<Registry | null> => {
  const viewer = await getViewer();
  if (!viewer || !canOpenMarket(viewer, market) || !canOpenView(viewer, view)) return null;
  const info = marketByCode(market);
  const pool = appPool();
  const [result, earlier, treatments] = await Promise.all([
    pool.query<{ id: number; name: string; region: string | null; epr: string | null }>(
      `SELECT c.id, n.name, r.name AS region, e.external_id AS epr
       FROM core.country k
       JOIN core.clinic c ON c.country_id = k.id
       JOIN core.market_source mw ON mw.country_id = k.id
       JOIN core.source_system sw ON sw.id = mw.source_system_id AND sw.role = 'web'
       JOIN core.clinic_external_id w ON w.clinic_id = c.id AND w.source_system_id = sw.id AND upper_inf(w.valid_during)
       JOIN core.clinic_name n ON n.clinic_id = c.id AND upper_inf(n.valid_during)
       LEFT JOIN core.market_source me ON me.country_id = k.id
         AND me.source_system_id IN (SELECT id FROM core.source_system WHERE role = 'epr')
       LEFT JOIN core.clinic_external_id e ON e.clinic_id = c.id AND e.source_system_id = me.source_system_id AND upper_inf(e.valid_during)
       LEFT JOIN core.clinic_region cr ON cr.clinic_id = c.id AND upper_inf(cr.valid_during)
       LEFT JOIN core.region r ON r.id = cr.region_id
       WHERE k.code = $1`,
      [market],
    ),
    pool.query<{ old: string; current: string }>(EPR_ALIASES_SQL, [market]),
    // Muntra's id from /behandlingar, or before it was read the key's number (plan 6.2).
    pool.query<{ name: string; epr_treatment_id: string | null }>(
      `SELECT n.name, coalesce(n.epr_treatment_id, substring(t.web_key FROM '-([0-9]+)$')) AS epr_treatment_id
       FROM core.treatment t
       JOIN core.country k ON k.id = t.country_id AND k.code = $1
       JOIN core.treatment_name n ON n.treatment_id = t.id AND upper_inf(n.valid_during)
       ORDER BY t.id`,
      [market],
    ),
  ]);
  const clinics = result.rows
    .map((c) => ({ id: c.id, name: c.name, region: c.region ?? "", epr: c.epr }))
    .sort((a, b) => byName(a.name, b.name));
  const counts = new Map<string, number>();
  for (const c of clinics) counts.set(c.region, (counts.get(c.region) ?? 0) + 1);
  return {
    market,
    timeZone: info.timeZone,
    today: zonedDay(new Date(), info.timeZone),
    clinics,
    regions: [...counts].map(([name, n]) => ({ name, clinics: n })).sort((a, b) => byName(a.name, b.name)),
    aliases: eprAliases(earlier.rows),
    treatments: treatments.rows.map((t) => ({ name: t.name, eprTreatmentId: t.epr_treatment_id })),
  };
});

export type Loaded<T> =
  | { kind: "no-access" }
  | { kind: "not-connected"; registry: Registry }
  | { kind: "error"; registry: Registry }
  | { kind: "ok"; registry: Registry; source: T };

const remember = memory({
  freshMs: 5 * 60_000,
  staleMs: 60 * 60_000,
  shared: runtimeStore("oralcare-digital"),
  sharedStaleMs: 24 * 60 * 60_000,
  defer: waitUntil,
});

/** `key` names what is kept in memory; null reads every time. */
async function load<T>(
  market: MarketCode,
  view: ViewKey,
  key: string | null,
  read: (query: BookingLogQuery, registry: Registry) => Promise<T>,
): Promise<Loaded<T>> {
  const reg = await registry(market, view);
  if (!reg) return { kind: "no-access" };
  const pool = bookingLogPool();
  if (!pool) return { kind: "not-connected", registry: reg };
  try {
    const source =
      key === null
        ? await read(bookingLogQuery(pool), reg)
        : await remember(`${key}:${market}:v${SOURCE_VERSION}`, () => read(bookingLogQuery(pool), reg));
    return { kind: "ok", registry: reg, source };
  } catch (error) {
    // Only a code is logged, never the source's message (plan 12).
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
    console.error(`booking_log.read_failed ${code}`);
    return { kind: "error", registry: reg };
  }
}

/** The kept counts with rows under a clinic's earlier Muntra ids counted for it. */
function aliased<T>(loaded: Loaded<T>, rewrite: (source: T, aliases: EprAliases) => T): Loaded<T> {
  return loaded.kind === "ok"
    ? { ...loaded, source: rewrite(loaded.source, loaded.registry.aliases) }
    : loaded;
}

export const bookingData = cache(async (market: MarketCode): Promise<Loaded<BookingSource>> =>
  aliased(
    await load(market, "booking-statistics", "bookings", (query, reg) =>
      readBookings(query, reg.market, reg.timeZone),
    ),
    (source, aliases) => ({
      days: aliasRows(source.days, aliases),
      types: aliasRows(source.types, aliases),
      hours: aliasRows(source.hours, aliases),
      failures: aliasRows(source.failures, aliases),
      visits: aliasRows(source.visits, aliases),
    }),
  ),
);

export const npsData = cache(async (market: MarketCode): Promise<Loaded<NpsSource>> =>
  aliased(
    await load(market, "nps", "nps", (query, reg) => readNps(query, reg.market, reg.timeZone)),
    (source, aliases) => ({
      ...source,
      days: aliasRows(source.days, aliases),
      scores: aliasRows(source.scores, aliases),
      types: aliasRows(source.types, aliases),
      hours: aliasRows(source.hours, aliases),
    }),
  ),
);

/**
 * What patients wrote about visits from `from` to `to` at the given clinics'
 * Muntra ids (plan 4.16), for those with Comments. Only clinics in the market
 * are read.
 */
export const commentsData = cache(
  (market: MarketCode, from: string, to: string, clinics: string): Promise<Loaded<Comment[]>> =>
    load(market, "nps-comments", null, async (query, reg) => {
      const known = new Set(reg.clinics.flatMap((c) => (c.epr ? [c.epr] : [])));
      const chosen = clinics.split(",").filter((c) => known.has(c));
      const ids = withEarlierEprs(chosen, reg.aliases);
      return aliasRows(
        await readComments(query, reg.market, reg.timeZone, from, to, ids, reg.treatments),
        reg.aliases,
      );
    }),
);

export const gaBookings = cache(async (): Promise<GaBookings | null> => {
  const result = await appPool().query<{ value: unknown }>(
    "SELECT value FROM core.config_version WHERE key = 'ga_bookings' ORDER BY valid_from DESC LIMIT 1",
  );
  const parsed = gaSchema.safeParse(result.rows[0]?.value);
  return parsed.success ? parsed.data : null;
});
