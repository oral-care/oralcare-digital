// A line's days without a value (plan 4.4): a straight dashed line from the
// value before to the value after, so the line goes on and still never reads
// as measured. Pure module.

/**
 * The dashed line over each gap: the value before, the values a straight line
 * between them passes on the days without a value, and the value after. Null
 * on every other day, and over a gap at the start or end, which has nothing to
 * join.
 */
export function gapLine(values: (number | null)[]): (number | null)[] {
  const line: (number | null)[] = values.map(() => null);
  let before = -1;
  values.forEach((value, i) => {
    if (value === null) return;
    const from = before >= 0 ? values[before] : null;
    if (from != null && i - before > 1) {
      line[before] = from;
      for (let k = before + 1; k < i; k++) line[k] = from + ((value - from) * (k - before)) / (i - before);
      line[i] = value;
    }
    before = i;
  });
  return line;
}
