import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { Section } from "@/components/availability/section";
import { SEGMENT } from "@/components/bookings/parts";
import { AttentionList, OverviewTable, RegionTable, SourceBoxes } from "@/components/overview/parts";
import { filterSearch, withFilters, type SearchParams } from "@/lib/availability/filters";
import { needsAttention, regionRows, sortRows, firstDesc } from "@/lib/overview/figures";
import { cn } from "@/lib/utils";

import { requireOverview } from "../access";
import { loadOverview, overviewPeriod, tableChoice } from "./shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("overview"))("title") };
}

// Clinic overview (plan 4.18): a box per source, the clinics that need
// attention, and every clinic or region with each source side by side.
export default async function Overview({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { viewer, market } = await requireOverview((await params).market);
  const t = await getTranslations("overview");
  const search = await searchParams;
  const loaded = await loadOverview(viewer, market, t("title"), search);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { rows, has, filters } = page;
  const choice = tableChoice(search);
  const desc = choice.desc ?? firstDesc(choice.sort);
  const sources = [has.availability, has.bookings, has.nps].filter(Boolean).length;

  const base = filterSearch(filters);
  const withParams = (extra: Record<string, string>) => {
    const params = new URLSearchParams(base.replace(/^\?/, ""));
    for (const [k, v] of Object.entries(extra)) params.set(k, v);
    return `/${market}/overview?${params.toString()}`;
  };
  const clinicHref = (id: number) =>
    `/${market}/overview/${id}${filterSearch(withFilters(filters, { clinics: [] }))}`;
  const attention = needsAttention(rows);
  const showAll = search.all === "1";
  const links = {
    availability: `/${market}/availability${filterSearch(withFilters(filters, {}))}`,
    bookings: `/${market}/booking-statistics${base}`,
    nps: `/${market}/nps${base}`,
  };

  return (
    <>
      {page.head(t("title"), t("lead"))}
      <Section title={page.periodLabel} sub={await overviewPeriod(page.range, page.prev)}>
        <SourceBoxes totals={page.totals} has={has} ga={page.ga} links={links} />
      </Section>

      <Section title={t("attention.title")} sub={t("attention.sub")}>
        <AttentionList
          rows={attention}
          sources={sources}
          showAll={showAll}
          hrefOf={clinicHref}
          allHref={withParams(showAll ? {} : { all: "1" })}
        />
      </Section>

      <Section
        title={t("table.title")}
        sub={choice.regions ? t("table.subRegions") : t("table.subClinics")}
        action={
          <div className={SEGMENT} role="group" aria-label={t("table.rows")}>
            {(["clinics", "regions"] as const).map((k) => {
              const on = (k === "regions") === choice.regions;
              return (
                <Link
                  key={k}
                  href={k === "regions" ? withParams({ rows: "regions" }) : `/${market}/overview${base}`}
                  scroll={false}
                  aria-current={on ? "true" : undefined}
                  className={cn(
                    "px-3 py-1.5 text-paragraph-xs no-underline focus-ring",
                    on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(`table.${k}`)}
                </Link>
              );
            })}
          </div>
        }
      >
        {choice.regions ? (
          <RegionTable
            regions={regionRows(rows)}
            totals={page.totals}
            has={has}
            totalLabel={filters.clinics.length ? t("table.chosen") : t("table.market")}
            hrefOf={(r) =>
              `/${market}/overview${filterSearch(withFilters(filters, { clinics: r.rows.map((x) => x.clinic.id) }))}`
            }
          />
        ) : (
          <OverviewTable
            rows={sortRows(rows, choice.sort, desc)}
            has={has}
            sort={choice.sort}
            desc={desc}
            sortHref={(key, d) => withParams({ o: `${d ? "-" : ""}${key}` })}
            hrefOf={clinicHref}
          />
        )}
      </Section>
    </>
  );
}
