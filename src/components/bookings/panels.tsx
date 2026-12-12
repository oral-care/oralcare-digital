import { getTranslations } from "next-intl/server";

import type { GaBookings } from "@/lib/bookings/ga";
import { shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

import { InfoLine, PartsBar } from "./parts";

// Server parts of Online bookings (plan 4.15): new online bookings per 100
// visits per week, and the panels from Google Analytics, which are fetched by
// hand and always say for which period and when.

const number = new Intl.NumberFormat("en-GB");

export type WeekShare = {
  week: string;
  value: number | null;
  created: number;
  visits: number;
  whole: boolean;
};

/** Bars per week with the value over each, drawn in a box that scales with its width. */
export async function WeekShareChart({ weeks }: { weeks: WeekShare[] }) {
  const t = await getTranslations("bookings.online");
  const W = 600;
  const H = 200;
  const top = Math.max(1, Math.ceil(Math.max(0, ...weeks.map((w) => w.value ?? 0)) + 1));
  const bw = W / Math.max(1, weeks.length);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full" role="img" aria-label={t("perWeek")}>
      {weeks.map((w, i) => {
        const h = ((H - 48) * (w.value ?? 0)) / top;
        const x = i * bw + bw * 0.18;
        const y = H - 26 - h;
        return (
          <g key={w.week}>
            <rect
              x={x}
              y={y}
              width={bw * 0.64}
              height={h}
              rx={3}
              className={w.whole ? "fill-foreground" : "fill-oc-green-300"}
            >
              <title>
                {t("weekTip", {
                  week: shortDate(w.week),
                  created: number.format(w.created),
                  visits: number.format(w.visits),
                })}
              </title>
            </rect>
            <text
              x={x + bw * 0.32}
              y={y - 6}
              textAnchor="middle"
              className="fill-foreground text-paragraph-nano font-semibold"
            >
              {w.value === null ? "" : w.value.toFixed(1)}
            </text>
            <text
              x={x + bw * 0.32}
              y={H - 8}
              textAnchor="middle"
              className="fill-muted-foreground text-paragraph-nano"
            >
              {shortDate(w.week)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Split({
  title,
  a,
  b,
}: {
  title: string;
  a: { label: string; value: number; className: string };
  b: { label: string; value: number; className: string };
}) {
  const total = a.value + b.value;
  const share = (n: number) => (total ? Math.round((100 * n) / total) : 0);
  return (
    <div>
      <h3 className="text-paragraph-xs font-semibold">{title}</h3>
      <div className="mt-2">
        <PartsBar
          tall
          parts={[a, b]}
          label={`${a.label} ${share(a.value)}%, ${b.label} ${share(b.value)}%`}
        />
      </div>
      <div className="mt-2 flex justify-between text-paragraph-xs text-muted-foreground">
        <span>
          <strong className="font-semibold text-foreground">{a.label}</strong> {share(a.value)}%
        </span>
        <span>
          <strong className="font-semibold text-foreground">{b.label}</strong> {share(b.value)}%
        </span>
      </div>
    </div>
  );
}

export async function GaPanels({ ga }: { ga: GaBookings | null }) {
  const t = await getTranslations("bookings.ga");
  if (!ga) {
    return <InfoLine text={t("none")} />;
  }
  const period = { from: shortDate(ga.from), to: shortDate(ga.to) };
  const total = ga.channels.reduce((s, c) => s + c.count, 0);
  const max = Math.max(1, ...ga.channels.map((c) => c.count));
  return (
    <section id="patients" className="mb-8">
      <InfoLine label={t("fetched", { fetched: shortDate(ga.fetched), ...period })} text={t("auto")} />
      <div className="grid gap-3 wide:grid-cols-2">
        <div>
          <div className="mb-3">
            <h2 className="text-paragraph-large font-semibold">{t("patientsTitle")}</h2>
            <p className="mt-0.5 text-paragraph-small text-muted-foreground">{t("patientsSub", period)}</p>
          </div>
          <div className="flex flex-col gap-6 rounded-xl border border-border bg-card p-6">
            <Split
              title={t("patients")}
              a={{ label: t("new"), value: ga.patients.new, className: "fill-foreground" }}
              b={{ label: t("existing"), value: ga.patients.existing, className: "fill-oc-green-400" }}
            />
            <Split
              title={t("bookedFrom")}
              a={{ label: t("site"), value: ga.origin.site, className: "fill-oc-green-600" }}
              b={{ label: t("myPages"), value: ga.origin.myPages, className: "fill-oc-green-300" }}
            />
          </div>
        </div>
        <div>
          <div className="mb-3">
            <h2 className="text-paragraph-large font-semibold">{t("channelsTitle")}</h2>
            <p className="mt-0.5 text-paragraph-small text-muted-foreground">{t("channelsSub", period)}</p>
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6">
            {ga.channels.map((c) => (
              <div key={c.name} className="flex items-center gap-3 text-paragraph-xs">
                <span className="w-32 flex-none">{c.name}</span>
                <span className="min-w-0 flex-1">
                  <PartsBar max={max} parts={[{ value: c.count, className: "fill-foreground" }]} />
                </span>
                <span className={cn("w-14 flex-none text-right font-semibold tabular-nums")}>
                  {total ? Math.round((100 * c.count) / total) : 0}%
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
