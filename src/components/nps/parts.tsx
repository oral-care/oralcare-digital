import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { ChangeText, PartsBar, type Change } from "@/components/bookings/parts";
import { average, FEW_ANSWERS, nps, shareOf, type NpsCounts } from "@/lib/nps/figures";
import { cn } from "@/lib/utils";

// The server parts of NPS (plan 4.16): the score with the average first, the
// scores from 0 to 10, from visit to answer, where to look, when the visit was
// and how fast patients answer.

const number = new Intl.NumberFormat("en-GB");
const fmt = (n: number) => number.format(n);

export const SPLIT = {
  promoters: "fill-oc-green-600",
  passives: "fill-border-3",
  detractors: "fill-oc-orange-400",
};
export const SPLIT_SWATCH = {
  promoters: "bg-oc-green-600",
  passives: "bg-border-3",
  detractors: "bg-oc-orange-400",
};

/** 9 to 10, 7 to 8 and 0 to 6 side by side. */
export function NpsBar({ c, tall = false }: { c: NpsCounts; tall?: boolean }) {
  return (
    <PartsBar
      tall={tall}
      parts={[
        { value: c.promoters, className: SPLIT.promoters },
        { value: c.passives, className: SPLIT.passives },
        { value: c.detractors, className: SPLIT.detractors },
      ]}
    />
  );
}

export async function Hero({
  c,
  label,
  avgChange,
  npsChange,
}: {
  c: NpsCounts;
  label: string;
  avgChange: Change;
  npsChange: Change;
}) {
  const t = await getTranslations("nps.hero");
  const a = average(c);
  if (a === null) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6">
        <span className="text-paragraph-nano font-semibold tracking-wider text-muted-foreground uppercase">
          {label}
        </span>
        <p className="text-paragraph-small text-muted-foreground">{t("none")}</p>
      </div>
    );
  }
  const share = (n: number) => Math.round(shareOf(n, c));
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6">
      <span className="text-paragraph-nano font-semibold tracking-wider text-muted-foreground uppercase">
        {label}
      </span>
      <div className="flex flex-wrap items-baseline gap-3">
        <span className="text-h2 leading-none tabular-nums">{a.toFixed(1)}</span>
        <span className="text-paragraph-large text-muted-foreground">{t("outOf")}</span>
      </div>
      <ChangeText change={avgChange} />
      <p
        className={cn(
          "text-paragraph-xs",
          c.scored < FEW_ANSWERS ? "text-attention" : "text-muted-foreground",
        )}
      >
        {c.scored < FEW_ANSWERS ? t("few") : t("note", { count: fmt(c.scored) })}
      </p>
      <NpsBar c={c} tall />
      <div className="flex flex-wrap gap-4 text-paragraph-xs text-muted-foreground">
        {(["promoters", "passives", "detractors"] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("size-2.5 rounded-sm", SPLIT_SWATCH[k])} />
            {t(k)} <strong className="font-semibold text-foreground">{share(c[k])}%</strong>
          </span>
        ))}
      </div>
      <div className="mt-1 flex items-start gap-3.5 border-t border-border pt-3.5">
        <div className="flex min-w-16 flex-col items-center rounded-lg bg-oc-green-100 px-2.5 py-2">
          <span className="text-paragraph-nano font-semibold tracking-wider text-muted-foreground">NPS</span>
          <span className="text-h5 tabular-nums">{nps(c)}</span>
        </div>
        <div className="text-paragraph-xs text-foreground-alt">
          {t("npsExplained", {
            promoters: shareOf(c.promoters, c).toFixed(1),
            detractors: shareOf(c.detractors, c).toFixed(1),
          })}
          <ChangeText change={npsChange} className="mt-1 block" />
        </div>
      </div>
    </div>
  );
}

/** Answers per score from 0 to 10, drawn in a box that scales with its width. */
export async function Scores({ counts }: { counts: number[] }) {
  const t = await getTranslations("nps.scores");
  const total = counts.reduce((s, n) => s + n, 0);
  const max = Math.max(1, ...counts);
  const W = 440;
  const H = 200;
  const bw = W / 11;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t("title")}>
      {counts.map((n, score) => {
        const h = Math.max(2, ((H - 44) * n) / max);
        const x = score * bw + bw * 0.12;
        const share = total ? (100 * n) / total : 0;
        const fill = score <= 6 ? SPLIT.detractors : score <= 8 ? SPLIT.passives : SPLIT.promoters;
        return (
          <g key={score}>
            <rect x={x} y={H - 22 - h} width={bw * 0.76} height={h} rx={3} className={fill}>
              <title>{t("tip", { score, count: fmt(n), share: share.toFixed(1) })}</title>
            </rect>
            <text
              x={x + bw * 0.38}
              y={H - 26 - h}
              textAnchor="middle"
              className="fill-muted-foreground text-paragraph-nano"
            >
              {share >= 1 ? `${Math.round(share)}%` : ""}
            </text>
            <text
              x={x + bw * 0.38}
              y={H - 6}
              textAnchor="middle"
              className="fill-foreground text-paragraph-nano font-semibold"
            >
              {score}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export async function Funnel({ c }: { c: NpsCounts }) {
  const t = await getTranslations("nps.funnel");
  const steps: [string, number, number | null, string][] = [
    [t("visits"), c.visits, null, ""],
    [t("sent"), c.sent, c.visits, t("ofVisits")],
    [t("responded"), c.responded, c.sent, t("ofSms")],
    [t("scored"), c.scored, c.responded, t("ofAnswers")],
  ];
  const notAsked: [string, number][] = [
    [t("askedRecently"), c.askedRecently],
    [t("noPhone"), c.noPhone],
    [t("otherRule"), c.otherRule],
    [t("failed"), c.failed],
  ];
  const row = (label: string, n: number, extra: string, small: boolean) => (
    <div
      key={label}
      className={cn(
        "flex items-center gap-3",
        small ? "text-paragraph-mini text-foreground-alt" : "text-paragraph-xs",
      )}
    >
      <span className="w-32 flex-none">{label}</span>
      <span className="min-w-0 flex-1">
        <PartsBar
          max={Math.max(1, c.visits)}
          parts={[{ value: n, className: small ? "fill-border-4" : "fill-foreground" }]}
        />
      </span>
      <span className="w-36 flex-none text-right whitespace-nowrap text-muted-foreground tabular-nums">
        <strong className="font-semibold text-foreground">{fmt(n)}</strong> {extra}
      </span>
    </div>
  );
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-6">
      {steps.map(([label, n, of, text]) =>
        row(label, n, of ? `${Math.round((100 * n) / Math.max(1, of))}% ${text}` : "", false),
      )}
      <span className="mt-3 text-paragraph-nano font-semibold tracking-wider text-muted-foreground uppercase">
        {t("notAsked")}
      </span>
      {notAsked.map(([label, n]) => row(label, n, `${Math.round((100 * n) / Math.max(1, c.visits))}%`, true))}
    </div>
  );
}

export type RankRow = { id: number; name: string; region: string; value: string; small: string };

export function RankList({
  title,
  rows,
  empty,
  hrefOf,
}: {
  title: string;
  rows: RankRow[];
  empty: string;
  hrefOf: (id: number) => string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h3 className="text-paragraph-xs font-semibold">{title}</h3>
      <div className="mt-1.5 flex flex-col">
        {rows.length === 0 ? <p className="py-2 text-paragraph-xs text-muted-foreground">{empty}</p> : null}
        {rows.map((r) => (
          <Link
            key={r.id}
            href={hrefOf(r.id)}
            className="flex items-center gap-3 border-b border-border py-2.5 text-paragraph-xs text-foreground no-underline last:border-b-0 focus-ring hover:underline"
          >
            <span className="min-w-0 flex-1 font-medium">
              {r.name}
              <small className="block font-normal text-muted-foreground">{r.region}</small>
            </span>
            <span className="text-right">
              <strong className="block text-paragraph-large font-semibold">{r.value}</strong>
              <small className="text-muted-foreground">{r.small}</small>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

/** NPS per weekday or hour as a dot left or right of the NPS for all these visits. */
export function WhenRows({ rows, base }: { rows: { label: string; c: NpsCounts }[]; base: number }) {
  return (
    <div className="flex flex-col gap-1">
      {rows.map(({ label, c }) => {
        const v = nps(c) ?? base;
        const d = Math.max(-10, Math.min(10, v - base));
        const low = v - base < -2;
        return (
          <div key={label} className="flex items-center gap-2 text-paragraph-mini">
            <span className="w-24 flex-none">{label}</span>
            <svg
              viewBox="0 0 100 10"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="h-3 min-w-0 flex-1"
            >
              <line x1={50} x2={50} y1={0} y2={10} className="stroke-border-3" strokeWidth={0.6} />
              <rect
                x={50 + d * 5 - 1.6}
                y={2}
                width={3.2}
                height={6}
                rx={1.6}
                className={low ? "fill-oc-orange-400" : "fill-foreground"}
              />
            </svg>
            <span className="w-20 flex-none text-right text-muted-foreground tabular-nums">
              <strong className={cn("font-semibold", low ? "text-attention" : "text-foreground")}>{v}</strong>{" "}
              {fmt(c.scored)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export async function Speed({
  buckets,
  median,
}: {
  buckets: { key: string; count: number }[];
  median: number | null;
}) {
  const t = await getTranslations("nps.speed");
  const total = buckets.reduce((s, b) => s + b.count, 0);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const hour = buckets
    .filter((b) => ["0-5", "5-30", "30-60"].includes(b.key))
    .reduce((s, b) => s + b.count, 0);
  return (
    <div className="rounded-xl border border-border bg-card p-6">
      <p className="text-stat tabular-nums">
        {median === null ? "n/a" : t("minutes", { minutes: median })}{" "}
        <small className="text-paragraph-regular font-medium text-muted-foreground">{t("median")}</small>
      </p>
      <p className="mt-1.5 text-paragraph-xs text-muted-foreground">
        {t("withinHour", { share: total ? Math.round((100 * hour) / total) : 0 })}
      </p>
      <div className="mt-5 flex flex-col gap-2.5">
        {buckets.map((b) => (
          <div key={b.key} className="flex items-center gap-3 text-paragraph-xs">
            <span className="w-28 flex-none">{t(`buckets.${b.key}` as "buckets.0-5")}</span>
            <span className="min-w-0 flex-1">
              <PartsBar max={max} parts={[{ value: b.count, className: "fill-foreground" }]} />
            </span>
            <span className="w-24 flex-none text-right text-muted-foreground tabular-nums">
              <strong className="font-semibold text-foreground">
                {total ? Math.round((100 * b.count) / total) : 0}%
              </strong>{" "}
              {fmt(b.count)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
