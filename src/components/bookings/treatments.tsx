"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import type { EventKey, TreatmentRow } from "@/lib/bookings/figures";
import { cn } from "@/lib/utils";

import { PartsBar, SEGMENT, SEGMENT_BUTTON } from "./parts";

// By treatment (plan 4.15): the active treatments on oralcare.se, also those
// without bookings, and groups of other Muntra booking types; or each clinic's
// Muntra booking types with the treatment they count as. For new, rescheduled
// and cancelled bookings together or one at a time.

const FILL: Record<EventKey, string> = {
  created: "fill-chart-1",
  rescheduled: "fill-chart-2",
  cancelled: "fill-chart-7",
};
const SWATCH: Record<EventKey, string> = {
  created: "bg-chart-1",
  rescheduled: "bg-chart-2",
  cancelled: "bg-chart-7",
};
const EVENTS: EventKey[] = ["created", "rescheduled", "cancelled"];
const number = new Intl.NumberFormat("en-GB");

export function BookingTreatments({
  treatments,
  types,
  sub,
  typesSub,
}: {
  treatments: TreatmentRow[];
  types: TreatmentRow[];
  sub: string;
  typesSub: string;
}) {
  const t = useTranslations("bookings");
  const [view, setView] = useState<"treatments" | "types">("treatments");
  const [event, setEvent] = useState<EventKey | "all">("all");
  const [all, setAll] = useState(false);
  const value = (r: TreatmentRow) => (event === "all" ? r.created + r.rescheduled + r.cancelled : r[event]);
  // oralcare.se's treatments are always shown, also without bookings.
  const rows = (view === "types" ? types : treatments)
    .filter((r) => value(r) > 0 || (view === "treatments" && r.site))
    .sort((a, b) => value(b) - value(a));
  const shown = view === "types" && !all ? rows.slice(0, 12) : rows;
  const max = Math.max(1, ...rows.map(value));
  const sum = rows.reduce((s, r) => s + value(r), 0);

  return (
    <section className="mb-8">
      <div className="mb-3">
        <h2 className="text-paragraph-large font-semibold">{t("treatments.title")}</h2>
        <p className="mt-0.5 text-paragraph-small text-muted-foreground">
          {view === "types" ? typesSub : sub}
        </p>
      </div>
      <div className="rounded-xl border border-border bg-card p-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className={SEGMENT}>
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
                {t(`treatments.${v}`)}
              </button>
            ))}
          </div>
          <div className={SEGMENT}>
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
          {event === "all" ? (
            <div className="ml-auto flex flex-wrap gap-3 text-paragraph-mini text-muted-foreground">
              {EVENTS.map((e) => (
                <span key={e} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className={cn("size-2.5 rounded-sm", SWATCH[e])} />
                  {t(`events.${e}`)}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        {shown.length === 0 ? (
          <p className="text-paragraph-small text-muted-foreground">{t("treatments.none")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {shown.map((r) => (
              <div
                key={r.name}
                className="flex items-center gap-3 text-paragraph-xs"
                title={EVENTS.map((e) => `${t(`events.${e}`)} ${number.format(r[e])}`).join(", ")}
              >
                <span className="w-52 flex-none">
                  {r.name}
                  {view === "types" ? (
                    <small className="block text-paragraph-nano text-muted-foreground">
                      {t("treatments.countedAs", { group: r.group })}
                    </small>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <PartsBar
                    max={max}
                    parts={(event === "all" ? EVENTS : [event]).map((e) => ({
                      value: r[e],
                      className: FILL[e],
                    }))}
                  />
                </span>
                <span className="w-24 flex-none text-right whitespace-nowrap text-muted-foreground tabular-nums">
                  <strong className="font-semibold text-foreground">{number.format(value(r))}</strong>{" "}
                  {Math.round((100 * value(r)) / Math.max(1, sum))}%
                </span>
              </div>
            ))}
          </div>
        )}
        {view === "types" && rows.length > 12 ? (
          <button
            type="button"
            onClick={() => setAll(!all)}
            className="mt-4 text-paragraph-xs font-semibold focus-ring hover:underline"
          >
            {all ? t("treatments.showTop") : t("treatments.showAll", { count: rows.length })}
          </button>
        ) : null}
      </div>
    </section>
  );
}
