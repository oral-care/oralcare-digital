// What patients write in the NPS SMS (plan 4.16): the text beyond the score,
// and the reply to the follow-up, with phone numbers, personal identity
// numbers and e-mail addresses hidden before the text leaves the server.
// Names can't be found safely, so a name a patient writes stays. Pure.

/** A piece of a comment: text, or a hidden number or address. */
export type CommentPart = { text: string } | { hidden: "number" | "email" };

export type Comment = {
  /** The visit day in the market's time zone. */
  day: string;
  clinic: string;
  /** The treatment Muntra's booking type counts as. */
  treatment: string;
  score: number | null;
  /** When the patient answered, for the order. */
  answeredAt: string;
  text: CommentPart[] | null;
  reply: { day: string; text: CommentPart[] } | null;
};

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// Digits with at most one space, hyphen, dot or bracket between them, and a
// plus first: 070-123 45 67, +46 70 123 45 67, 19800101-1234.
const DIGITS = /\+?\(?\d(?:[ .()-]?\d)+/g;
// A date stays, though it has 8 digits.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_DIGITS = 7;

/** The text with every phone number, personal identity number and e-mail address hidden. */
export function hideContacts(text: string): CommentPart[] {
  const parts: CommentPart[] = [];
  const found: { start: number; end: number; hidden: "number" | "email" }[] = [];
  for (const m of text.matchAll(EMAIL))
    found.push({ start: m.index, end: m.index + m[0].length, hidden: "email" });
  for (const m of text.matchAll(DIGITS)) {
    const start = m.index;
    const end = start + m[0].length;
    if (found.some((f) => start < f.end && end > f.start)) continue;
    if ((m[0].match(/\d/g)?.length ?? 0) < MIN_DIGITS || DATE.test(m[0])) continue;
    found.push({ start, end, hidden: "number" });
  }
  found.sort((a, b) => a.start - b.start);
  let at = 0;
  for (const f of found) {
    if (f.start > at) parts.push({ text: text.slice(at, f.start) });
    parts.push({ hidden: f.hidden });
    at = f.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

// The score the patient typed first, with what may follow it: "9", "9.", "9, ".
const LEADING_SCORE = /^\s*(\d{1,2})\s*[.,:;!)-]?\s*/;

/**
 * The text of an answer beyond the score, or null when there is none. The
 * number first is taken away only when it is the score, so "10 minutes late"
 * from someone who scored 3 keeps its number. A text needs a letter, so "9/10"
 * or a number without a score isn't a comment. Some patients answer with text
 * only and no score; their text is a comment too.
 */
export function answerText(body: string | null, score: number | null): string | null {
  if (body === null) return null;
  const m = LEADING_SCORE.exec(body);
  const rest = (m && score !== null && Number(m[1]) === score ? body.slice(m[0].length) : body).trim();
  return /\p{L}/u.test(rest) ? rest : null;
}

/** A reply to the follow-up, or null when it is empty. */
export function replyText(body: string | null): string | null {
  const trimmed = body?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** The words of a comment and its reply, for the search. Hidden parts aren't searched. */
export function commentWords(comment: Pick<Comment, "text" | "reply">): string {
  const words = (parts: CommentPart[] | null) =>
    (parts ?? []).map((p) => ("text" in p ? p.text : " ")).join("");
  return `${words(comment.text)} ${words(comment.reply?.text ?? null)}`.toLowerCase();
}
