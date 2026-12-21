import { Globe } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { DownloadButton } from "@/components/bookings/parts";
import { FilterBar } from "@/components/filters/filter-bar";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHead } from "@/components/layout/page-head";
import { canOpenView, type Viewer } from "@/lib/auth/permissions";
import { marketData, type MarketData } from "@/lib/availability/data/market";
import type { SiteTreatment } from "@/lib/bookings/groups";
import { latestPairs } from "@/lib/availability/data/snapshot";
import {
  filterSearch,
  parseFilters,
  periodRange,
  previousRange,
  type DayRange,
  type Filters,
  type SearchParams,
} from "@/lib/availability/filters";
import type { PairValue } from "@/lib/availability/figures";
import { clinicListRows } from "@/lib/availability/views";
import {
  bookingData,
  gaBookings,
  npsData,
  registry,
  type BookingClinic,
  type Loaded,
} from "@/lib/bookings/data/load";
import type { BookingSource, NpsSource } from "@/lib/bookings/data/source";
import { withEarlierEprs } from "@/lib/bookings/aliases";
import { bookingsByClinic, visitsByClinic } from "@/lib/bookings/figures";
import type { GaBookings } from "@/lib/bookings/ga";
import { marketByCode, type MarketCode } from "@/lib/markets";
import { npsByClinic } from "@/lib/nps/figures";
import {
  OVERVIEW_SORTS,
  totalsOf,
  withSignals,
  type AvailabilityPart,
  type OverviewRow,
  type OverviewSort,
  type Totals,
} from "@/lib/overview/figures";
import { shortDate } from "@/lib/time";

import { periodText } from "../availability/shared";

// What Clinic overview needs (plan 4.18): the market's clinics with their part
// from each view the viewer has, the period and the one before, and the
// heading with the filters and Download Excel. Each source checks the viewer
// itself, so a view the viewer lacks gives no part.

export type OverviewPage = {
  market: MarketCode;
  filters: Filters;
  range: DayRange;
  prev: DayRange | null;
  periodLabel: string;
  /** Which sources the viewer has and could be read. */
  has: { availability: boolean; bookings: boolean; nps: boolean };
  /** The clinics in the filter, with their parts and signals. */
  rows: OverviewRow[];
  /** All the market's clinics, for the region and market comparison on a clinic's page. */
  all: OverviewRow[];
  totals: Totals;
  /** Muntra ids by the app's clinic id. */
  epr: Map<number, string>;
  ga: GaBookings | null;
  availability: { data: MarketData; pairs: PairValue[] } | null;
  /** The active treatments on oralcare.se, which bookings and answers are counted as (plan 4.15). */
  site: SiteTreatment[];
  bookings: BookingSource | null;
  nps: NpsSource | null;
  head: (title: string, lead: string, back?: React.ReactNode) => React.ReactNode;
};

const ok = <T,>(loaded: Loaded<T> | null): T | null => (loaded?.kind === "ok" ? loaded.source : null);
const firstDay = (days: string[]) => (days.length ? days.reduce((a, b) => (a < b ? a : b)) : null);

export async function loadOverview(
  viewer: Viewer,
  market: MarketCode,
  title: string,
  searchParams: SearchParams,
): Promise<{ content: React.ReactNode } | { page: OverviewPage }> {
  const t = await getTranslations("overview");
  const info = marketByCode(market);
  const can = (view: "availability" | "booking-statistics" | "nps") => canOpenView(viewer, view);

  const [avData, bookingsLoaded, npsLoaded, regBookings, regNps, ga] = await Promise.all([
    can("availability") && info.sources.length > 0 ? marketData(market) : null,
    can("booking-statistics") ? bookingData(market) : null,
    can("nps") ? npsData(market) : null,
    can("booking-statistics") ? registry(market, "booking-statistics") : null,
    can("nps") ? registry(market, "nps") : null,
    can("booking-statistics") ? gaBookings() : null,
  ]);
  const reg = regBookings ?? regNps;
  const bookings = ok(bookingsLoaded);
  const nps = ok(npsLoaded);
  const pairs = avData?.latest ? await latestPairs(avData) : [];

  // The clinics: from the booking log's registry, which has Muntra's id, or
  // from Availability for a viewer with only that view.
  const clinics: BookingClinic[] =
    reg?.clinics ??
    avData?.clinics.map((c) => ({ id: c.id, name: c.name, region: c.region, epr: null })) ??
    [];
  if (clinics.length === 0) {
    return {
      content: (
        <>
          <PageHead title={title} />
          <EmptyState
            icon={Globe}
            title={t("noData.title", { market: info.name })}
            text={t("noData.text", { brand: info.brand })}
          />
        </>
      ),
    };
  }

  const today = reg?.today ?? avData?.today ?? "";
  const filters = parseFilters(searchParams);
  const bookingsFirst = bookings ? firstDay(bookings.days.map((d) => d.day)) : null;
  const npsFirst = nps ? firstDay(nps.days.map((d) => d.day)) : null;
  const first = [bookingsFirst, npsFirst].filter((d): d is string => d !== null).sort()[0] ?? today;
  const range = periodRange(filters, today, first);
  const before = previousRange(range);
  const prevFor = (start: string | null) => (start !== null && before.from >= start ? before : null);
  const bookingsPrev = prevFor(bookingsFirst);
  const npsPrev = prevFor(npsFirst);

  const epr = new Map(clinics.flatMap((c) => (c.epr ? [[c.id, c.epr] as const] : [])));
  const eprs = new Set(epr.values());
  const avRows = avData
    ? new Map(
        clinicListRows({
          clinics: avData.clinics,
          treatments: avData.treatments,
          pairs,
          snapshotEmpty: pairs.length === 0,
          sort: null,
        }).map((r) => [r.clinic.id, r]),
      )
    : null;
  const bNow = bookings ? bookingsByClinic(bookings.days, range, eprs) : null;
  const bBefore = bookings && bookingsPrev ? bookingsByClinic(bookings.days, bookingsPrev, eprs) : null;
  const visits = bookings ? visitsByClinic(bookings.visits, range, eprs) : null;
  const nNow = nps ? npsByClinic(nps.days, range, eprs) : null;
  const nBefore = nps && npsPrev ? npsByClinic(nps.days, npsPrev, eprs) : null;

  const all = clinics.map((c) => {
    const id = epr.get(c.id);
    const av = avRows?.get(c.id);
    const availability: AvailabilityPart | null = av
      ? {
          status: av.statuses.availability,
          waiting: av.statuses.waitingTime,
          online: av.online,
          treatments: av.treatments,
          slotsNotOnline: av.slotsNotOnline,
          firstSlot: av.statuses.firstSlot,
        }
      : null;
    // Kept by the Muntra id when they were fetched, so a clinic's earlier ids count too (plan 6.5).
    const gaParts = (id ? withEarlierEprs([id], reg?.aliases ?? {}) : []).flatMap((x) => {
      const part = ga?.clinics?.[x];
      return part ? [part] : [];
    });
    const gaClinic =
      gaParts.length > 0
        ? {
            new: gaParts.reduce((n, g) => n + g.new, 0),
            existing: gaParts.reduce((n, g) => n + g.existing, 0),
          }
        : undefined;
    return withSignals({
      clinic: { id: c.id, name: c.name, region: c.region },
      availability,
      bookings:
        bNow && id
          ? {
              now: bNow.get(id) ?? emptyBookingCounts(),
              before: bBefore ? (bBefore.get(id) ?? emptyBookingCounts()) : null,
              visits: visits?.get(id) ?? 0,
            }
          : null,
      nps: nNow && id && nNow.get(id) ? { now: nNow.get(id)!, before: nBefore?.get(id) ?? null } : null,
      ga: gaClinic ? { newPatients: gaClinic.new, existing: gaClinic.existing } : null,
    });
  });
  const chosen = filters.clinics.length ? all.filter((r) => filters.clinics.includes(r.clinic.id)) : all;
  const periodLabel = await periodText(filters, range);

  const head = (heading: string, lead: string, back?: React.ReactNode) => (
    <>
      {back}
      <PageHead
        title={heading}
        lead={lead}
        action={
          <DownloadButton href={`/${market}/overview/export${filterSearch(filters)}`} label={t("download")} />
        }
      />
      <FilterBar
        show={{ clinics: true, regions: true, period: true }}
        clinics={clinics.map((c) => ({ id: c.id, name: c.name, region: c.region }))}
        regions={reg?.regions ?? avData?.regions ?? []}
        treatments={[]}
        today={today}
        firstDay={first}
      />
    </>
  );

  return {
    page: {
      market,
      filters,
      range,
      prev: bookingsPrev ?? npsPrev,
      periodLabel,
      has: { availability: avRows !== null, bookings: bookings !== null, nps: nps !== null },
      rows: chosen,
      all,
      totals: totalsOf(chosen),
      epr,
      ga,
      availability: avData ? { data: avData, pairs } : null,
      site:
        reg?.treatments ?? avData?.treatments.map((tr) => ({ name: tr.name, eprTreatmentId: null })) ?? [],
      bookings,
      nps,
      head,
    },
  };
}

function emptyBookingCounts() {
  return { created: 0, rescheduled: 0, cancelled: 0, createFailed: 0, rescheduleFailed: 0, cancelFailed: 0 };
}

/** "14 Nov to 13 Dec, compared with 15 Oct to 13 Nov." for the line under the period. */
export async function overviewPeriod(range: DayRange, prev: DayRange | null): Promise<string> {
  const t = await getTranslations("overview");
  const days = { from: shortDate(range.from), to: shortDate(range.to) };
  return prev
    ? t("period", { ...days, prevFrom: shortDate(prev.from), prevTo: shortDate(prev.to) })
    : t("periodNoBefore", days);
}

/** The table's sorting and rows from the address: o=-created and rows=regions. */
export function tableChoice(searchParams: SearchParams): {
  sort: OverviewSort;
  desc: boolean | null;
  regions: boolean;
} {
  const value = (key: string) => {
    const v = searchParams[key];
    return Array.isArray(v) ? v[0] : v;
  };
  const o = value("o") ?? "";
  const key = o.replace(/^-/, "");
  const sort = (OVERVIEW_SORTS as readonly string[]).includes(key) ? (key as OverviewSort) : "signals";
  return { sort, desc: key === sort && o ? o.startsWith("-") : null, regions: value("rows") === "regions" };
}
