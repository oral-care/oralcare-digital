import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { ChangeText } from "@/components/bookings/parts";
import { ClickRow } from "@/components/data-table/click-row";
import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, NUM, PlainHeader, SortHeader, Table } from "@/components/data-table/table";
import { WhileLoading } from "@/components/layout/while-loading";
import { NpsBar } from "@/components/nps/parts";
import { filterSearch, type SearchParams } from "@/lib/availability/filters";
import type { MarketCode } from "@/lib/markets";
import { average, FEW_ANSWERS, nps, npsByClinic, responseRate } from "@/lib/nps/figures";
import { cn } from "@/lib/utils";

import { requireView } from "../../access";
import { fmt, loadNpsPage } from "../../booking-statistics/shared";
import { pointsChange } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nps.pages"))("clinics") };
}

const KEYS = ["average", "nps", "answers", "rate", "detractors"] as const;
type Key = (typeof KEYS)[number] | "name";

// Clinics (plan 4.16): every clinic in the filter with its average score and
// NPS in the period. Fewer than 30 answers is grey with "Few answers".
export default async function NpsClinics({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market } = await requireView((await params).market, "nps");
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
  const t = await getTranslations("nps");
  const title = t("pages.clinics");
  const query = await searchParams;
  const loaded = await loadNpsPage(market, title, query);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { source, range, prev, chosen, epr } = page;
  const now = npsByClinic(source.days, range, epr);
  const before = prev ? npsByClinic(source.days, prev, epr) : null;
  const key: Key =
    typeof query.o === "string" && ([...KEYS, "name"] as string[]).includes(query.o)
      ? (query.o as Key)
      : "nps";
  const asc = query.d === "asc";

  const rows = await Promise.all(
    chosen.map(async (clinic) => {
      const c = clinic.epr ? now.get(clinic.epr) : undefined;
      const b = clinic.epr && before ? (before.get(clinic.epr) ?? null) : null;
      return {
        clinic,
        c: c && c.visits > 0 ? c : undefined,
        change:
          c && c.scored >= FEW_ANSWERS && b && b.scored >= FEW_ANSWERS ? await pointsChange(c, b) : null,
      };
    }),
  );
  const value = (r: (typeof rows)[number]): number | string => {
    if (key === "name") return r.clinic.name;
    if (!r.c || !r.c.scored) return -999;
    if (key === "average") return average(r.c)!;
    if (key === "nps") return nps(r.c)!;
    if (key === "answers") return r.c.scored;
    if (key === "rate") return responseRate(r.c) ?? -1;
    return r.c.detractors;
  };
  rows.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const order = typeof x === "string" ? x.localeCompare(String(y), "sv") : x - (y as number);
    return (asc ? order : -order) || a.clinic.name.localeCompare(b.clinic.name, "sv");
  });
  const base = filterSearch(page.filters);
  const sortHref = (k: Key) => {
    const extra = `o=${k}${key === k && !asc ? "&d=asc" : ""}`;
    return `/${market}/nps/clinics${base ? `${base}&${extra}` : `?${extra}`}`;
  };
  const state = (k: Key) => (key === k ? (asc ? "asc" : "desc") : null);
  const clinicHref = (id: number) => `/${market}/nps/clinics/${id}${base}`;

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
              {KEYS.slice(0, 4).map((k) => (
                <SortHeader
                  key={k}
                  label={t(`table.${k}`)}
                  tip={t(`table.tips.${k}`)}
                  href={sortHref(k)}
                  state={state(k)}
                  numeric
                />
              ))}
              <HeaderTip label={t("table.scores")} tip={t("table.tips.scores")} />
              <SortHeader
                label={t("table.detractors")}
                tip={t("table.tips.detractors")}
                href={sortHref("detractors")}
                state={state("detractors")}
                numeric
                alignRight
              />
              <PlainHeader />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ clinic, c, change }) => {
              const few = !c || c.scored < FEW_ANSWERS;
              const a = c ? average(c) : null;
              return (
                <ClickRow key={clinic.id} href={clinicHref(clinic.id)} muted={!c}>
                  <td className={cn(CELL, "font-semibold")}>
                    <Link href={clinicHref(clinic.id)} className="text-inherit no-underline focus-ring">
                      {clinic.name}
                    </Link>
                    <span className="block text-paragraph-mini font-normal text-muted-foreground">
                      {clinic.region}
                    </span>
                  </td>
                  {c ? (
                    <>
                      <td className={cn(CELL, NUM, "font-semibold", few && "text-soon")}>
                        {a === null ? "n/a" : a.toFixed(1)}
                      </td>
                      <td className={cn(CELL, NUM)}>
                        <span className={cn("font-semibold", few && "text-soon")}>{nps(c) ?? "n/a"}</span>
                        {few ? (
                          <span className="block text-paragraph-mini text-muted-foreground">
                            {t("table.few")}
                          </span>
                        ) : (
                          <ChangeText change={change} className="block text-paragraph-mini" />
                        )}
                      </td>
                      <td className={cn(CELL, NUM)}>{fmt(c.scored)}</td>
                      <td className={cn(CELL, NUM)}>
                        {responseRate(c) === null ? "n/a" : `${Math.round(responseRate(c)!)}%`}
                      </td>
                      <td className={cn(CELL, "w-32")}>
                        <NpsBar c={c} />
                      </td>
                      <td className={cn(CELL, NUM)}>
                        {c.detractors ? (
                          <span className="font-semibold text-attention">{fmt(c.detractors)}</span>
                        ) : (
                          "0"
                        )}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className={cn(CELL, NUM)}>
                        <span className="rounded-full bg-status-neutral px-2 py-0.5 text-paragraph-mini text-status-neutral-text">
                          {t("table.noData")}
                        </span>
                      </td>
                      <td className={CELL} colSpan={5} />
                    </>
                  )}
                  <td className={cn(CELL, "w-10 text-muted-foreground")}>
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </td>
                </ClickRow>
              );
            })}
          </tbody>
        </Table>
      </div>
    </>
  );
}
