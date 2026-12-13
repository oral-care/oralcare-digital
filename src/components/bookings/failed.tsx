"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, Table } from "@/components/data-table/table";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import type { FailureKind } from "@/lib/bookings/figures";
import { dayLabel, shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

import { yTicks } from "../charts/scale";
import { SEGMENT, SEGMENT_BUTTON } from "./parts";

// Failed bookings (plan 4.15): the attempts per day, and every attempt with
// its date, time, clinic, kind, treatment (not logged yet) and Muntra's code,
// newest first, 50 at a time.

const KINDS: FailureKind[] = ["create", "reschedule", "cancel"];
const FILL: Record<FailureKind, string> = {
  create: "var(--chart-marker)",
  reschedule: "var(--attention-text)",
  cancel: "var(--border-4)",
};
const SWATCH: Record<FailureKind, string> = {
  create: "bg-chart-marker",
  reschedule: "bg-attention",
  cancel: "bg-border-4",
};
const NO_CONFIG: ChartConfig = {};

export type FailedDay = { day: string } & Record<FailureKind, number>;
export type FailedRow = {
  day: string;
  time: string;
  clinic: string;
  region: string;
  kind: FailureKind;
  code: string;
};

export function FailedChart({ days }: { days: FailedDay[] }) {
  const t = useTranslations("bookings.failed");
  const ticks = yTicks(days.map((d) => d.create + d.reschedule + d.cancel));
  const every = Math.max(1, Math.ceil(days.length / 8));
  return (
    <div className="rounded-xl border border-border bg-card px-5 pt-4 pb-4">
      <div className="mb-2 flex flex-wrap gap-3 text-paragraph-mini text-muted-foreground">
        {KINDS.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("size-2.5 rounded-sm", SWATCH[k])} />
            {t(`kinds.${k}`)}
          </span>
        ))}
      </div>
      <ChartContainer config={NO_CONFIG} className="aspect-auto h-56 w-full text-paragraph-nano">
        <BarChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} title={t("perDay")}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="day"
            ticks={days.filter((_, i) => i % every === 0).map((d) => d.day)}
            interval={0}
            tickLine={false}
            axisLine={false}
            tickFormatter={(day: string) => shortDate(day)}
          />
          <YAxis
            domain={[0, ticks.at(-1) ?? 4]}
            ticks={ticks}
            interval={0}
            tickLine={false}
            axisLine={false}
            width={32}
            allowDecimals={false}
          />
          <ChartTooltip
            cursor={{ fill: "var(--chart-grid)" }}
            isAnimationActive={false}
            content={({ active, label }) => {
              const d = days.find((x) => x.day === label);
              return active && d ? (
                <div className="min-w-40 rounded-lg bg-card px-3 py-2.5 text-paragraph-mini leading-4.5 shadow-md ring-1 ring-foreground/10">
                  <strong className="font-semibold">{dayLabel(d.day)}</strong>
                  {KINDS.map((k) => (
                    <div key={k} className="flex items-center gap-2">
                      <span aria-hidden="true" className={cn("size-2 flex-none rounded-full", SWATCH[k])} />
                      <span className="flex-1">{t(`kinds.${k}`)}</span>
                      <span className="tabular-nums">{d[k]}</span>
                    </div>
                  ))}
                </div>
              ) : null;
            }}
          />
          {KINDS.map((k) => (
            <Bar key={k} dataKey={k} stackId="f" fill={FILL[k]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  );
}

export function FailedList({ rows }: { rows: FailedRow[] }) {
  const t = useTranslations("bookings.failed");
  const [kind, setKind] = useState<FailureKind | "all">("all");
  const [shown, setShown] = useState(50);
  const list = kind === "all" ? rows : rows.filter((r) => r.kind === kind);
  const reason = (code: string) => (code === "muntra_422" ? t("reason422") : code || t("noCode"));
  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="px-5 pt-4 pb-3">
        <div className={SEGMENT}>
          {(["all", ...KINDS] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setShown(50);
              }}
              className={SEGMENT_BUTTON}
            >
              {t(`kinds.${k}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <thead>
            <tr>
              {(["date", "time", "clinic", "kind", "treatment", "reason"] as const).map((c) => (
                <HeaderTip
                  key={c}
                  label={t(`columns.${c}`)}
                  tip={t(`tips.${c}`)}
                  alignRight={c === "reason"}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr>
                <td colSpan={6} className={cn(CELL, "text-muted-foreground")}>
                  {t("none")}
                </td>
              </tr>
            ) : (
              list.slice(0, shown).map((r, i) => (
                <tr key={`${r.day}-${r.time}-${r.clinic}-${i}`} className="last:*:border-b-0">
                  <td className={cn(CELL, "whitespace-nowrap")}>{dayLabel(r.day)}</td>
                  <td className={cn(CELL, "tabular-nums")}>{r.time}</td>
                  <td className={cn(CELL, "font-semibold")}>
                    {r.clinic}
                    <span className="block text-paragraph-mini font-normal text-muted-foreground">
                      {r.region}
                    </span>
                  </td>
                  <td className={CELL}>
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden="true" className={cn("size-2.5 rounded-sm", SWATCH[r.kind])} />
                      {t(`kind.${r.kind}`)}
                    </span>
                  </td>
                  <td className={cn(CELL, "text-soon")}>{t("notLogged")}</td>
                  <td className={CELL}>{reason(r.code)}</td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </div>
      {list.length > shown ? (
        <button
          type="button"
          onClick={() => setShown(shown + 50)}
          className="mx-5 my-4 text-paragraph-xs font-semibold focus-ring hover:underline"
        >
          {t("more", { count: Math.min(50, list.length - shown) })}
        </button>
      ) : null}
    </div>
  );
}
