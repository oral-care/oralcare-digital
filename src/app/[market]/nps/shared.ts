import { getTranslations } from "next-intl/server";

import type { Change } from "@/components/bookings/parts";
import { average, nps, type NpsCounts } from "@/lib/nps/figures";

import { fmt } from "../booking-statistics/shared";

// What the NPS pages share (plan 4.16): the change in the average score and
// in NPS points from the period before.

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
