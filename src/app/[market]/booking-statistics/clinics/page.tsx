import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { ChangeText } from "@/components/bookings/parts";
import { ClickRow } from "@/components/data-table/click-row";
import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, NUM, PlainHeader, SortHeader, Table } from "@/components/data-table/table";
import { WhileLoading } from "@/components/layout/while-loading";
import { filterSearch, type SearchParams } from "@/lib/availability/filters";
import { bookingsByClinic, per100, visitsByClinic } from "@/lib/bookings/figures";
import type { MarketCode } from "@/lib/markets";
import { cn } from "@/lib/utils";

import { requireView } from "../../access";
import { countChange, fmt, loadBookingsPage, percentChange } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("bookings.pages"))("clinics") };
}

const KEYS = ["created", "per100", "rescheduled", "cancelled", "failed"] as const;
type Key = (typeof KEYS)[number] | "name";

// Clinics (plan 4.15): every clinic in the filter with its online bookings in
// the period, sorted by a column in the address (o, and d=asc to turn it).
export default async function BookingClinics({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market } = await requireView((await params).market, "booking-statistics");
  return (
    <WhileLoading>
      <Content market={market} searchParams={searchParams} />
    </WhileLoading>
  );
}

async function Content({
  market,
  searchParams,
}: {
  market: MarketCode;
  searchParams: Promise<SearchParams>;
}) {
  const t = await getTranslations("bookings");
  const title = t("pages.clinics");
  const query = await searchParams;
  const loaded = await loadBookingsPage(market, title, query);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { source, range, prev, chosen, epr } = page;

  const now = bookingsByClinic(source.days, range, epr);
  const before = prev ? bookingsByClinic(source.days, prev, epr) : null;
  const ever = bookingsByClinic(source.days, { from: page.first, to: page.registry.today }, epr);
  const visits = visitsByClinic(source.visits, range, epr);
  const key: Key =
    typeof query.o === "string" && ([...KEYS, "name"] as string[]).includes(query.o)
      ? (query.o as Key)
      : "created";
  const asc = query.d === "asc";

  const rows = await Promise.all(
    chosen.map(async (c) => {
      const counts = c.epr ? now.get(c.epr) : undefined;
      const v = c.epr ? (visits.get(c.epr) ?? 0) : 0;
      return {
        clinic: c,
        counts,
        visits: v,
        ratio: counts ? per100(counts.created, v) : null,
        notOnline: !c.epr || (ever.get(c.epr)?.created ?? 0) === 0,
        change: counts
          ? await percentChange(counts.created, before && c.epr ? (before.get(c.epr)?.created ?? 0) : null)
          : null,
        failedChange: counts
          ? await countChange(
              counts.createFailed,
              before && c.epr ? (before.get(c.epr)?.createFailed ?? 0) : null,
            )
          : null,
      };
    }),
  );
  const value = (r: (typeof rows)[number]): number | string => {
    if (key === "name") return r.clinic.name;
    if (!r.counts) return -1;
    if (key === "per100") return r.ratio ?? -1;
    if (key === "failed") return r.counts.createFailed;
    return r.counts[key];
  };
  rows.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const order = typeof x === "string" ? x.localeCompare(String(y), "sv") : x - (y as number);
    return (asc ? order : -order) || a.clinic.name.localeCompare(b.clinic.name, "sv");
  });

  const base = filterSearch(page.filters);
  const sortHref = (k: Key) => {
    const turn = key === k && !asc;
    const extra = `o=${k}${turn ? "&d=asc" : ""}`;
    return `/${market}/booking-statistics/clinics${base ? `${base}&${extra}` : `?${extra}`}`;
  };
  const state = (k: Key) => (key === k ? (asc ? "asc" : "desc") : null);
  const clinicHref = (id: number) => `/${market}/booking-statistics/clinics/${id}${base}`;

  return (
    <>
      {page.head(title, t("lead.clinics"))}
      <div className="mt-5 overflow-x-auto rounded-xl border border-border bg-card">
        <Table>
          <thead>
            <tr>
              <SortHeader
                label={t("table.clinic")}
                tip={t("table.tips.clinic")}
                href={sortHref("name")}
                state={state("name")}
              />
              <HeaderTip label={t("table.region")} tip={t("table.tips.region")} />
              {KEYS.map((k) => (
                <SortHeader
                  key={k}
                  label={t(`table.${k}`)}
                  tip={t(`table.tips.${k}`)}
                  href={sortHref(k)}
                  state={state(k)}
                  numeric
                  alignRight={k === "failed"}
                />
              ))}
              <PlainHeader />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <ClickRow key={r.clinic.id} href={clinicHref(r.clinic.id)} muted={!r.counts}>
                <td className={cn(CELL, "font-semibold")}>
                  <Link href={clinicHref(r.clinic.id)} className="text-inherit no-underline focus-ring">
                    {r.clinic.name}
                  </Link>
                </td>
                <td className={cn(CELL, "text-muted-foreground")}>{r.clinic.region}</td>
                <td className={cn(CELL, NUM)}>
                  {r.notOnline ? (
                    <span className="rounded-full bg-status-neutral px-2 py-0.5 text-paragraph-mini text-status-neutral-text">
                      {t("table.notOnline")}
                    </span>
                  ) : (
                    <>
                      {fmt(r.counts?.created ?? 0)}
                      <ChangeText change={r.change} className="block text-paragraph-mini" />
                    </>
                  )}
                </td>
                <td className={cn(CELL, NUM)}>
                  {r.ratio === null ? "" : r.ratio.toFixed(1)}
                  {r.visits ? (
                    <span className="block text-paragraph-mini text-muted-foreground">
                      {t("table.visits", { visits: fmt(r.visits) })}
                    </span>
                  ) : null}
                </td>
                <td className={cn(CELL, NUM)}>{r.counts ? fmt(r.counts.rescheduled) : ""}</td>
                <td className={cn(CELL, NUM)}>{r.counts ? fmt(r.counts.cancelled) : ""}</td>
                <td className={cn(CELL, NUM)}>
                  {r.counts && r.counts.createFailed ? (
                    <>
                      <span className="font-semibold text-attention">{fmt(r.counts.createFailed)}</span>
                      <span className="block text-paragraph-mini text-muted-foreground">
                        {t("table.tries", { count: fmt(r.counts.createFailed + r.counts.created) })}
                      </span>
                    </>
                  ) : r.counts ? (
                    "0"
                  ) : (
                    ""
                  )}
                  <ChangeText
                    change={r.counts?.createFailed ? r.failedChange : null}
                    className="block text-paragraph-mini"
                  />
                </td>
                <td className={cn(CELL, "w-10 text-muted-foreground")}>
                  <ChevronRight aria-hidden="true" className="size-4" />
                </td>
              </ClickRow>
            ))}
          </tbody>
        </Table>
      </div>
    </>
  );
}
