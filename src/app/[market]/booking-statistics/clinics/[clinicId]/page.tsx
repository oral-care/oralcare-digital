import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Section } from "@/components/availability/section";
import { StatCard, StatGrid } from "@/components/availability/stat-card";
import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, NUM, PlainHeader, Table } from "@/components/data-table/table";
import { WhileLoading } from "@/components/layout/while-loading";
import { filterSearch, withFilters, type SearchParams } from "@/lib/availability/filters";
import { registry } from "@/lib/bookings/data/load";
import { bookingsByClinic, per100, visitsByClinic, type BookingCounts } from "@/lib/bookings/figures";
import type { MarketCode } from "@/lib/markets";
import { shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

import { requireView } from "../../../access";
import { countChange, fmt, loadBookingsPage, percentChange, periodSub } from "../../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("bookings.pages"))("clinics") };
}

// A clinic's page (plan 4.15): its cards for the period, and a table that
// compares the period before, the period and the time since the booking log
// started.
export default async function BookingClinic({
  params,
  searchParams,
}: {
  params: Promise<{ market: string; clinicId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market: param, clinicId } = await params;
  const { market } = await requireView(param, "booking-statistics");
  // Before the grey shapes, so a clinic from another market answers 404.
  const reg = await registry(market, "booking-statistics");
  if (reg && !reg.clinics.some((c) => String(c.id) === clinicId)) notFound();
  return (
    <WhileLoading>
      <Content market={market} clinicId={clinicId} searchParams={searchParams} />
    </WhileLoading>
  );
}

async function Content({
  market,
  clinicId,
  searchParams,
}: {
  market: MarketCode;
  clinicId: string;
  searchParams: Promise<SearchParams>;
}) {
  const t = await getTranslations("bookings");
  const loaded = await loadBookingsPage(market, t("pages.clinics"), await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const clinic = page.registry.clinics.find((c) => String(c.id) === clinicId);
  if (!clinic) notFound();

  const one = new Set(clinic.epr ? [clinic.epr] : []);
  const pick = (range: { from: string; to: string } | null): BookingCounts | null =>
    range && clinic.epr ? (bookingsByClinic(page.source.days, range, one).get(clinic.epr) ?? null) : null;
  const visits = (range: { from: string; to: string } | null) =>
    range && clinic.epr ? (visitsByClinic(page.source.visits, range, one).get(clinic.epr) ?? 0) : 0;
  const now = pick(page.range) ?? {
    created: 0,
    rescheduled: 0,
    cancelled: 0,
    createFailed: 0,
    rescheduleFailed: 0,
    cancelFailed: 0,
  };
  const before = pick(page.prev);
  const since = pick({ from: page.first, to: page.registry.today });
  const ratio = per100(now.created, visits(page.range));
  const tries = now.created + now.createFailed;

  const back = `/${market}/booking-statistics/clinics${filterSearch(withFilters(page.filters, { clinics: [] }))}`;
  const rowsKeys = [
    "created",
    "rescheduled",
    "cancelled",
    "createFailed",
    "rescheduleFailed",
    "cancelFailed",
  ] as const;
  const column = (c: BookingCounts | null, k: (typeof rowsKeys)[number]) => (c ? fmt(c[k]) : "n/a");

  return (
    <>
      <Link
        href={back}
        className="mb-3 inline-flex items-center gap-1.5 text-paragraph-xs text-muted-foreground no-underline focus-ring hover:text-foreground"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        {t("clinic.back")}
      </Link>
      {page.head(clinic.name, t("lead.clinic", { region: clinic.region }))}
      <Section title={page.periodLabel} sub={await periodSub("bookings", page.range, page.prev, page.first)}>
        <StatGrid>
          <StatCard
            label={t("cards.created.label")}
            value={fmt(now.created)}
            unit={t("cards.created.unit")}
            change={await percentChange(now.created, before?.created ?? null)}
            note={t("cards.created.note")}
          />
          <StatCard
            label={t("cards.rescheduled.label")}
            value={fmt(now.rescheduled)}
            unit={t("cards.rescheduled.unit")}
            change={await percentChange(now.rescheduled, before?.rescheduled ?? null)}
            note={t("cards.rescheduled.note")}
          />
          <StatCard
            label={t("cards.cancelled.label")}
            value={fmt(now.cancelled)}
            unit={t("cards.cancelled.unit")}
            change={await percentChange(now.cancelled, before?.cancelled ?? null, false)}
            note={t("cards.cancelled.note")}
          />
          <StatCard
            label={t("cards.failed.label")}
            value={fmt(now.createFailed)}
            unit={t("cards.failed.unit")}
            change={await countChange(now.createFailed, before?.createFailed ?? null)}
            note={
              now.createFailed
                ? t("clinic.failedNote", { share: Math.round((100 * now.createFailed) / Math.max(1, tries)) })
                : t("cards.failed.none")
            }
            attention={now.createFailed > 0}
          />
        </StatGrid>
      </Section>
      <Section title={t("clinic.compared")} sub={t("clinic.comparedSub")}>
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <Table>
            <thead>
              <tr>
                <PlainHeader />
                <HeaderTip
                  label={t("clinic.before")}
                  tip={
                    page.prev
                      ? t("clinic.tips.before", {
                          from: shortDate(page.prev.from),
                          to: shortDate(page.prev.to),
                        })
                      : t("clinic.tips.noBefore", { first: shortDate(page.first) })
                  }
                  numeric
                />
                <HeaderTip
                  label={page.periodLabel}
                  tip={t("clinic.tips.period", {
                    from: shortDate(page.range.from),
                    to: shortDate(page.range.to),
                  })}
                  numeric
                />
                <HeaderTip
                  label={t("clinic.since", { first: shortDate(page.first) })}
                  tip={t("clinic.tips.since", {
                    first: shortDate(page.first),
                    today: shortDate(page.registry.today),
                  })}
                  numeric
                  alignRight
                />
              </tr>
            </thead>
            <tbody>
              {rowsKeys.map((k) => (
                <tr key={k} className="last:*:border-b-0">
                  <td className={CELL}>{t(`clinic.rows.${k}`)}</td>
                  <td className={cn(CELL, NUM)}>{column(before, k)}</td>
                  <td className={cn(CELL, NUM)}>{column(now, k)}</td>
                  <td className={cn(CELL, NUM)}>{column(since, k)}</td>
                </tr>
              ))}
              <tr className="last:*:border-b-0">
                <td className={CELL}>{t("clinic.rows.per100")}</td>
                <td className={cn(CELL, NUM)}>
                  {before ? (per100(before.created, visits(page.prev))?.toFixed(1) ?? "n/a") : "n/a"}
                </td>
                <td className={cn(CELL, NUM)}>{ratio === null ? "n/a" : ratio.toFixed(1)}</td>
                <td className={cn(CELL, NUM)}>
                  {since
                    ? (per100(since.created, visits({ from: page.first, to: page.registry.today }))?.toFixed(
                        1,
                      ) ?? "n/a")
                    : "n/a"}
                </td>
              </tr>
            </tbody>
          </Table>
        </div>
      </Section>
    </>
  );
}
