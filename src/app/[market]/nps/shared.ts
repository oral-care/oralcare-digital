import { getTranslations } from "next-intl/server";

import type { Change } from "@/components/bookings/parts";
import type { ShownComment } from "@/components/nps/comments";
import { commentsData, type BookingClinic } from "@/lib/bookings/data/load";
import type { MarketCode } from "@/lib/markets";
import { average, nps, type NpsCounts } from "@/lib/nps/figures";

import { fmt } from "../booking-statistics/shared";

// What the NPS pages share (plan 4.16): the change in the average score and
// in NPS points from the period before, and the comments with their clinic.

/**
 * What patients wrote about visits from `from` to `to` at the clinics with
 * these Muntra ids, newest first, or null when they couldn't be read. Only for
 * those with Comments; the data access layer checks it.
 */
export async function shownComments(
  market: MarketCode,
  clinics: BookingClinic[],
  from: string,
  to: string,
  epr: Set<string>,
): Promise<ShownComment[] | null> {
  const loaded = await commentsData(market, from, to, [...epr].sort().join(","));
  if (loaded.kind !== "ok") return null;
  const clinicOf = new Map(clinics.flatMap((c) => (c.epr ? [[c.epr, c] as const] : [])));
  return loaded.source.map((c) => ({
    ...c,
    clinicName: clinicOf.get(c.clinic)?.name ?? c.clinic,
    region: clinicOf.get(c.clinic)?.region ?? "",
  }));
}

export async function averageChange(now: NpsCounts, before: NpsCounts | null): Promise<Change> {
  const t = await getTranslations("nps.hero");
  const a = average(now);
  const b = before ? average(before) : null;
  if (a === null || b === null) return null;
  const d = Math.round(a * 10) - Math.round(b * 10);
  if (d === 0) return { text: t("same"), tone: "flat" };
  return {
    text: `${d > 0 ? "↑" : "↓"} ${t(d > 0 ? "avgUp" : "avgDown", { change: (Math.abs(d) / 10).toFixed(1), before: b.toFixed(1) })}`,
    tone: d > 0 ? "up" : "down",
  };
}

export async function pointsChange(now: NpsCounts, before: NpsCounts | null): Promise<Change> {
  const t = await getTranslations("nps.hero");
  const a = nps(now);
  const b = before ? nps(before) : null;
  if (a === null || b === null) return null;
  const d = a - b;
  if (d === 0) return { text: t("same"), tone: "flat" };
  return {
    text: `${d > 0 ? "↑" : "↓"} ${t(d > 0 ? "pointsUp" : "pointsDown", { change: Math.abs(d), before: fmt(b) })}`,
    tone: d > 0 ? "up" : "down",
  };
}
