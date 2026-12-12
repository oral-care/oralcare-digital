"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import type { EventKey, Heat } from "@/lib/bookings/figures";
import { cn } from "@/lib/utils";

import { SEGMENT, SEGMENT_BUTTON } from "./parts";

// When patients book, reschedule and cancel (plan 4.15): a weekday and hour
// grid for each, all three side by side or one at a time. Darker is more, and
// each square says its number on hover.

const EVENTS: EventKey[] = ["created", "rescheduled", "cancelled"];
const LEVEL = [
  "bg-oc-gray-100",
  "bg-oc-green-200",
  "bg-oc-green-300",
  "bg-oc-green-400",
  "bg-oc-green-500",
  "bg-oc-green-600",
];
const SWATCH: Record<EventKey, string> = {
  created: "bg-chart-1",
  rescheduled: "bg-chart-2",
  cancelled: "bg-chart-7",
};
const number = new Intl.NumberFormat("en-GB");
const hh = (h: number) => String(h % 24).padStart(2, "0");

function Grid({ event, grid, compact }: { event: EventKey; grid: number[][]; compact: boolean }) {
  const t = useTranslations("bookings");
  const days = t.raw("heat.days") as string[];
  const max = Math.max(1, ...grid.flat());
  const every = compact ? 6 : 3;
  let total = 0;
  let outside = 0;
  let peak = { dow: 0, hour: 0, n: -1 };
  grid.forEach((row, dow) =>
    row.forEach((n, hour) => {
      total += n;
      if (dow >= 5 || hour < 8 || hour >= 17) outside += n;
      if (n > peak.n) peak = { dow, hour, n };
    }),
  );
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-paragraph-xs font-semibold">
        <span aria-hidden="true" className={cn("size-2.5 rounded-sm", SWATCH[event])} />
        {t(`events.${event}`)}
      </div>
      <div className="flex flex-col gap-0.5 text-paragraph-nano text-muted-foreground">
        <div className="flex gap-0.5">
          <span className="w-7 shrink-0" />
          <div className="grid flex-1 grid-cols-24 gap-0.5">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="text-center">
                {h % every === 0 ? hh(h) : ""}
              </span>
            ))}
          </div>
        </div>
        {grid.map((row, dow) => (
          <div key={dow} className="flex items-center gap-0.5">
            <span className="w-7 shrink-0">{days[dow]}</span>
            <div className="grid flex-1 grid-cols-24 gap-0.5">
              {row.map((n, hour) => (
                <span
                  key={hour}
                  title={t("heat.tip", {
                    event: t(`events.${event}`),
                    day: days[dow]!,
                    from: hh(hour),
                    to: hh(hour + 1),
                    count: number.format(n),
                  })}
                  className={cn(
                    "rounded-sm",
                    compact ? "h-4" : "h-5",
                    LEVEL[n === 0 ? 0 : Math.min(5, 1 + Math.floor((5 * n) / (max + 1)))],
                  )}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-paragraph-xs text-muted-foreground">
        {total === 0
          ? t("heat.none")
          : t("heat.summary", {
              day: (t.raw("heat.longDays") as string[])[peak.dow]!,
              from: hh(peak.hour),
              to: hh(peak.hour + 1),
              outside: Math.round((100 * outside) / total),
              total: number.format(total),
            })}
      </p>
    </div>
  );
}

export function BookingHeat({ heat, sub }: { heat: Heat; sub: string }) {
  const t = useTranslations("bookings");
  const [event, setEvent] = useState<EventKey | "all">("all");
  const shown = event === "all" ? EVENTS : [event];
  return (
    <section className="mb-8">
      <div className="mb-3">
        <h2 className="text-paragraph-large font-semibold">{t("heat.title")}</h2>
        <p className="mt-0.5 text-paragraph-small text-muted-foreground">{sub}</p>
      </div>
      <div className="rounded-xl border border-border bg-card p-6">
        <div className={cn(SEGMENT, "mb-4")}>
          {(["all", ...EVENTS] as const).map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={event === e}
              onClick={() => setEvent(e)}
              className={SEGMENT_BUTTON}
            >
              {t(`events.${e}`)}
            </button>
          ))}
        </div>
        <div className={cn("grid gap-6", shown.length > 1 && "wide:grid-cols-3")}>
          {shown.map((e) => (
            <Grid key={e} event={e} grid={heat[e]} compact={shown.length > 1} />
          ))}
        </div>
      </div>
    </section>
  );
}
