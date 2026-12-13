import { TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { Section } from "@/components/availability/section";
import { StatCard, StatGrid } from "@/components/availability/stat-card";
import { EmptyState } from "@/components/layout/empty-state";
import { CommentList, type ShownComment } from "@/components/nps/comments";
import type { SearchParams } from "@/lib/availability/filters";
import type { MarketCode } from "@/lib/markets";
import { npsTotals } from "@/lib/nps/figures";
import { shortDate } from "@/lib/time";

import { requireView } from "../../access";
import { countChange, fmt, loadNpsPage, percentChange, periodSub } from "../../booking-statistics/shared";
import { shownComments } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nps.pages"))("comments") };
}

// Comments (plan 4.16): what patients write when they answer the NPS SMS and
// when they reply to the follow-up, for those with Comments. The cards count
// them, and the list shows them newest first. There is no Excel file: the
// comments never leave the page.
export default async function NpsComments({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { market } = await requireView((await params).market, "nps-comments");
  return <Content market={market} searchParams={searchParams} />;
}

async function Content({
  market,
  searchParams,
}: {
  market: MarketCode;
  searchParams: Promise<SearchParams>;
}) {
  const t = await getTranslations("nps");
  const title = t("pages.comments");
  const loaded = await loadNpsPage(market, title, await searchParams);
  if ("content" in loaded) return loaded.content;
  const { page } = loaded;
  const { source, range, prev, epr, chosen } = page;
  const head = page.head(title, t("lead.comments"), false);

  const all = await shownComments(market, page.registry.clinics, prev?.from ?? range.from, range.to, epr);
  if (all === null) {
    return (
      <>
        {head}
        <EmptyState icon={TriangleAlert} title={t("readFailed.title")} text={t("readFailed.text")} />
      </>
    );
  }
  const within = (r: { from: string; to: string }) => all.filter((c) => c.day >= r.from && c.day <= r.to);
  const now = within(range);
  const before = prev ? within(prev) : null;
  const written = (list: ShownComment[]) => list.filter((c) => c.text !== null).length;
  const fromDetractors = (list: ShownComment[]) =>
    list.filter((c) => c.text !== null && c.score !== null && c.score <= 6).length;
  const replies = (list: ShownComment[]) => list.filter((c) => c.reply !== null).length;
  const counts = npsTotals(source.days, range, epr);
  const clinics = new Set(now.map((c) => c.clinic)).size;

  return (
    <>
      {head}
      <Section title={page.periodLabel} sub={await periodSub("nps", range, prev, page.first)}>
        <StatGrid>
          <StatCard
            label={t("comments.cards.comments.label")}
            value={fmt(written(now))}
            unit={t("comments.cards.comments.unit")}
            change={await percentChange(written(now), before ? written(before) : null)}
            note={
              counts.responded > 0
                ? t("comments.cards.comments.note", {
                    share: Math.round((100 * written(now)) / counts.responded),
                  })
                : t("comments.cards.comments.none")
            }
          />
          <StatCard
            label={t("comments.cards.detractors.label")}
            value={fmt(fromDetractors(now))}
            unit={t("comments.cards.detractors.unit")}
            change={await countChange(fromDetractors(now), before ? fromDetractors(before) : null)}
            note={
              counts.detractors > 0
                ? t("comments.cards.detractors.note", {
                    count: fmt(fromDetractors(now)),
                    detractors: fmt(counts.detractors),
                  })
                : t("comments.cards.detractors.none")
            }
          />
          <StatCard
            label={t("comments.cards.replies.label")}
            value={fmt(replies(now))}
            unit={t("comments.cards.replies.unit")}
            change={await countChange(replies(now), before ? replies(before) : null, true)}
            note={
              counts.followups > 0
                ? t("comments.cards.replies.note", {
                    count: fmt(replies(now)),
                    followups: fmt(counts.followups),
                  })
                : t("comments.cards.replies.none")
            }
          />
          <StatCard
            label={t("comments.cards.clinics.label")}
            value={fmt(clinics)}
            unit={t("comments.cards.clinics.unit", { total: chosen.length })}
            note={t("comments.cards.clinics.note")}
          />
        </StatGrid>
      </Section>
      <Section
        title={t("comments.listTitle")}
        sub={t("comments.listSub", { from: shortDate(range.from), to: shortDate(range.to) })}
      >
        <CommentList comments={now} />
      </Section>
    </>
  );
}
