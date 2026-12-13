import { ArrowRight, CalendarCheck, ChartColumn, Eye, Smile } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { availabilityText } from "@/components/availability/labels";
import { Panel } from "@/components/availability/section";
import { availabilityTone, StatusBadge, waitingTone } from "@/components/availability/status-badge";
import { ChangeText, PartsBar, type Change } from "@/components/bookings/parts";
import { ClickRow } from "@/components/data-table/click-row";
import { HeaderTip } from "@/components/data-table/header-tip";
import { CELL, NUM, SortHeader, Table } from "@/components/data-table/table";
import { EYEBROW } from "@/components/layout/eyebrow";
import { per100 } from "@/lib/bookings/figures";
import type { GaBookings } from "@/lib/bookings/ga";
import { average, nps } from "@/lib/nps/figures";
import {
  firstDesc,
  newShare,
  percentChange,
  RULES,
  sourcesOf,
  type OverviewRow,
  type OverviewSort,
  type RegionRow,
  type Signal,
  type Totals,
} from "@/lib/overview/figures";
import { shortDate } from "@/lib/time";
import { cn } from "@/lib/utils";

// The parts of Clinic overview (plan 4.18): a box per source, the signals, the
// list of clinics that need attention, and the table per clinic or region.

const fmt = (n: number) => new Intl.NumberFormat("en-GB").format(n);

async function bookingChange(now: number, before: number | null): Promise<Change> {
  const t = await getTranslations("overview.change");
  if (before === null) return null;
  if (before === 0) return { text: now === 0 ? t("same") : t("new"), tone: "flat" };
  const p = percentChange(now, before) ?? 0;
  if (p === 0) return { text: t("same"), tone: "flat" };
  return {
    text: `${p > 0 ? "↑" : "↓"} ${t("percent", { change: Math.abs(p), before: fmt(before) })}`,
    tone: p > 0 ? "up" : "down",
  };
}

async function pointsChange(now: number | null, before: number | null): Promise<Change> {
  const t = await getTranslations("overview.change");
  if (now === null || before === null) return null;
  const d = now - before;
  if (d === 0) return { text: t("same"), tone: "flat" };
  return {
    text: `${d > 0 ? "↑" : "↓"} ${t("points", { change: Math.abs(d), before })}`,
    tone: d > 0 ? "up" : "down",
  };
}

/** One source's box: its name and when it applies, a big figure, a few lines and a link. */
function SourceBox({
  icon: Icon,
  title,
  when,
  value,
  unit,
  change,
  lines,
  note,
  link,
}: {
  icon: typeof Eye;
  title: string;
  when: string;
  value: React.ReactNode;
  unit: string;
  change?: Change;
  lines: [string, React.ReactNode, boolean?][];
  note?: string;
  link?: { href: string; text: string };
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-5">
      <div>
        <span className="flex items-center gap-2 text-paragraph-xs font-semibold">
          <Icon aria-hidden="true" className="size-4" />
          {title}
        </span>
        <span className="mt-0.5 block text-paragraph-mini text-muted-foreground">{when}</span>
      </div>
      <span className="text-stat tabular-nums">
        {value} <small className="text-paragraph-regular font-medium text-muted-foreground">{unit}</small>
      </span>
      {change ? <ChangeText change={change} /> : null}
      <dl className="flex flex-col gap-1.5 text-paragraph-xs">
        {lines.map(([label, v, attention]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={cn("text-right font-semibold tabular-nums", attention && "text-attention")}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      {note ? <p className="text-paragraph-xs text-muted-foreground">{note}</p> : null}
      {link ? (
        <Link
          href={link.href}
          className="mt-auto inline-flex items-center gap-1 pt-1 text-paragraph-xs font-medium text-foreground no-underline focus-ring hover:underline"
        >
          {link.text} <ArrowRight aria-hidden="true" className="size-3.5" />
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The four boxes: for the clinics in the filter, or for one clinic. Only the
 * sources the viewer has. Google Analytics is the market's until it is
 * fetched per clinic.
 */
export async function SourceBoxes({
  totals,
  has,
  ga,
  clinic,
  links,
}: {
  totals: Totals;
  has: { availability: boolean; bookings: boolean; nps: boolean };
  ga: GaBookings | null;
  /** One clinic's row, on its page. */
  clinic?: OverviewRow;
  links: { availability: string; bookings: string; nps: string };
}) {
  const t = await getTranslations("overview.boxes");
  const ta = await getTranslations("availability");
  const boxes: React.ReactNode[] = [];
  const a = clinic?.availability;
  if (has.availability) {
    boxes.push(
      a ? (
        <SourceBox
          key="availability"
          icon={CalendarCheck}
          title={t("availability.title")}
          when={t("availability.when")}
          value={availabilityText(ta, {
            availability: a.status,
            waitingTime: a.waiting,
            firstSlot: a.firstSlot,
            noneIn: null,
          })}
          unit=""
          lines={[
            [t("availability.waiting"), ta(`status.${a.waiting}`)],
            [
              t("availability.treatments"),
              t("availability.ofTotal", { count: a.online, total: a.treatments }),
            ],
            [
              t("availability.notOnline"),
              a.slotsNotOnline === null ? ta("na") : fmt(a.slotsNotOnline),
              (a.slotsNotOnline ?? 0) > 0,
            ],
          ]}
          link={{ href: links.availability, text: t("availability.open") }}
        />
      ) : (
        <SourceBox
          key="availability"
          icon={CalendarCheck}
          title={t("availability.title")}
          when={t("availability.when")}
          value={fmt(totals.online)}
          unit={t("availability.online", { total: totals.clinics })}
          lines={[
            [
              t("availability.status"),
              `${totals.status.good} / ${totals.status.mixed} / ${totals.status.low}`,
            ],
            [t("availability.short"), t("availability.clinics", { count: totals.short })],
            [t("availability.notOnline"), fmt(totals.slotsNotOnline), totals.slotsNotOnline > 0],
          ]}
          link={{ href: links.availability, text: t("availability.open") }}
        />
      ),
    );
  }
  const b = totals.bookings;
  if (has.bookings && b) {
    const ratio = per100(b.now.created, b.visits);
    boxes.push(
      <SourceBox
        key="bookings"
        icon={ChartColumn}
        title={t("bookings.title")}
        when={t("bookings.when")}
        value={fmt(b.now.created)}
        unit={t("bookings.unit")}
        change={await bookingChange(b.now.created, b.before?.created ?? null)}
        lines={[
          [t("bookings.per100"), ratio === null ? "n/a" : ratio.toFixed(1)],
          [t("bookings.failed"), fmt(b.now.createFailed), b.now.createFailed > 0],
        ]}
        link={{ href: links.bookings, text: t("bookings.open") }}
      />,
    );
  }
  const n = totals.nps;
  if (has.nps) {
    const score = n ? nps(n.now) : null;
    const avg = n ? average(n.now) : null;
    boxes.push(
      <SourceBox
        key="nps"
        icon={Smile}
        title={t("nps.title")}
        when={t("nps.when")}
        value={score === null ? "n/a" : String(score)}
        unit={avg === null ? t("nps.unitOnly") : t("nps.unit", { average: avg.toFixed(1) })}
        change={n ? await pointsChange(score, n.before ? nps(n.before) : null) : null}
        lines={[
          [t("nps.answers"), fmt(n?.now.scored ?? 0)],
          [t("nps.detractors"), fmt(n?.now.detractors ?? 0), (n?.now.detractors ?? 0) > 0],
        ]}
        link={{ href: links.nps, text: t("nps.open") }}
      />,
    );
  }
  if (has.bookings) {
    // Per clinic when fetched; otherwise the market's figures, said as such.
    const own = clinic ? newShare(clinic.ga) : newShare(totals.ga);
    const market =
      ga && ga.patients.new + ga.patients.existing > 0
        ? (100 * ga.patients.new) / (ga.patients.new + ga.patients.existing)
        : null;
    const site =
      ga && ga.origin.site + ga.origin.myPages > 0
        ? (100 * ga.origin.site) / (ga.origin.site + ga.origin.myPages)
        : null;
    const top = ga ? [...ga.channels].sort((x, y) => y.count - x.count)[0] : undefined;
    const shown = own ?? (clinic ? null : market);
    boxes.push(
      <SourceBox
        key="ga"
        icon={Eye}
        title={t("ga.title")}
        when={own === null && !clinic && market !== null ? t("ga.market") : t("ga.when")}
        value={shown === null ? "n/a" : `${Math.round(shown)}%`}
        unit={t("ga.unit")}
        lines={
          ga
            ? [
                [t("ga.site"), site === null ? "n/a" : `${Math.round(site)}%`],
                [t("ga.channel"), top?.name ?? "n/a"],
              ]
            : []
        }
        note={
          ga
            ? `${t("ga.note", { from: shortDate(ga.from), to: shortDate(ga.to), fetched: shortDate(ga.fetched) })}${own === null && clinic ? ` ${t("ga.noneClinic")}` : ""}`
            : t("ga.none")
        }
      />,
    );
  }
  return <div className="grid grid-cols-2 gap-3 wide:grid-cols-4">{boxes}</div>;
}

export async function signalText(signal: Signal): Promise<string> {
  const t = await getTranslations("overview.signals");
  switch (signal.kind) {
    case "noSlots14":
      return signal.firstSlot ? t("noSlots14First", { day: shortDate(signal.firstSlot) }) : t("noSlots14");
    case "slotsNotOnline":
      return t("slotsNotOnline", { count: fmt(signal.slots) });
    case "bookingsDown":
      return t("bookingsDown", { percent: signal.percent, before: fmt(signal.before) });
    case "failed":
      return t("failed", { count: fmt(signal.count) });
    case "npsDown":
      return t("npsDown", { points: signal.points, now: signal.now });
    case "detractors":
      return t("detractors", { count: fmt(signal.count) });
    default:
      return t(signal.kind);
  }
}

/** A clinic's signals, each with its source. */
export async function SignalChips({ signals }: { signals: Signal[] }) {
  const t = await getTranslations("overview.sources");
  const texts = await Promise.all(signals.map(signalText));
  return (
    <ul className="flex flex-wrap gap-1.5">
      {signals.map((s, i) => (
        <li
          key={i}
          className="inline-flex items-center gap-1.5 rounded-full border border-status-attention-border bg-status-attention py-0.5 pr-2.5 pl-1 text-paragraph-xs whitespace-nowrap text-status-attention-text"
        >
          <span className={cn(EYEBROW, "rounded-full bg-card px-1.5 leading-4.5")}>{t(s.source)}</span>
          {texts[i]}
        </li>
      ))}
    </ul>
  );
}

/** How many signals: orange when there is any. */
function Count({ count, label }: { count: number; label: string }) {
  return (
    <span
      aria-label={label}
      className={cn(
        "inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-full px-1.5 text-paragraph-xs font-semibold tabular-nums",
        count ? "bg-oc-orange-100 text-status-attention-text" : "bg-oc-gray-100 text-muted-foreground",
      )}
    >
      {count}
    </span>
  );
}

/** Needs attention (plan 4.18): the clinics where two sources show something, the most first. */
export async function AttentionList({
  rows,
  sources,
  showAll,
  hrefOf,
  allHref,
}: {
  rows: OverviewRow[];
  /** How many sources the viewer has. */
  sources: number;
  showAll: boolean;
  hrefOf: (id: number) => string;
  allHref: string;
}) {
  const t = await getTranslations("overview.attention");
  if (rows.length === 0) {
    return (
      <Panel padded>
        <p className="text-paragraph-small text-muted-foreground">{t("none")}</p>
      </Panel>
    );
  }
  const shown = showAll ? rows : rows.slice(0, RULES.shown);
  return (
    <Panel>
      <ul>
        {shown.map((r) => (
          <li key={r.clinic.id} className="border-t border-border first:border-t-0">
            <Link
              href={hrefOf(r.clinic.id)}
              className="flex flex-col gap-3 px-5 py-3 text-foreground no-underline focus-ring hover:bg-oc-green-50 wide:flex-row wide:items-center"
            >
              <span className="wide:w-60 wide:flex-none">
                <span className="block text-paragraph-small font-semibold">{r.clinic.name}</span>
                <span className="text-paragraph-mini text-muted-foreground">
                  {t("sources", { region: r.clinic.region, count: sourcesOf(r), total: sources })}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <SignalChips signals={r.signals} />
              </span>
              <Count count={r.signals.length} label={t("count", { count: r.signals.length })} />
            </Link>
          </li>
        ))}
      </ul>
      {rows.length > RULES.shown ? (
        <div className="border-t border-border px-5 py-3">
          <Link
            href={allHref}
            scroll={false}
            className="inline-flex items-center gap-1 text-paragraph-xs font-semibold text-foreground no-underline focus-ring hover:underline"
          >
            {showAll ? t("fewer", { count: RULES.shown }) : t("all", { count: rows.length })}
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </Link>
        </div>
      ) : null}
    </Panel>
  );
}

function Group({
  label,
  sub,
  span,
  first = false,
}: {
  label: string;
  sub: string;
  span: number;
  first?: boolean;
}) {
  return (
    <th
      colSpan={span}
      className={cn(
        EYEBROW,
        "border-b border-border px-4 pt-3 pb-1 text-center text-foreground",
        !first && "border-l",
      )}
    >
      {label}
      <span className="block font-normal tracking-normal text-muted-foreground normal-case">{sub}</span>
    </th>
  );
}

/** Every clinic (plan 4.18): a row per clinic with each source side by side, sorted by the address. */
export async function OverviewTable({
  rows,
  has,
  sort,
  desc,
  sortHref,
  hrefOf,
}: {
  rows: OverviewRow[];
  has: { availability: boolean; bookings: boolean; nps: boolean };
  sort: OverviewSort;
  desc: boolean;
  sortHref: (key: OverviewSort, desc: boolean) => string;
  hrefOf: (id: number) => string;
}) {
  const t = await getTranslations("overview.table");
  const ta = await getTranslations("availability");
  const header = (key: OverviewSort, numeric = true, alignRight = false) => (
    <SortHeader
      key={key}
      label={t(`columns.${key}`)}
      tip={t(`tips.${key}`)}
      href={sortHref(key, sort === key ? !desc : firstDesc(key))}
      state={sort === key ? (desc ? "desc" : "asc") : null}
      numeric={numeric}
      alignRight={alignRight}
    />
  );
  const changes = await Promise.all(
    rows.map(async (r) => ({
      bookings: r.bookings
        ? await bookingChange(r.bookings.now.created, r.bookings.before?.created ?? null)
        : null,
      nps: r.nps ? await pointsChange(nps(r.nps.now), r.nps.before ? nps(r.nps.before) : null) : null,
    })),
  );
  return (
    <Panel>
      <div className="overflow-x-auto">
        <Table>
          <thead>
            <tr>
              <th className="border-b border-border" />
              <th className="border-b border-border" />
              {has.availability ? (
                <Group label={t("groups.availability")} sub={t("groups.availabilityWhen")} span={2} />
              ) : null}
              {has.bookings ? (
                <Group label={t("groups.bookings")} sub={t("groups.bookingsWhen")} span={3} />
              ) : null}
              {has.nps ? <Group label={t("groups.nps")} sub={t("groups.npsWhen")} span={2} /> : null}
              {has.bookings ? <Group label={t("groups.ga")} sub={t("groups.gaWhen")} span={1} /> : null}
            </tr>
            <tr>
              {header("name", false)}
              {header("signals")}
              {has.availability ? [header("availability", false), header("wait", false)] : null}
              {has.bookings ? [header("created"), header("per100"), header("failed")] : null}
              {has.nps ? [header("nps"), header("detractors")] : null}
              {has.bookings ? header("ga", true, true) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const href = hrefOf(r.clinic.id);
              const a = r.availability;
              const availability = a ? availabilityTone(a.status) : null;
              const waiting = a ? waitingTone(a.waiting) : null;
              const ratio = r.bookings ? per100(r.bookings.now.created, r.bookings.visits) : null;
              const share = newShare(r.ga);
              const score = r.nps ? nps(r.nps.now) : null;
              return (
                <ClickRow key={r.clinic.id} href={href}>
                  <td className={CELL}>
                    <Link
                      href={href}
                      className="font-medium whitespace-nowrap text-inherit no-underline focus-ring"
                    >
                      {r.clinic.name}
                    </Link>
                    <span className="block text-paragraph-mini text-muted-foreground">{r.clinic.region}</span>
                  </td>
                  <td className={cn(CELL, NUM)}>
                    <Count count={r.signals.length} label={t("signalsCount", { count: r.signals.length })} />
                  </td>
                  {has.availability ? (
                    <>
                      <td className={cn(CELL, "border-l")}>
                        {a && availability ? (
                          <StatusBadge tone={availability}>
                            {availabilityText(ta, {
                              availability: a.status,
                              waitingTime: a.waiting,
                              firstSlot: a.firstSlot,
                              noneIn: null,
                            })}
                          </StatusBadge>
                        ) : null}
                      </td>
                      <td className={CELL}>
                        {a && waiting ? (
                          <StatusBadge tone={waiting}>{ta(`status.${a.waiting}`)}</StatusBadge>
                        ) : null}
                      </td>
                    </>
                  ) : null}
                  {has.bookings ? (
                    <>
                      <td className={cn(CELL, NUM, "border-l")}>
                        {r.bookings ? (
                          <>
                            <span className="font-semibold">{fmt(r.bookings.now.created)}</span>
                            <ChangeText change={changes[i]!.bookings} className="block text-paragraph-mini" />
                          </>
                        ) : (
                          <span className="text-muted-foreground">{t("notInLog")}</span>
                        )}
                      </td>
                      <td className={cn(CELL, NUM)}>{ratio === null ? "n/a" : ratio.toFixed(1)}</td>
                      <td
                        className={cn(
                          CELL,
                          NUM,
                          (r.bookings?.now.createFailed ?? 0) > 0 && "font-semibold text-attention",
                        )}
                      >
                        {r.bookings ? fmt(r.bookings.now.createFailed) : ""}
                      </td>
                    </>
                  ) : null}
                  {has.nps ? (
                    <>
                      <td className={cn(CELL, NUM, "border-l")}>
                        {score === null ? (
                          <span className="text-muted-foreground">{t("noData")}</span>
                        ) : (
                          <>
                            <span className="font-semibold">{score}</span>
                            <ChangeText change={changes[i]!.nps} className="block text-paragraph-mini" />
                          </>
                        )}
                      </td>
                      <td
                        className={cn(
                          CELL,
                          NUM,
                          (r.nps?.now.detractors ?? 0) >= RULES.detractors && "font-semibold text-attention",
                        )}
                      >
                        {r.nps ? fmt(r.nps.now.detractors) : ""}
                      </td>
                    </>
                  ) : null}
                  {has.bookings ? (
                    <td className={cn(CELL, NUM, "border-l")}>
                      {share === null ? (
                        <span className="text-muted-foreground">{t("notFetched")}</span>
                      ) : (
                        `${Math.round(share)}%`
                      )}
                    </td>
                  ) : null}
                </ClickRow>
              );
            })}
          </tbody>
        </Table>
      </div>
    </Panel>
  );
}

/** Every clinic per region: each region's own sums, and a click filters on it. */
export async function RegionTable({
  regions,
  totals,
  has,
  hrefOf,
  totalLabel,
}: {
  regions: RegionRow[];
  totals: Totals;
  has: { availability: boolean; bookings: boolean; nps: boolean };
  hrefOf: (region: RegionRow) => string;
  totalLabel: string;
}) {
  const t = await getTranslations("overview.table");
  const tip = (key: string) => t(`tips.${key}`);
  const line = async (label: React.ReactNode, x: Totals, total = false) => {
    const b = x.bookings;
    const n = x.nps;
    const score = n ? nps(n.now) : null;
    const ratio = b ? per100(b.now.created, b.visits) : null;
    const share = newShare(x.ga);
    const cell = cn(CELL, total && "bg-oc-gray-100 font-semibold");
    return (
      <>
        <td className={cell}>{label}</td>
        {has.availability ? (
          <>
            <td className={cn(cell, "w-44 border-l")}>
              <PartsBar
                parts={[
                  { value: x.status.good, className: "fill-oc-green-500" },
                  { value: x.status.mixed, className: "fill-oc-green-300" },
                  { value: x.status.low, className: "fill-oc-orange-400" },
                  { value: x.status.notOnline, className: "fill-border-3" },
                ]}
                label={t("statusMix", x.status)}
              />
              <span className="mt-1 block text-paragraph-mini font-normal text-muted-foreground">
                {t("statusMix", x.status)}
              </span>
            </td>
            <td className={cn(cell, NUM)}>{t("shortOf", { count: x.short, total: x.clinics })}</td>
          </>
        ) : null}
        {has.bookings ? (
          <>
            <td className={cn(cell, NUM, "border-l")}>
              {b ? (
                <>
                  {fmt(b.now.created)}
                  {total ? null : (
                    <ChangeText
                      change={await bookingChange(b.now.created, b.before?.created ?? null)}
                      className="block text-paragraph-mini"
                    />
                  )}
                </>
              ) : null}
            </td>
            <td className={cn(cell, NUM)}>{ratio === null ? "n/a" : ratio.toFixed(1)}</td>
            <td className={cn(cell, NUM, (b?.now.createFailed ?? 0) > 0 && "text-attention")}>
              {b ? fmt(b.now.createFailed) : ""}
            </td>
          </>
        ) : null}
        {has.nps ? (
          <>
            <td className={cn(cell, NUM, "border-l")}>
              {score === null ? (
                "n/a"
              ) : (
                <>
                  {score}
                  {total ? null : (
                    <ChangeText
                      change={await pointsChange(score, n?.before ? nps(n.before) : null)}
                      className="block text-paragraph-mini"
                    />
                  )}
                </>
              )}
            </td>
            <td className={cn(cell, NUM)}>{n ? fmt(n.now.detractors) : ""}</td>
          </>
        ) : null}
        {has.bookings ? (
          <td className={cn(cell, NUM, "border-l")}>
            {share === null ? (
              <span className="font-normal text-muted-foreground">{t("notFetched")}</span>
            ) : (
              `${Math.round(share)}%`
            )}
          </td>
        ) : null}
        <td className={cn(cell, NUM, "border-l")}>
          <Count count={x.signals} label={t("signalsCount", { count: x.signals })} />
        </td>
      </>
    );
  };
  const rows = await Promise.all(
    regions.map(async (r) => ({
      r,
      cells: await line(
        <Link href={hrefOf(r)} className="font-medium text-inherit no-underline focus-ring">
          {r.region}
        </Link>,
        r.totals,
      ),
    })),
  );
  const totalCells = await line(totalLabel, totals, true);
  return (
    <Panel>
      <div className="overflow-x-auto">
        <Table>
          <thead>
            <tr>
              <HeaderTip label={t("columns.region")} tip={tip("region")} />
              {has.availability ? (
                <>
                  <HeaderTip label={t("columns.availability")} tip={tip("regionAvailability")} />
                  <HeaderTip label={t("columns.wait")} tip={tip("regionWait")} numeric />
                </>
              ) : null}
              {has.bookings ? (
                <>
                  <HeaderTip label={t("columns.created")} tip={tip("created")} numeric />
                  <HeaderTip label={t("columns.per100")} tip={tip("per100")} numeric />
                  <HeaderTip label={t("columns.failed")} tip={tip("failed")} numeric />
                </>
              ) : null}
              {has.nps ? (
                <>
                  <HeaderTip label={t("columns.nps")} tip={tip("regionNps")} numeric />
                  <HeaderTip label={t("columns.detractors")} tip={tip("detractors")} numeric />
                </>
              ) : null}
              {has.bookings ? <HeaderTip label={t("columns.ga")} tip={tip("ga")} numeric /> : null}
              <HeaderTip label={t("columns.signals")} tip={tip("signals")} numeric alignRight />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ r, cells }) => (
              <ClickRow key={r.region} href={hrefOf(r)}>
                {cells}
              </ClickRow>
            ))}
            <tr>{totalCells}</tr>
          </tbody>
        </Table>
      </div>
    </Panel>
  );
}
