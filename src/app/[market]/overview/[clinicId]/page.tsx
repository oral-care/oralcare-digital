import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import { firstSlotText, waitText } from "@/components/availability/labels";
import { Panel, Section } from "@/components/availability/section";
import { StatusBadge } from "@/components/availability/status-badge";
import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, NUM, Table } from "@/components/data-table/table";
import { CommentList } from "@/components/nps/comments";
import { SignalChips, SourceBoxes } from "@/components/overview/parts";
import { canOpenView } from "@/lib/auth/permissions";
import { filterSearch, withFilters, type SearchParams } from "@/lib/availability/filters";
import { clinicTreatmentRows } from "@/lib/availability/views";
import { bookingsByType, bookingsPerDay, bookingsPerWeek, per100 } from "@/lib/bookings/figures";
import { average, FEW_ANSWERS, nps, npsByType, npsPerWeek, responseRate } from "@/lib/nps/figures";
import { treatmentLines, weekLines } from "@/lib/overview/clinic";
import { sourcesOf, totalsOf, type Totals } from "@/lib/overview/figures";
import { shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

import { requireOverview } from "../../access";
import { shownComments } from "../../nps/shared";
import { loadOverview, overviewPeriod } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("overview"))("title") };
}

// A clinic in Clinic overview (plan 4.18): its signals, a box per source, each
// treatment with its slots, bookings and NPS, the weeks, the clinic next to
// its region and the market, and with Comments what its patients wrote.
export default async function OverviewClinic({
  params,
  searchParams,
}: {
  params: Promise<{ market: string; clinicId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market: param, clinicId } = await params;
  const { viewer, market } = await requireOverview(param);
  const t = await getTranslations("overview");
  const ta = await getTranslations("availability");
  const loaded = await loadOverview(viewer, market, t("title"), await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const row = page.all.find((r) => String(r.clinic.id) === clinicId);
  if (!row) notFound();
  const { has, range } = page;
  const id = row.clinic.id;
  const epr = page.epr.get(id);
  const one = new Set(epr ? [epr] : []);
  const period = filterSearch(withFilters(page.filters, { clinics: [] }));

  const av = page.availability;
  const treatments = treatmentLines({
    availability: av
      ? clinicTreatmentRows({ clinicId: id, treatments: av.data.treatments, pairs: av.pairs })
      : null,
    bookings:
      page.bookings && epr ? bookingsByType(page.bookings.types, range, one, "treatment", page.site) : null,
    nps: page.nps && epr ? npsByType(page.nps.types, range, one, "treatment", page.site) : null,
    site: page.site,
  });
  const bookingWeeks =
    page.bookings && epr
      ? bookingsPerWeek(
          bookingsPerDay(page.bookings.days, { from: "2000-01-01", to: range.to }, one),
          page.bookings.visits,
          one,
        )
      : null;
  const weeks = weekLines(bookingWeeks, page.nps && epr ? npsPerWeek(page.nps.days, one) : null, 8);

  const regionRows = page.all.filter((r) => r.clinic.region === row.clinic.region);
  const columns: [string, Totals][] = [
    [row.clinic.name, totalsOf([row])],
    [t("compare.region", { region: row.clinic.region }), totalsOf(regionRows)],
    [t("compare.market"), totalsOf(page.all)],
  ];
  const compareLines: [string, string, (x: Totals) => string][] = [];
  if (has.bookings) {
    compareLines.push(
      [
        t("compare.per100"),
        t("compare.per100Tip"),
        (x) =>
          x.bookings ? (per100(x.bookings.now.created, x.bookings.visits)?.toFixed(1) ?? "n/a") : "n/a",
      ],
      [
        t("compare.failedShare"),
        t("compare.failedShareTip"),
        (x) => {
          const b = x.bookings?.now;
          const tries = b ? b.created + b.createFailed : 0;
          return b && tries ? ((100 * b.createFailed) / tries).toFixed(1) : "n/a";
        },
      ],
    );
  }
  if (has.nps) {
    compareLines.push(
      [t("compare.nps"), t("compare.npsTip"), (x) => String(x.nps ? (nps(x.nps.now) ?? "n/a") : "n/a")],
      [
        t("compare.average"),
        t("compare.averageTip"),
        (x) => (x.nps ? (average(x.nps.now)?.toFixed(1) ?? "n/a") : "n/a"),
      ],
      [
        t("compare.detractors"),
        t("compare.detractorsTip"),
        (x) =>
          x.nps && x.nps.now.scored ? ((100 * x.nps.now.detractors) / x.nps.now.scored).toFixed(1) : "n/a",
      ],
      [
        t("compare.rate"),
        t("compare.rateTip"),
        (x) => (x.nps ? `${Math.round(responseRate(x.nps.now) ?? 0)}%` : "n/a"),
      ],
    );
  }
  if (has.availability) {
    compareLines.push([
      t("compare.good"),
      t("compare.goodTip"),
      (x) => t("compare.goodValue", { count: x.status.good, total: x.clinics }),
    ]);
  }

  const comments =
    canOpenView(viewer, "nps-comments") && epr
      ? await shownComments(
          market,
          page.all.map((r) => ({ ...r.clinic, epr: page.epr.get(r.clinic.id) ?? null })),
          range.from,
          range.to,
          one,
        )
      : null;

  const back = (
    <Link
      href={`/${market}/overview${filterSearch(withFilters(page.filters, { clinics: [] }))}`}
      className="mb-3 inline-flex items-center gap-1.5 text-paragraph-xs text-muted-foreground no-underline focus-ring hover:text-foreground"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {t("back")}
    </Link>
  );
  const sources = [has.availability, has.bookings, has.nps].filter(Boolean).length;

  return (
    <>
      {page.head(row.clinic.name, t("clinicLead", { region: row.clinic.region }), back)}
      {row.signals.length ? (
        <div className="mb-8 rounded-xl border border-status-attention-border bg-status-attention px-5 py-4">
          <p className="mb-2 text-paragraph-xs font-semibold text-status-attention-text">
            {t("worth", { count: row.signals.length, sources: sourcesOf(row), total: sources })}
          </p>
          <SignalChips signals={row.signals} />
        </div>
      ) : null}

      <Section title={page.periodLabel} sub={await overviewPeriod(range, page.prev)}>
        <SourceBoxes
          totals={totalsOf([row])}
          clinic={row}
          has={has}
          ga={page.ga}
          links={{
            availability: `/${market}/availability/clinics/${id}${period}`,
            bookings: `/${market}/booking-statistics/clinics/${id}${period}`,
            nps: `/${market}/nps/clinics/${id}${period}`,
          }}
        />
      </Section>

      <Section title={t("treatments.title")} sub={t("treatments.sub")}>
        <Panel>
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <HeaderTip label={t("treatments.columns.treatment")} tip={t("treatments.tips.treatment")} />
                  {has.availability ? (
                    <>
                      <HeaderTip label={t("treatments.columns.site")} tip={t("treatments.tips.site")} />
                      <HeaderTip label={t("treatments.columns.first")} tip={t("treatments.tips.first")} />
                    </>
                  ) : null}
                  {has.bookings ? (
                    <HeaderTip
                      label={t("treatments.columns.created")}
                      tip={t("treatments.tips.created")}
                      numeric
                    />
                  ) : null}
                  {has.nps ? (
                    <>
                      <HeaderTip label={t("treatments.columns.nps")} tip={t("treatments.tips.nps")} numeric />
                      <HeaderTip
                        label={t("treatments.columns.answers")}
                        tip={t("treatments.tips.answers")}
                        numeric
                        alignRight
                      />
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {treatments.map((l) => {
                  const score = l.nps ? nps(l.nps) : null;
                  return (
                    <tr key={l.group} className="last:*:border-b-0">
                      <td className={cn(CELL, "font-medium")}>{l.group}</td>
                      {has.availability ? (
                        <>
                          <td className={CELL}>
                            {l.site.length === 0 ? (
                              <span className="text-muted-foreground">{t("treatments.notInMenu")}</span>
                            ) : (
                              <span className="flex flex-wrap gap-1.5">
                                {l.site.map((s) => (
                                  <StatusBadge
                                    key={s.treatment.id}
                                    tone={
                                      s.site === "online"
                                        ? s.availability?.kind === "good"
                                          ? "good"
                                          : "low"
                                        : "neutral"
                                    }
                                  >
                                    {s.treatment.name}:{" "}
                                    {s.site === "online"
                                      ? ta(`status.${s.availability?.kind === "good" ? "good" : "low"}`)
                                      : s.site === "later" && s.firstSlot
                                        ? firstSlotText(ta, s.firstSlot)
                                        : ta(`status.${s.site === "unknown" ? "unknown" : "notOnline"}`)}
                                  </StatusBadge>
                                ))}
                              </span>
                            )}
                          </td>
                          <td className={cn(CELL, "whitespace-nowrap")}>
                            {l.site
                              .map((s) =>
                                s.firstFree && typeof s.firstFree === "object"
                                  ? waitText(ta, s.firstFree)
                                  : null,
                              )
                              .filter((x): x is string => x !== null)[0] ?? ""}
                          </td>
                        </>
                      ) : null}
                      {has.bookings ? <td className={cn(CELL, NUM)}>{l.created ?? 0}</td> : null}
                      {has.nps ? (
                        <>
                          <td className={cn(CELL, NUM)}>
                            {l.nps && l.nps.scored >= FEW_ANSWERS / 3 && score !== null ? (
                              score
                            ) : (
                              <span className="text-muted-foreground">
                                {l.nps ? t("treatments.few") : ""}
                              </span>
                            )}
                          </td>
                          <td className={cn(CELL, NUM)}>{l.nps?.scored ?? 0}</td>
                        </>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        </Panel>
      </Section>

      {has.bookings || has.nps ? (
        <Section title={t("weeks.title")} sub={t("weeks.sub")}>
          <Panel>
            <Table>
              <thead>
                <tr>
                  <HeaderTip label={t("weeks.columns.week")} tip={t("weeks.tips.week")} />
                  {has.bookings ? (
                    <>
                      <HeaderTip label={t("weeks.columns.created")} tip={t("weeks.tips.created")} numeric />
                      <HeaderTip label={t("weeks.columns.per100")} tip={t("weeks.tips.per100")} numeric />
                    </>
                  ) : null}
                  {has.nps ? (
                    <>
                      <HeaderTip label={t("weeks.columns.nps")} tip={t("weeks.tips.nps")} numeric />
                      <HeaderTip
                        label={t("weeks.columns.answers")}
                        tip={t("weeks.tips.answers")}
                        numeric
                        alignRight
                      />
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {weeks.map((w) => {
                  const score = w.nps ? nps(w.nps) : null;
                  const ratio = w.created !== null && w.visits ? per100(w.created, w.visits) : null;
                  return (
                    <tr
                      key={w.week}
                      className={cn("last:*:border-b-0", w.days < 7 && "text-muted-foreground")}
                    >
                      <td className={CELL}>
                        {t("weeks.from", { day: shortDate(w.week) })}
                        {w.days < 7 ? (
                          <span className="ml-2 text-paragraph-mini">{t("weeks.partial")}</span>
                        ) : null}
                      </td>
                      {has.bookings ? (
                        <>
                          <td className={cn(CELL, NUM)}>{w.created ?? 0}</td>
                          <td className={cn(CELL, NUM)}>{ratio === null ? "n/a" : ratio.toFixed(1)}</td>
                        </>
                      ) : null}
                      {has.nps ? (
                        <>
                          <td className={cn(CELL, NUM)}>{score ?? "n/a"}</td>
                          <td className={cn(CELL, NUM)}>{w.nps?.scored ?? 0}</td>
                        </>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Panel>
        </Section>
      ) : null}

      <Section
        title={t("compare.title")}
        sub={t("compare.sub", { region: row.clinic.region, clinics: regionRows.length })}
      >
        <Panel>
          <Table>
            <thead>
              <tr>
                <th className="border-b border-border" />
                {columns.map(([label], i) => (
                  <HeaderTip
                    key={label}
                    label={label}
                    tip={t(
                      i === 0
                        ? "compare.tips.clinic"
                        : i === 1
                          ? "compare.tips.region"
                          : "compare.tips.market",
                    )}
                    numeric
                    alignRight={i === columns.length - 1}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {compareLines.map(([label, tip, f]) => (
                <tr key={label} className="last:*:border-b-0">
                  <td className={CELL} title={tip}>
                    {label}
                  </td>
                  {columns.map(([name, x], i) => (
                    <td
                      key={name}
                      className={cn(CELL, NUM, i === 0 ? "font-semibold" : "text-muted-foreground")}
                    >
                      {f(x)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      </Section>

      {comments !== null ? (
        <Section
          title={t("comments.title")}
          sub={t("comments.sub", { from: shortDate(range.from), to: shortDate(range.to) })}
        >
          <CommentList comments={comments} />
        </Section>
      ) : null}
    </>
  );
}
