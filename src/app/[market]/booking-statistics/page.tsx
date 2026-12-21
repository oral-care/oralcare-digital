import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { Section } from "@/components/availability/section";
import { StatCard, StatGrid } from "@/components/availability/stat-card";
import { BookingsChart } from "@/components/bookings/bookings-chart";
import { BookingHeat } from "@/components/bookings/heat";
import { GaPanels, WeekShareChart } from "@/components/bookings/panels";
import { InfoLine } from "@/components/bookings/parts";
import { BookingTreatments } from "@/components/bookings/treatments";
import type { SearchParams } from "@/lib/availability/filters";
import { gaBookings } from "@/lib/bookings/data/load";
import {
  bookingHeat,
  bookingsByClinic,
  bookingsByType,
  bookingsPerDay,
  bookingsPerWeek,
  bookingTotals,
  heatSummary,
  per100,
  visitsByClinic,
  weekStart,
} from "@/lib/bookings/figures";
import type { MarketCode } from "@/lib/markets";
import { shortDate } from "@/lib/time";

import { requireView } from "../access";
import { countChange, fmt, loadBookingsPage, percentChange, periodSub } from "./shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("bookings.pages"))("overview") };
}

// Online bookings (plan 4.15): the cards, a summary, online bookings per 100
// visits, bookings over time, by treatment, when patients book, and new
// patients and channels from Google Analytics.
export default async function OnlineBookings({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market } = await requireView((await params).market, "booking-statistics");
  return <Content market={market} searchParams={searchParams} />;
}

async function Content({
  market,
  searchParams,
}: {
  market: MarketCode;
  searchParams: Promise<SearchParams>;
}) {
  const t = await getTranslations("bookings");
  const title = t("pages.overview");
  const loaded = await loadBookingsPage(market, title, await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { source, range, prev, epr, chosen, registry } = page;

  const now = bookingTotals(source.days, range, epr);
  const before = prev ? bookingTotals(source.days, prev, epr) : null;
  const byClinic = bookingsByClinic(source.days, range, epr);
  const visits = visitsByClinic(source.visits, range, epr);
  const visitTotal = [...visits.values()].reduce((s, n) => s + n, 0);
  const ratio = per100(now.created, visitTotal);
  const withBookings = [...byClinic.values()].filter((c) => c.created > 0).length;
  const failing = [...byClinic.entries()]
    .filter(([, c]) => c.createFailed > 0)
    .sort((a, b) => b[1].createFailed - a[1].createFailed);
  const name = (eprId: string) => chosen.find((c) => c.epr === eprId)?.name ?? eprId;
  const top = [...byClinic.entries()].sort((a, b) => b[1].created - a[1].created)[0];
  const heat = bookingHeat(source.hours, range, epr);
  const outside = heatSummary(heat.created).outside;
  const ga = await gaBookings();
  const gaNew =
    ga && ga.patients.new + ga.patients.existing > 0
      ? (100 * ga.patients.new) / (ga.patients.new + ga.patients.existing)
      : null;

  const all = { from: page.first, to: registry.today };
  const days = bookingsPerDay(source.days, all, epr);
  const weeks = bookingsPerWeek(days, source.visits, epr);
  const ranked = [...visits.entries()]
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ id, value: per100(byClinic.get(id)!.created, v)! }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 3);

  const change = await percentChange(now.created, before?.created ?? null);
  const summaryChange =
    before && before.created
      ? (() => {
          const d = Math.round((100 * (now.created - before.created)) / before.created);
          return d === 0
            ? t("summary.same")
            : t(d > 0 ? "summary.more" : "summary.fewer", { change: Math.abs(d) });
        })()
      : "";
  const sub = await periodSub("bookings", range, prev, page.first);
  // Bold figures in the summary, as in Month ahead (plan 4.15).
  const b = (chunks: React.ReactNode) => <strong className="font-semibold">{chunks}</strong>;
  const failedJoined = failing.slice(0, 3).map(([id, c]) => `${name(id)} (${fmt(c.createFailed)})`);

  return (
    <>
      {page.head(title, t("lead.overview"))}

      <Section title={page.periodLabel} sub={sub}>
        <StatGrid>
          <StatCard
            label={t("cards.created.label")}
            value={fmt(now.created)}
            unit={t("cards.created.unit")}
            change={change}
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
              now.createFailed ? t("cards.failed.note", { clinics: failing.length }) : t("cards.failed.none")
            }
            attention={now.createFailed > 0}
            link={{ href: `/${market}/booking-statistics/failed`, text: t("cards.failed.link") }}
          />
        </StatGrid>
        <div className="mt-3">
          <StatGrid>
            <StatCard
              label={t("cards.per100.label")}
              value={ratio === null ? "n/a" : ratio.toFixed(1)}
              unit={t("cards.per100.unit")}
              note={t("cards.per100.note", { created: fmt(now.created), visits: fmt(visitTotal) })}
            />
            <StatCard
              label={t("cards.clinics.label")}
              value={fmt(withBookings)}
              unit={t("cards.clinics.unit", { total: chosen.length })}
              note={t("cards.clinics.note")}
            />
            <StatCard
              label={t("cards.outside.label")}
              value={outside === null ? "n/a" : `${Math.round(outside)}%`}
              unit={t("cards.outside.unit")}
              note={t("cards.outside.note")}
            />
            <StatCard
              label={t("cards.newPatients.label")}
              value={gaNew === null ? "n/a" : `${Math.round(gaNew)}%`}
              unit={t("cards.newPatients.unit")}
              note={
                ga
                  ? t("cards.newPatients.note", {
                      from: shortDate(ga.from),
                      to: shortDate(ga.to),
                      fetched: shortDate(ga.fetched),
                    })
                  : t("cards.newPatients.none")
              }
            />
          </StatGrid>
        </div>
      </Section>

      <Section title={t("summary.title")} sub={page.periodLabel}>
        <div className="rounded-xl border border-border bg-card px-6 py-5 text-summary">
          <p className="max-w-195">
            {t.rich("summary.made", {
              b,
              from: shortDate(range.from),
              to: shortDate(range.to),
              created: fmt(now.created),
              clinics: withBookings,
              change: summaryChange,
            })}{" "}
            {top && top[1].created
              ? t.rich("summary.top", { b, clinic: name(top[0]), count: fmt(top[1].created) })
              : null}{" "}
            {t.rich("summary.changed", {
              b,
              rescheduled: fmt(now.rescheduled),
              cancelled: fmt(now.cancelled),
            })}
          </p>
          {now.createFailed ? (
            <p className="mt-3 max-w-195">
              {t.rich("summary.failed", {
                b,
                count: fmt(now.createFailed),
                clinics: failedJoined.join(", "),
              })}
            </p>
          ) : null}
        </div>
      </Section>

      <Section title={t("online.title")} sub={t("online.sub", { period: page.periodLabel })}>
        <InfoLine label={t("online.inDevelopmentLabel")} text={t("online.inDevelopment")} />
        <div className="grid gap-3 wide:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-6">
            <h3 className="text-paragraph-xs font-semibold">{t("online.per100")}</h3>
            <p className="mt-2 text-stat tabular-nums">
              {ratio === null ? "n/a" : ratio.toFixed(1)}{" "}
              <small className="text-paragraph-regular font-medium text-muted-foreground">
                {t("online.perVisits")}
              </small>
            </p>
            <p className="mt-1.5 text-paragraph-xs text-muted-foreground">
              {t("online.counts", { created: fmt(now.created), visits: fmt(visitTotal) })}
            </p>
            {ranked.length ? (
              <p className="mt-4 text-paragraph-xs text-muted-foreground">
                {t("online.most", {
                  clinics: ranked.map((r) => `${name(r.id)} ${r.value.toFixed(1)}`).join(", "),
                })}
              </p>
            ) : null}
          </div>
          <div className="rounded-xl border border-border bg-card p-6">
            <h3 className="text-paragraph-xs font-semibold">{t("online.perWeek")}</h3>
            <p className="mt-0.5 text-paragraph-xs text-muted-foreground">{t("online.perWeekSub")}</p>
            <WeekShareChart
              weeks={weeks.map((w) => ({
                week: w.week,
                value: per100(w.created, w.visits),
                created: w.created,
                visits: w.visits,
                whole: w.days === 7,
              }))}
            />
          </div>
        </div>
      </Section>

      <Section title={t("chart.title")} sub={t("chart.sub", { first: shortDate(page.first) })}>
        <BookingsChart
          days={days}
          weeks={weeks.map((w) => ({ ...w, day: w.week }))}
          range={{
            from: range.from,
            to: range.to,
            weekFrom: weekStart(range.from),
            weekTo: weekStart(range.to),
          }}
        />
      </Section>

      <BookingTreatments
        treatments={bookingsByType(source.types, range, epr, "treatment", registry.treatments)}
        types={bookingsByType(source.types, range, epr, "type", registry.treatments)}
        sub={t("treatments.sub", { period: page.periodLabel })}
        typesSub={t("treatments.typesSub", { period: page.periodLabel })}
      />

      <BookingHeat heat={heat} sub={t("heat.sub", { period: page.periodLabel.toLowerCase() })} />

      <GaPanels ga={ga} />
    </>
  );
}
