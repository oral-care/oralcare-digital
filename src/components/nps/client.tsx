"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, XAxis, YAxis } from "recharts";

import { PartsBar, SEGMENT, SEGMENT_BUTTON } from "@/components/bookings/parts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { average, FEW_ANSWERS, nps, type NpsTypeRow, type NpsWeek } from "@/lib/nps/figures";
import { shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

// The client parts of NPS (plan 4.16): NPS per week with the answers as bars
// and the chosen period shaded, and By treatment with its two choices.

const NO_CONFIG: ChartConfig = {};
const number = new Intl.NumberFormat("en-GB");

/** The NPS axis starts at 70, or lower when a week is lower, in whole tens. */
function npsAxis(values: (number | null)[]): { from: number; ticks: number[] } {
  const lowest = Math.min(70, ...values.filter((v): v is number => v !== null));
  const from = Math.max(-100, Math.floor(lowest / 10) * 10);
  const step = 100 - from <= 40 ? 10 : 100 - from <= 100 ? 20 : 50;
  const ticks: number[] = [];
  for (let v = 100; v >= from; v -= step) ticks.unshift(v);
  if (ticks[0] !== from) ticks.unshift(from);
  return { from, ticks };
}

/** The answers axis is twice the busiest week, rounded up, so the bars keep below the line. */
function answersAxis(most: number): number {
  const unit = 10 ** Math.floor(Math.log10(most * 2));
  return Math.ceil((most * 2) / unit) * unit;
}

export function NpsTrend({ weeks, range }: { weeks: NpsWeek[]; range: { from: string; to: string } }) {
  const t = useTranslations("nps.trend");
  const rows = weeks.filter((w) => w.scored > 0).map((w) => ({ ...w, nps: nps(w) }));
  const { from, ticks } = npsAxis(rows.map((r) => r.nps));
  const topAnswers = answersAxis(Math.max(10, ...rows.map((r) => r.scored)));
  return (
    <div className="rounded-xl border border-border bg-card px-5 pt-4 pb-4">
      <ChartContainer config={NO_CONFIG} className="aspect-auto h-70 w-full text-paragraph-nano">
        <ComposedChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: 0 }} title={t("title")}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <ReferenceArea
            yAxisId="nps"
            x1={range.from}
            x2={range.to}
            fill="var(--color-oc-green-100)"
            fillOpacity={1}
            ifOverflow="hidden"
          />
          <XAxis
            dataKey="week"
            tickLine={false}
            axisLine={false}
            tickFormatter={(week: string) => shortDate(week)}
            minTickGap={24}
          />
          <YAxis
            yAxisId="nps"
            domain={[from, 100]}
            ticks={ticks}
            tickLine={false}
            axisLine={false}
            width={36}
          />
          <YAxis
            yAxisId="answers"
            orientation="right"
            domain={[0, topAnswers]}
            ticks={[0, topAnswers / 2, topAnswers]}
            tickLine={false}
            axisLine={false}
            width={44}
            tickFormatter={(v: number) => number.format(v)}
          />
          <ChartTooltip
            cursor={{ fill: "var(--chart-grid)" }}
            isAnimationActive={false}
            content={({ active, label }) => {
              const w = rows.find((r) => r.week === label);
              return active && w ? (
                <div className="min-w-40 rounded-lg bg-card px-3 py-2.5 text-paragraph-mini leading-4.5 shadow-md ring-1 ring-foreground/10">
                  <strong className="font-semibold">{t("weekFrom", { day: shortDate(w.week) })}</strong>
                  <div className="flex justify-between gap-4">
                    <span>{t("nps")}</span>
                    <span className="tabular-nums">{w.nps}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span>{t("answers")}</span>
                    <span className="tabular-nums">{number.format(w.scored)}</span>
                  </div>
                </div>
              ) : null;
            }}
          />
          <Bar
            yAxisId="answers"
            dataKey="scored"
            fill="var(--color-oc-green-200)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
          <Line
            yAxisId="nps"
            dataKey="nps"
            type="linear"
            stroke="var(--chart-1)"
            strokeWidth={2.2}
            dot={{ r: 3, fill: "var(--chart-1)" }}
            activeDot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
      <p className="mt-1 text-paragraph-mini text-muted-foreground">{t("axis", { from })}</p>
    </div>
  );
}

const SPLIT = { promoters: "fill-oc-green-600", passives: "fill-border-3", detractors: "fill-oc-orange-400" };

export function NpsTreatments({
  treatments,
  types,
  sub,
  typesSub,
}: {
  treatments: NpsTypeRow[];
  types: NpsTypeRow[];
  sub: string;
  typesSub: string;
}) {
  const t = useTranslations("nps.treatments");
  const tb = useTranslations("bookings.treatments");
  const [view, setView] = useState<"treatments" | "types">("treatments");
  const [all, setAll] = useState(false);
  const rows = (view === "types" ? types : treatments).slice().sort((a, b) => b.scored - a.scored);
  const shown = view === "types" && !all ? rows.slice(0, 12) : rows;
  return (
    <section className="mb-8">
      <div className="mb-3">
        <h2 className="text-paragraph-large font-semibold">{t("title")}</h2>
        <p className="mt-0.5 text-paragraph-small text-muted-foreground">
          {view === "types" ? typesSub : sub}
        </p>
      </div>
      <div className="rounded-xl border border-border bg-card p-6">
        <div className={cn(SEGMENT, "mb-4")}>
          {(["treatments", "types"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
                setAll(false);
              }}
              className={SEGMENT_BUTTON}
            >
              {tb(v)}
            </button>
          ))}
        </div>
        <div className="flex flex-col">
          {shown.map((r) => {
            const avg = average(r);
            return (
              <div
                key={r.name}
                className="flex items-center gap-3 border-b border-border py-2 text-paragraph-xs last:border-b-0"
              >
                <span className="w-52 flex-none">
                  {r.name}
                  {view === "types" ? (
                    <small className="block text-paragraph-nano text-muted-foreground">
                      {tb("countedAs", { group: r.group })}
                    </small>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <PartsBar
                    parts={[
                      { value: r.promoters, className: SPLIT.promoters },
                      { value: r.passives, className: SPLIT.passives },
                      { value: r.detractors, className: SPLIT.detractors },
                    ]}
                  />
                </span>
                <span
                  className={cn(
                    "w-14 flex-none text-right text-paragraph-regular font-semibold tabular-nums",
                    r.scored < FEW_ANSWERS && "text-soon",
                  )}
                >
                  {nps(r)}
                  <small className="block text-paragraph-nano font-normal text-muted-foreground">
                    {avg === null ? "" : t("avg", { average: avg.toFixed(1) })}
                  </small>
                </span>
                <span className="w-24 flex-none text-right whitespace-nowrap text-muted-foreground">
                  {t("answers", { count: number.format(r.scored) })}
                </span>
              </div>
            );
          })}
        </div>
        {view === "types" && rows.length > 12 ? (
          <button
            type="button"
            onClick={() => setAll(!all)}
            className="mt-4 text-paragraph-xs font-semibold focus-ring hover:underline"
          >
            {all ? tb("showTop") : tb("showAll", { count: rows.length })}
          </button>
        ) : null}
      </div>
    </section>
  );
}
