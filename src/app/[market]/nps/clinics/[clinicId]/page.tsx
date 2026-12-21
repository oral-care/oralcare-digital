import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Section } from "@/components/availability/section";
import { StatCard, StatGrid } from "@/components/availability/stat-card";
import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, NUM, PlainHeader, Table } from "@/components/data-table/table";
import { NpsTreatments } from "@/components/nps/client";
import { CommentList } from "@/components/nps/comments";
import { Hero } from "@/components/nps/parts";
import { canOpenView } from "@/lib/auth/permissions";
import { filterSearch, withFilters, type SearchParams } from "@/lib/availability/filters";
import { registry } from "@/lib/bookings/data/load";
import type { MarketCode } from "@/lib/markets";
import {
  average,
  emptyNps,
  nps,
  npsByClinic,
  npsByType,
  npsTotals,
  responseRate,
  type NpsCounts,
} from "@/lib/nps/figures";
import { shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

import { requireView } from "../../../access";
import { countChange, fmt, loadNpsPage, percentChange, periodSub } from "../../../booking-statistics/shared";
import { averageChange, pointsChange, shownComments } from "../../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nps.pages"))("clinics") };
}

// A clinic's NPS page (plan 4.16): the same heading as NPS for the clinic, and
// a table that compares the period before, the period, the time since the
// answers started and all clinics in the period, and with Comments what the
// clinic's patients wrote.
export default async function NpsClinic({
  params,
  searchParams,
}: {
  params: Promise<{ market: string; clinicId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market: param, clinicId } = await params;
  const { viewer, market } = await requireView(param, "nps");
  // Before the slow read, so a clinic from another market answers 404 at once.
  const reg = await registry(market, "nps");
  if (reg && !reg.clinics.some((c) => String(c.id) === clinicId)) notFound();
  return (
    <Content
      market={market}
      clinicId={clinicId}
      searchParams={searchParams}
      comments={canOpenView(viewer, "nps-comments")}
    />
  );
}

async function Content({
  market,
  clinicId,
  searchParams,
  comments,
}: {
  market: MarketCode;
  clinicId: string;
  searchParams: Promise<SearchParams>;
  /** Whether the viewer has Comments. */
  comments: boolean;
}) {
  const t = await getTranslations("nps");
  const loaded = await loadNpsPage(market, t("pages.clinics"), await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const clinic = page.registry.clinics.find((c) => String(c.id) === clinicId);
  if (!clinic) notFound();

  const one = new Set(clinic.epr ? [clinic.epr] : []);
  const pick = (range: { from: string; to: string } | null): NpsCounts | null =>
    range && clinic.epr ? (npsByClinic(page.source.days, range, one).get(clinic.epr) ?? null) : null;
  const now = pick(page.range) ?? emptyNps();
  const before = pick(page.prev);
  const since = pick({ from: page.first, to: page.registry.today });
  const market_ = npsTotals(
    page.source.days,
    page.range,
    new Set(page.registry.clinics.flatMap((c) => (c.epr ? [c.epr] : []))),
  );
  const written =
    comments && clinic.epr
      ? await shownComments(market, page.registry.clinics, page.range.from, page.range.to, one)
      : comments
        ? []
        : null;
  const rate = responseRate(now);
  const back = `/${market}/nps/clinics${filterSearch(withFilters(page.filters, { clinics: [] }))}`;
  const rows: [string, (c: NpsCounts | null) => string][] = [
    [t("clinic.rows.average"), (c) => (c && c.scored ? average(c)!.toFixed(1) : "n/a")],
    [t("clinic.rows.nps"), (c) => (c && c.scored ? String(nps(c)) : "n/a")],
    [t("clinic.rows.answers"), (c) => (c ? fmt(c.scored) : "n/a")],
    [
      t("clinic.rows.rate"),
      (c) => (c && responseRate(c) !== null ? `${Math.round(responseRate(c)!)}%` : "n/a"),
    ],
    [t("clinic.rows.promoters"), (c) => (c ? fmt(c.promoters) : "n/a")],
    [t("clinic.rows.passives"), (c) => (c ? fmt(c.passives) : "n/a")],
    [t("clinic.rows.detractors"), (c) => (c ? fmt(c.detractors) : "n/a")],
    [t("clinic.rows.visits"), (c) => (c ? fmt(c.visits) : "n/a")],
  ];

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
      <Section title={page.periodLabel} sub={await periodSub("nps", page.range, page.prev, page.first)}>
        <div className="grid gap-3 wide:grid-cols-2">
          <Hero
            c={now}
            label={t("hero.labelRegion")}
            avgChange={await averageChange(now, before)}
            npsChange={await pointsChange(now, before)}
          />
          <StatGrid columns={2}>
            <StatCard
              label={t("cards.answers.label")}
              value={fmt(now.scored)}
              unit={t("cards.answers.unit")}
              change={await percentChange(now.scored, before?.scored ?? null)}
              note={t("cards.answers.note")}
            />
            <StatCard
              label={t("cards.rate.label")}
              value={rate === null ? "n/a" : `${Math.round(rate)}%`}
              unit={t("cards.rate.unit")}
              note={t("cards.rate.note", { responded: fmt(now.responded), sent: fmt(now.sent) })}
            />
            <StatCard
              label={t("cards.asked.label")}
              value={`${Math.round((100 * now.sent) / Math.max(1, now.visits))}%`}
              unit={t("cards.asked.unit")}
              note={t("cards.asked.note", { sent: fmt(now.sent), visits: fmt(now.visits) })}
            />
            <StatCard
              label={t("cards.detractors.label")}
              value={fmt(now.detractors)}
              unit={t("cards.detractors.unit")}
              change={await countChange(now.detractors, before?.detractors ?? null)}
              note={
                now.detractors
                  ? t("cards.detractors.note", { followups: fmt(now.followups), feedback: fmt(now.feedback) })
                  : t("cards.detractors.none")
              }
              attention={now.detractors > 0}
            />
          </StatGrid>
        </div>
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
                <HeaderTip label={t("clinic.market")} tip={t("clinic.tips.market")} numeric alignRight />
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f]) => (
                <tr key={label} className="last:*:border-b-0">
                  <td className={CELL}>{label}</td>
                  <td className={cn(CELL, NUM)}>{f(before)}</td>
                  <td className={cn(CELL, NUM)}>{f(now)}</td>
                  <td className={cn(CELL, NUM)}>{f(since)}</td>
                  <td className={cn(CELL, NUM, "text-muted-foreground")}>{f(market_)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Section>
      <NpsTreatments
        treatments={npsByType(page.source.types, page.range, one, "treatment", page.registry.treatments)}
        types={npsByType(page.source.types, page.range, one, "type", page.registry.treatments)}
        sub={t("treatments.sub", { period: page.periodLabel })}
        typesSub={t("treatments.typesSub", { period: page.periodLabel })}
      />
      {comments ? (
        <Section
          title={t("comments.clinic.title")}
          sub={t("comments.clinic.sub", { from: shortDate(page.range.from), to: shortDate(page.range.to) })}
        >
          {written === null ? (
            <p className="text-paragraph-small text-muted-foreground">{t("readFailed.title")}</p>
          ) : (
            <CommentList comments={written} />
          )}
        </Section>
      ) : null}
    </>
  );
}
