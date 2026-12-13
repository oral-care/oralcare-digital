"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { commentWords, type Comment, type CommentPart } from "@/lib/nps/comments";
import { dayLabel } from "@/lib/time";
import { cn } from "@/lib/utils";

import { SEGMENT, SEGMENT_BUTTON } from "../bookings/parts";

// What patients write (plan 4.16): each comment with its score, clinic, visit
// day and treatment, and the reply to the follow-up under it. Numbers and
// addresses were hidden on the server; here they show as a grey "number
// hidden". Only for those with Comments.

export type ShownComment = Comment & { clinicName: string; region: string };

type Band = "lo" | "mid" | "hi";
const band = (score: number | null): Band | null =>
  score === null ? null : score >= 9 ? "hi" : score >= 7 ? "mid" : "lo";
const BADGE: Record<Band, string> = {
  hi: "bg-status-good text-status-good-text",
  mid: "bg-status-neutral text-status-neutral-text",
  lo: "bg-status-attention text-status-attention-text",
};

function Text({ parts }: { parts: CommentPart[] }) {
  const t = useTranslations("nps.comments");
  return (
    <p className="whitespace-pre-line">
      {parts.map((p, i) =>
        "text" in p ? (
          p.text
        ) : (
          <span
            key={i}
            className="rounded-sm bg-status-neutral px-1 text-paragraph-xs text-status-neutral-text"
          >
            {t(`hidden.${p.hidden}`)}
          </span>
        ),
      )}
    </p>
  );
}

export function CommentRow({ comment }: { comment: ShownComment }) {
  const t = useTranslations("nps.comments");
  const b = band(comment.score);
  return (
    <li className="flex flex-col gap-3 border-t border-border py-4 first:border-t-0 wide:flex-row wide:gap-5">
      <div className="text-paragraph-xs text-muted-foreground wide:w-55 wide:flex-none">
        <span
          aria-hidden="true"
          className={cn(
            "mb-1.5 inline-flex h-5.5 min-w-6.5 items-center justify-center rounded-full px-2 text-paragraph-xs font-semibold",
            b ? BADGE[b] : "bg-status-neutral text-status-neutral-text",
          )}
        >
          {comment.score ?? t("noScoreShort")}
        </span>
        <span className="sr-only">
          {comment.score === null ? t("noScore") : t("score", { score: comment.score })}
        </span>
        <span className="block font-medium text-foreground">{comment.clinicName}</span>
        {comment.region}
        <span className="mt-1.5 block">{t("visit", { day: dayLabel(comment.day) })}</span>
        {comment.treatment}
      </div>
      <div className="max-w-180 min-w-0 flex-1 text-paragraph-small text-foreground">
        {comment.text ? <Text parts={comment.text} /> : null}
        {comment.reply ? (
          <div className={cn("border-l-2 border-border-3 pl-3", comment.text && "mt-2.5")}>
            <span className="mb-0.5 block text-paragraph-xs text-muted-foreground">
              {t("reply", { day: dayLabel(comment.reply.day) })}
            </span>
            <Text parts={comment.reply.text} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** A few comments without choices, such as the latest on the NPS page. */
export function CommentRows({ comments }: { comments: ShownComment[] }) {
  return (
    <ul>
      {comments.map((c, i) => (
        <CommentRow key={`${c.answeredAt}-${c.clinic}-${i}`} comment={c} />
      ))}
    </ul>
  );
}

/** Every comment, with choices for the score and the follow-up, a search, and 50 at a time. */
export function CommentList({ comments }: { comments: ShownComment[] }) {
  const t = useTranslations("nps.comments");
  const [score, setScore] = useState<Band | "all">("all");
  const [kind, setKind] = useState<"all" | "reply">("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(50);
  const q = query.trim().toLowerCase();
  const list = comments.filter(
    (c) =>
      (score === "all" || band(c.score) === score) &&
      (kind === "all" || c.reply !== null) &&
      (q === "" || commentWords(c).includes(q)),
  );
  const segment = <K extends string>(
    options: readonly (readonly [K, string])[],
    value: K,
    set: (k: K) => void,
    label: string,
  ) => (
    <div className={SEGMENT} role="group" aria-label={label}>
      {options.map(([k, name]) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => {
            set(k);
            setShown(50);
          }}
          className={SEGMENT_BUTTON}
        >
          {name}
        </button>
      ))}
    </div>
  );
  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-3 px-5 pt-4">
        {segment(
          [
            ["all", t("scores.all")],
            ["lo", t("scores.lo")],
            ["mid", t("scores.mid")],
            ["hi", t("scores.hi")],
          ] as const,
          score,
          setScore,
          t("scores.label"),
        )}
        {segment(
          [
            ["all", t("kinds.all")],
            ["reply", t("kinds.reply")],
          ] as const,
          kind,
          setKind,
          t("kinds.label"),
        )}
        <Input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(50);
          }}
          placeholder={t("search")}
          aria-label={t("search")}
          className="max-w-80 min-w-55 flex-1 px-3 py-2"
        />
      </div>
      <p className="px-5 pt-3 text-paragraph-xs text-muted-foreground" aria-live="polite">
        {t("count", { count: list.length })}
      </p>
      <div className="px-5">
        {list.length === 0 ? (
          <p className="py-6 text-paragraph-small text-muted-foreground">{t("none")}</p>
        ) : (
          <CommentRows comments={list.slice(0, shown)} />
        )}
      </div>
      {list.length > shown ? (
        <button
          type="button"
          onClick={() => setShown(shown + 50)}
          className="mx-5 mb-4 text-paragraph-xs font-semibold focus-ring hover:underline"
        >
          {t("more", { count: Math.min(50, list.length - shown) })}
        </button>
      ) : null}
    </div>
  );
}
