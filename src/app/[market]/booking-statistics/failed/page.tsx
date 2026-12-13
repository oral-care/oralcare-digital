import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { Section } from "@/components/availability/section";
import { StatCard, StatGrid } from "@/components/availability/stat-card";
import { FailedChart, FailedList, type FailedDay } from "@/components/bookings/failed";
import { InfoLine } from "@/components/bookings/parts";
import { WhileLoading } from "@/components/layout/while-loading";
import type { SearchParams } from "@/lib/availability/filters";
import { failuresIn, type FailureKind } from "@/lib/bookings/figures";
import type { MarketCode } from "@/lib/markets";
import { daySpan, shortDate } from "@/lib/time";

import { requireView } from "../../access";
import { countChange, fmt, loadBookingsPage, periodSub } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("bookings.pages"))("failed") };
}

const KINDS: FailureKind[] = ["create", "reschedule", "cancel"];

// Failed bookings (plan 4.15): the attempts Muntra said no to in the period,
// per kind, per day and one by one. The treatment isn't logged for a failed
// attempt, so the list says so.
export default async function FailedBookings({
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
  const title = t("pages.failed");
  const loaded = await loadBookingsPage(market, title, await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { source, range, prev, epr, chosen } = page;

  const now = failuresIn(source.failures, range, epr);
  const before = prev ? failuresIn(source.failures, prev, epr) : null;
  const clinicOf = new Map(chosen.flatMap((c) => (c.epr ? [[c.epr, c] as const] : [])));
  const byClinic = new Map<string, number>();
  for (const f of now) byClinic.set(f.clinic, (byClinic.get(f.clinic) ?? 0) + 1);
  const top = [...byClinic.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, n]) => `${clinicOf.get(id)?.name ?? id} ${n}`);

  const perDay = new Map<string, FailedDay>(
    daySpan(range.from, range.to).map((day) => [day, { day, create: 0, reschedule: 0, cancel: 0 }]),
  );
  for (const f of now) perDay.get(f.day)![f.kind] += 1;

  const cards = await Promise.all(
    KINDS.map(async (kind) => {
      const list = now.filter((f) => f.kind === kind);
      const latest = list[0];
      const clinics = new Set(list.map((f) => f.clinic)).size;
      return (
        <StatCard
          key={kind}
          label={t(`failed.cards.${kind}.label`)}
          value={fmt(list.length)}
          unit={t("failed.unit")}
          change={await countChange(
            list.length,
            before ? before.filter((f) => f.kind === kind).length : null,
          )}
          note={
            latest
              ? t(`failed.cards.${kind}.note`, { clinics, day: shortDate(latest.day), time: latest.time })
              : t(`failed.cards.${kind}.none`)
          }
          attention={list.length > 0}
        />
      );
    }),
  );

  return (
    <>
      {page.head(title, t("lead.failed"))}
      <Section title={page.periodLabel} sub={await periodSub("bookings", range, prev, page.first)}>
        <StatGrid>
          {cards}
          <StatCard
            label={t("failed.cards.clinics.label")}
            value={fmt(byClinic.size)}
            unit={t("failed.cards.clinics.unit", { total: chosen.length })}
            note={
              top.length
                ? t("failed.cards.clinics.note", { clinics: top.join(", ") })
                : t("failed.cards.clinics.none")
            }
          />
        </StatGrid>
      </Section>
      <InfoLine label={t("online.inDevelopmentLabel")} text={t("failed.inDevelopment")} />
      <Section
        title={t("failed.perDay")}
        sub={t("failed.perDaySub", { from: shortDate(range.from), to: shortDate(range.to) })}
      >
        <FailedChart days={[...perDay.values()]} />
      </Section>
      <Section title={t("failed.list")} sub={t("failed.listSub", { count: now.length })}>
        <FailedList
          rows={now.map((f) => ({
            day: f.day,
            time: f.time,
            clinic: clinicOf.get(f.clinic)?.name ?? f.clinic,
            region: clinicOf.get(f.clinic)?.region ?? "",
            kind: f.kind,
            code: f.code,
          }))}
        />
      </Section>
    </>
  );
}
