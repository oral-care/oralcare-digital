"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import type { DayPoint } from "@/lib/bookings/figures";
import { dayLabel, shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

import { yTicks } from "../charts/scale";
import { SEGMENT, SEGMENT_BUTTON } from "./parts";

// Bookings over time (plan 4.15): New, Rescheduled, Cancelled and Failed per
// day or per week since the booking log started, with the chosen period
// shaded. The legend shows and hides the lines.

const SERIES = [
  { key: "created", stroke: "var(--chart-1)", swatch: "bg-chart-1" },
  { key: "rescheduled", stroke: "var(--chart-2)", swatch: "bg-chart-2" },
  { key: "cancelled", stroke: "var(--chart-7)", swatch: "bg-chart-7" },
  { key: "failed", stroke: "var(--chart-marker)", swatch: "bg-chart-marker" },
] as const;
type Key = (typeof SERIES)[number]["key"];

const NO_CONFIG: ChartConfig = {};
const number = new Intl.NumberFormat("en-GB");

export function BookingsChart({
  days,
  weeks,
  range,
}: {
  days: DayPoint[];
  weeks: (DayPoint & { days: number })[];
  range: { from: string; to: string; weekFrom: string; weekTo: string };
}) {
  const t = useTranslations("bookings.chart");
  const [grain, setGrain] = useState<"day" | "week">("day");
  const [hidden, setHidden] = useState<Key[]>([]);
  const rows = grain === "day" ? days : weeks;
  const shown = SERIES.filter((s) => !hidden.includes(s.key));
  const ticks = yTicks(rows.flatMap((r) => shown.map((s) => r[s.key])));
  const every = Math.max(1, Math.ceil(rows.length / 8));
  const xTicks = rows.filter((_, i) => i % every === 0).map((r) => r.day);
  const label = (day: string) => (grain === "day" ? dayLabel(day) : t("weekFrom", { day: shortDate(day) }));

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
        <div className="flex flex-1 flex-wrap gap-1.5">
          {SERIES.map((s) => {
            const off = hidden.includes(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={!off}
                onClick={() => setHidden(off ? hidden.filter((k) => k !== s.key) : [...hidden, s.key])}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-paragraph-mini focus-ring",
                  off && "opacity-40",
                )}
              >
                <span aria-hidden="true" className={cn("h-0.5 w-3 rounded-full", s.swatch)} />
                {t(s.key)}
              </button>
            );
          })}
        </div>
        <div className={SEGMENT}>
          {(["day", "week"] as const).map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={grain === g}
              onClick={() => setGrain(g)}
              className={SEGMENT_BUTTON}
            >
              {t(g)}
            </button>
          ))}
        </div>
      </div>
      <div className="px-5 pt-2 pb-4">
        <ChartContainer config={NO_CONFIG} className="aspect-auto h-70 w-full text-paragraph-nano">
          <LineChart data={rows} margin={{ top: 12, right: 12, bottom: 0, left: 0 }} title={t("title")}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <ReferenceArea
              x1={grain === "day" ? range.from : range.weekFrom}
              x2={grain === "day" ? range.to : range.weekTo}
              fill="var(--color-oc-green-100)"
              fillOpacity={1}
              ifOverflow="hidden"
            />
            <XAxis
              dataKey="day"
              ticks={xTicks}
              interval={0}
              tickLine={false}
              axisLine={false}
              tickFormatter={(day: string) => shortDate(day)}
            />
            <YAxis
              domain={[0, ticks.at(-1) ?? 10]}
              ticks={ticks}
              interval={0}
              tickLine={false}
              axisLine={false}
              width={40}
              tickFormatter={(value: number) => number.format(value)}
            />
            <ChartTooltip
              cursor={{ stroke: "var(--chart-guide)" }}
              isAnimationActive={false}
              content={({ active, label: day }) =>
                active && typeof day === "string" ? (
                  <div className="min-w-40 rounded-lg bg-card px-3 py-2.5 text-paragraph-mini leading-4.5 shadow-md ring-1 ring-foreground/10">
                    <strong className="font-semibold">{label(day)}</strong>
                    {SERIES.map((s) => {
                      const row = rows.find((r) => r.day === day);
                      return (
                        <div key={s.key} className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={cn("size-2 flex-none rounded-full", s.swatch)}
                          />
                          <span className="flex-1">{t(s.key)}</span>
                          <span className="tabular-nums">{number.format(row ? row[s.key] : 0)}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : null
              }
            />
            {shown.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                type="linear"
                stroke={s.stroke}
                strokeWidth={s.key === "created" ? 2.2 : 1.8}
                dot={false}
                activeDot={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      </div>
    </div>
  );
}
