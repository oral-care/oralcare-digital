import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { Section } from "@/components/availability/section";
import { StatCard, StatGrid } from "@/components/availability/stat-card";
import { NpsTreatments, NpsTrend } from "@/components/nps/client";
import { CommentRows } from "@/components/nps/comments";
import { Funnel, Hero, RankList, Scores, Speed, WhenRows, type RankRow } from "@/components/nps/parts";
import { canOpenView } from "@/lib/auth/permissions";
import { filterSearch, type SearchParams } from "@/lib/availability/filters";
import { weekStart } from "@/lib/bookings/figures";
import type { MarketCode } from "@/lib/markets";
import {
  average,
  FEW_ANSWERS,
  nps,
  npsByClinic,
  npsByTime,
  npsByType,
  npsPerWeek,
  npsTotals,
  responseRate,
  scoreCounts,
} from "@/lib/nps/figures";
import { shortDate } from "@/lib/time";

import { requireView } from "../access";
import { countChange, fmt, loadNpsPage, percentChange, periodSub } from "../booking-statistics/shared";
import { averageChange, pointsChange, shownComments } from "./shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nps.pages"))("overview") };
}

// NPS (plan 4.16): the average score first, then NPS explained, the cards,
// NPS over time, the scores, from visit to answer, where to look, what
// patients write (with Comments), by treatment, when the visit was and how
// fast patients answer.
export default async function NpsOverview({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { viewer, market } = await requireView((await params).market, "nps");
  return (
    <Content market={market} searchParams={searchParams} comments={canOpenView(viewer, "nps-comments")} />
  );
}

async function Content({
  market,
  searchParams,
  comments,
}: {
  market: MarketCode;
  searchParams: Promise<SearchParams>;
  /** Whether the viewer has Comments. */
  comments: boolean;
}) {
  const t = await getTranslations("nps");
  const title = t("pages.overview");
  const loaded = await loadNpsPage(market, title, await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { source, range, prev, epr, chosen } = page;
  const written = comments
    ? await shownComments(market, page.registry.clinics, range.from, range.to, epr)
    : null;
  const latest = (written ?? [])
    .filter((c) => c.text !== null && c.score !== null && c.score <= 6)
    .slice(0, 5);

  const now = npsTotals(source.days, range, epr);
  const before = prev ? npsTotals(source.days, prev, epr) : null;
  const rate = responseRate(now);
  const rateBefore = before ? responseRate(before) : null;
  const rateChange =
    rate !== null && rateBefore !== null && Math.round(rate) !== Math.round(rateBefore)
      ? {
          text: `${rate > rateBefore ? "↑" : "↓"} ${t("cards.rate.change", { change: Math.abs(Math.round(rate) - Math.round(rateBefore)), before: Math.round(rateBefore) })}`,
          tone: rate > rateBefore ? ("up" as const) : ("down" as const),
        }
      : null;
  const byClinic = npsByClinic(source.days, range, epr);
  const clinicOf = new Map(chosen.flatMap((c) => (c.epr ? [[c.epr, c] as const] : [])));
  const enough = [...byClinic.entries()].filter(([, c]) => c.scored >= FEW_ANSWERS);
  const rank = (
    entries: [string, typeof now][],
    value: (c: typeof now) => string,
    small: (c: typeof now) => string,
  ): RankRow[] =>
    entries.flatMap(([id, c]) => {
      const clinic = clinicOf.get(id);
      return clinic
        ? [{ id: clinic.id, name: clinic.name, region: clinic.region, value: value(c), small: small(c) }]
        : [];
    });
  const avgText = (c: typeof now) => t("look.avg", { average: average(c)!.toFixed(1) });
  const low = rank(
    [...enough].sort((a, b) => nps(a[1])! - nps(b[1])!).slice(0, 5),
    (c) => String(nps(c)),
    avgText,
  );
  const high = rank(
    [...enough].sort((a, b) => nps(b[1])! - nps(a[1])!).slice(0, 5),
    (c) => String(nps(c)),
    avgText,
  );
  const worst = rank(
    [...byClinic.entries()]
      .filter(([, c]) => c.detractors > 0)
      .sort((a, b) => b[1].detractors - a[1].detractors)
      .slice(0, 5),
    (c) => fmt(c.detractors),
    (c) => `${Math.round((100 * c.detractors) / Math.max(1, c.scored))}%`,
  );
  const times = npsByTime(source.hours, range, epr);
  const base = nps(now) ?? 0;
  const hh = (h: number) => String(h % 24).padStart(2, "0");
  const days = (await getTranslations("bookings")).raw("heat.longDays") as string[];
  const href = (id: number) => `/${market}/nps/clinics/${id}`;
  const sub = await periodSub("nps", range, prev, page.first);

  return (
    <>
      {page.head(title, t("lead.overview"))}
      <Section title={page.periodLabel} sub={sub}>
        <div className="grid gap-3 wide:grid-cols-2">
          <Hero
            c={now}
            label={t("hero.label")}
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
              change={rateChange}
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
              link={{ href: `/${market}/nps/clinics?o=detractors`, text: t("cards.detractors.link") }}
            />
          </StatGrid>
        </div>
      </Section>

      <Section title={t("trend.title")} sub={t("trend.sub")}>
        <NpsTrend
          weeks={npsPerWeek(source.days, epr)}
          range={{ from: weekStart(range.from), to: weekStart(range.to) }}
        />
      </Section>

      <div className="grid gap-3 wide:grid-cols-2">
        <Section
          title={t("scores.title")}
          sub={t("scores.sub", { period: page.periodLabel, count: fmt(now.scored) })}
        >
          <div className="rounded-xl border border-border bg-card p-6">
            <Scores counts={scoreCounts(source.scores, range, epr)} />
          </div>
        </Section>
        <Section title={t("funnel.title")} sub={t("funnel.sub", { period: page.periodLabel })}>
          <Funnel c={now} />
        </Section>
      </div>

      <Section title={t("look.title")} sub={t("look.sub", { period: page.periodLabel, few: FEW_ANSWERS })}>
        <div className="grid gap-3 wide:grid-cols-3">
          <RankList title={t("look.lowest")} rows={low} empty={t("look.none")} hrefOf={href} />
          <RankList title={t("look.highest")} rows={high} empty={t("look.none")} hrefOf={href} />
          <RankList title={t("look.detractors")} rows={worst} empty={t("look.noDetractors")} hrefOf={href} />
        </div>
      </Section>

      {comments ? (
        <Section
          title={t("comments.latest.title")}
          sub={t("comments.latest.sub", { from: shortDate(range.from), to: shortDate(range.to) })}
        >
          <div className="rounded-xl border border-border bg-card px-5 pt-1 pb-4">
            {written === null ? (
              <p className="pt-4 text-paragraph-small text-muted-foreground">{t("readFailed.title")}</p>
            ) : (
              <>
                {latest.length ? (
                  <CommentRows comments={latest} />
                ) : (
                  <p className="pt-4 text-paragraph-small text-muted-foreground">
                    {t("comments.latest.none")}
                  </p>
                )}
                <Link
                  href={`/${market}/nps/comments${filterSearch(page.filters)}`}
                  className="mt-3 inline-flex items-center gap-1 text-paragraph-xs font-semibold no-underline focus-ring hover:underline"
                >
                  {t("comments.latest.all", { count: written.length })}
                  <ArrowRight aria-hidden="true" className="size-3.5" />
                </Link>
              </>
            )}
          </div>
        </Section>
      ) : null}

      <NpsTreatments
        treatments={npsByType(source.types, range, epr, "treatment", page.registry.treatments)}
        types={npsByType(source.types, range, epr, "type", page.registry.treatments)}
        sub={t("treatments.sub", { period: page.periodLabel })}
        typesSub={t("treatments.typesSub", { period: page.periodLabel })}
      />

      <div className="grid gap-3 wide:grid-cols-2">
        <Section title={t("when.title")} sub={t("when.sub", { period: page.periodLabel.toLowerCase() })}>
          <div className="rounded-xl border border-border bg-card p-6">
            <p className="mb-4 text-paragraph-xs text-muted-foreground">{t("when.caption", { base })}</p>
            <div className="grid gap-6 wide:grid-cols-2">
              <div>
                <h3 className="mb-2 text-paragraph-xs font-semibold">{t("when.weekday")}</h3>
                <WhenRows
                  base={base}
                  rows={times.weekdays.flatMap((c, i) =>
                    c.scored >= FEW_ANSWERS ? [{ label: days[i]!, c }] : [],
                  )}
                />
              </div>
              <div>
                <h3 className="mb-2 text-paragraph-xs font-semibold">{t("when.hour")}</h3>
                <WhenRows
                  base={base}
                  rows={[...times.hours.entries()]
                    .sort((a, b) => a[0] - b[0])
                    .flatMap(([h, c]) =>
                      c.scored >= FEW_ANSWERS
                        ? [{ label: t("when.hourLabel", { from: hh(h), to: hh(h + 1) }), c }]
                        : [],
                    )}
                />
              </div>
            </div>
          </div>
        </Section>
        <Section title={t("speed.title")} sub={t("speed.sub", { first: shortDate(page.first) })}>
          <Speed buckets={source.speed.buckets} median={source.speed.median} />
        </Section>
      </div>
    </>
  );
}
