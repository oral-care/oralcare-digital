import { Globe, Plug, TriangleAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { DownloadButton, type Change } from "@/components/bookings/parts";
import { FilterBar } from "@/components/filters/filter-bar";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHead } from "@/components/layout/page-head";
import {
  filterSearch,
  parseFilters,
  periodRange,
  previousRange,
  type DayRange,
  type Filters,
  type SearchParams,
} from "@/lib/availability/filters";
import {
  bookingData,
  npsData,
  type BookingClinic,
  type Loaded,
  type Registry,
} from "@/lib/bookings/data/load";
import type { BookingSource, NpsSource } from "@/lib/bookings/data/source";
import { marketByCode, type MarketCode } from "@/lib/markets";
import { shortDate } from "@/lib/time";

import { periodText } from "../availability/shared";

// What the Booking statistics and NPS pages share (plan 4.15 and 4.16): the
// counts from oralcare.se's database or the page to show without them, the
// filters, the period and the one before it, and the heading with the filters
// and Download Excel.

export type ModulePage<T> = {
  market: MarketCode;
  registry: Registry;
  source: T;
  filters: Filters;
  range: DayRange;
  /** The same number of days before, or null when the data doesn't reach back that far. */
  prev: DayRange | null;
  first: string;
  /** The clinics in the filter; all when none is chosen. */
  chosen: BookingClinic[];
  /** Their Muntra ids. */
  epr: Set<string>;
  periodLabel: string;
  head: (title: string, lead?: string, download?: boolean) => React.ReactNode;
};

type Module = "bookings" | "nps";

async function loadPage<T extends BookingSource | NpsSource>(
  module: Module,
  market: MarketCode,
  title: string,
  loaded: Loaded<T>,
  searchParams: SearchParams,
  days: (source: T) => string[],
): Promise<{ content: React.ReactNode } | { page: ModulePage<T> }> {
  const t = await getTranslations(module);
  const info = marketByCode(market);
  const empty = (icon: typeof Globe, heading: string, text: string) => ({
    content: (
      <>
        <PageHead title={title} />
        <EmptyState icon={icon} title={heading} text={text} />
      </>
    ),
  });
  if (loaded.kind === "no-access") return empty(Globe, t("noData.title", { market: info.name }), "");
  if (loaded.kind === "not-connected") return empty(Plug, t("notConnected.title"), t("notConnected.text"));
  if (loaded.kind === "error") return empty(TriangleAlert, t("readFailed.title"), t("readFailed.text"));
  const all = days(loaded.source);
  if (all.length === 0) {
    return empty(Globe, t("noData.title", { market: info.name }), t("noData.text", { brand: info.brand }));
  }

  const { registry } = loaded;
  const first = all.reduce((a, b) => (a < b ? a : b));
  const filters = parseFilters(searchParams);
  const range = periodRange(filters, registry.today, first);
  const before = previousRange(range);
  const prev = before.from >= first ? before : null;
  const chosen = filters.clinics.length
    ? registry.clinics.filter((c) => filters.clinics.includes(c.id))
    : registry.clinics;
  const epr = new Set(chosen.flatMap((c) => (c.epr ? [c.epr] : [])));
  const periodLabel = await periodText(filters, range);
  const path = module === "bookings" ? "booking-statistics" : "nps";

  const head = (heading: string, lead?: string, download = true) => (
    <>
      <PageHead
        title={heading}
        lead={lead}
        action={
          download ? (
            <DownloadButton
              href={`/${market}/${path}/export${filterSearch(filters)}`}
              label={t("download")}
            />
          ) : undefined
        }
      />
      <FilterBar
        show={{ clinics: true, regions: true, period: true }}
        clinics={registry.clinics.map((c) => ({ id: c.id, name: c.name, region: c.region }))}
        regions={registry.regions}
        treatments={[]}
        today={registry.today}
        firstDay={first}
      />
    </>
  );
  return {
    page: {
      market,
      registry,
      source: loaded.source,
      filters,
      range,
      prev,
      first,
      chosen,
      epr,
      periodLabel,
      head,
    },
  };
}

export async function loadBookingsPage(market: MarketCode, title: string, searchParams: SearchParams) {
  return loadPage("bookings", market, title, await bookingData(market), searchParams, (s: BookingSource) =>
    s.days.map((d) => d.day),
  );
}

export async function loadNpsPage(market: MarketCode, title: string, searchParams: SearchParams) {
  return loadPage("nps", market, title, await npsData(market), searchParams, (s: NpsSource) =>
    s.days.map((d) => d.day),
  );
}

/** "13 Nov to 12 Dec. Compared with 14 Oct to 12 Nov." for the line under a period's heading. */
export async function periodSub(module: Module, range: DayRange, prev: DayRange | null, first: string) {
  const t = await getTranslations(module);
  const days = { from: shortDate(range.from), to: shortDate(range.to) };
  return prev
    ? t("period.compared", { ...days, prevFrom: shortDate(prev.from), prevTo: shortDate(prev.to) })
    : t("period.noBefore", { ...days, first: shortDate(first) });
}

const number = new Intl.NumberFormat("en-GB");
export const fmt = (n: number) => number.format(n);

/** The change in percent from the period before; up is good unless goodWhenUp is false. */
export async function percentChange(now: number, before: number | null, goodWhenUp = true): Promise<Change> {
  const t = await getTranslations("bookings.delta");
  if (before === null) return null;
  if (before === 0) return { text: now === 0 ? t("same") : t("new"), tone: "flat" };
  const p = Math.round((100 * (now - before)) / before);
  if (p === 0) return { text: t("same"), tone: "flat" };
  const good = p > 0 === goodWhenUp;
  return {
    text: `${p > 0 ? "↑" : "↓"} ${t(p > 0 ? "up" : "down", { change: Math.abs(p), before: fmt(before) })}`,
    tone: good ? "up" : "down",
  };
}

/** The change in count from the period before, for small numbers such as failures. */
export async function countChange(now: number, before: number | null, goodWhenUp = false): Promise<Change> {
  const t = await getTranslations("bookings.delta");
  if (before === null) return null;
  const d = now - before;
  if (d === 0) return { text: t("same"), tone: "flat" };
  return {
    text: `${d > 0 ? "↑" : "↓"} ${t(d > 0 ? "upCount" : "downCount", { change: fmt(Math.abs(d)), before: fmt(before) })}`,
    tone: d > 0 === goodWhenUp ? "up" : "down",
  };
}
