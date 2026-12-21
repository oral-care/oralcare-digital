// A clinic keeps its id when oralcare.se lists it under a new Muntra id (plan
// 6.5), so the booking log's rows under its earlier Muntra ids are its own.
// They are rewritten to the clinic's current Muntra id before anything is
// counted, after the counts are read and kept, so the kept counts never need
// to change. Pure module.

/** An earlier Muntra id of a clinic, with the clinic's current one. */
export type EprAliases = Record<string, string>;

/**
 * Each earlier Muntra id of the market's clinics ($1, the market code), with
 * the clinic's current one. An id that is now another clinic's is left out.
 */
export const EPR_ALIASES_SQL = `
  SELECT old.external_id AS old, cur.external_id AS current
  FROM core.country k
  JOIN core.clinic c ON c.country_id = k.id
  JOIN core.clinic_external_id old ON old.clinic_id = c.id AND NOT upper_inf(old.valid_during)
  JOIN core.source_system s ON s.id = old.source_system_id AND s.role = 'epr'
  JOIN core.clinic_external_id cur ON cur.clinic_id = c.id AND cur.source_system_id = old.source_system_id
    AND upper_inf(cur.valid_during) AND cur.external_id <> old.external_id
  WHERE k.code = $1
    AND NOT EXISTS (
      SELECT 1 FROM core.clinic_external_id x
      WHERE x.source_system_id = old.source_system_id AND x.external_id = old.external_id
        AND upper_inf(x.valid_during))`;

export function eprAliases(rows: { old: string; current: string }[]): EprAliases {
  return Object.fromEntries(rows.map((r) => [r.old, r.current]));
}

/** The clinic's current Muntra id for any it has had. */
export function currentEpr(aliases: EprAliases, epr: string): string {
  return Object.hasOwn(aliases, epr) ? aliases[epr]! : epr;
}

/** The rows with each earlier Muntra id rewritten to the clinic's current one. */
export function aliasRows<T extends { clinic: string }>(rows: T[], aliases: EprAliases): T[] {
  if (Object.keys(aliases).length === 0) return rows;
  return rows.map((row) => {
    const clinic = currentEpr(aliases, row.clinic);
    return clinic === row.clinic ? row : { ...row, clinic };
  });
}

/** The Muntra ids to read for these clinics: their current ones and every earlier one. */
export function withEarlierEprs(current: string[], aliases: EprAliases): string[] {
  const chosen = new Set(current);
  return [...current, ...Object.keys(aliases).filter((old) => chosen.has(aliases[old]!))];
}
