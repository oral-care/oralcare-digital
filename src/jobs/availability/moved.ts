import { pairKey, type Context, type StoredClinic } from "./context";
import { webClinics } from "./pairs";
import type { Registry } from "./sources/types";

// A clinic that oralcare.se lists with its slug under another Muntra id is the
// same clinic with a new Muntra id (plan 6.5): it keeps its id and its history.
// The measurement follows it under the new id, and persist ends the old Muntra
// id and adds the new one in the registry's transaction. Pure module.

export type ClinicMove = { from: string; to: string };

/**
 * Stored clinics whose slug the web now shows under a Muntra id the app
 * doesn't know, while the clinic's own Muntra id is gone from the web.
 */
export function movedClinics(ctx: Context, registry: Registry | null): ClinicMove[] {
  if (!registry) return [];
  const listed = webClinics(registry);
  const bySlug = new Map<string, StoredClinic>();
  for (const stored of ctx.clinics.values()) if (stored.slug !== null) bySlug.set(stored.slug, stored);
  const moves: ClinicMove[] = [];
  for (const clinic of listed.values()) {
    if (ctx.clinics.has(clinic.eprId)) continue;
    const stored = bySlug.get(clinic.slug);
    if (!stored || listed.has(stored.eprId)) continue;
    moves.push({ from: stored.eprId, to: clinic.eprId });
  }
  return moves.sort((a, b) => a.to.localeCompare(b.to));
}

/**
 * The context with each moved clinic under its new Muntra id. Its offerings and
 * previous values go with it, so the move itself is no change. The procedures
 * read for the old id don't: the new id's are read in the run, as for a new clinic.
 */
export function followMoves(ctx: Context, moves: ClinicMove[]): Context {
  if (moves.length === 0) return ctx;
  const to = new Map(moves.map((m) => [m.from, m.to]));
  const rekey = <V>(map: Map<string, V>) =>
    new Map(
      [...map].map(([key, value]) => {
        const [eprId = "", webKey = ""] = key.split("|");
        const moved = to.get(eprId);
        return [moved === undefined ? key : pairKey(moved, webKey), value] as const;
      }),
    );
  return {
    ...ctx,
    clinics: new Map(
      [...ctx.clinics].map(([eprId, clinic]) => {
        const moved = to.get(eprId);
        return moved === undefined ? [eprId, clinic] : [moved, { ...clinic, eprId: moved }];
      }),
    ),
    offerings: rekey(ctx.offerings),
    procedures: new Map([...ctx.procedures].filter(([key]) => !to.has(key.split("|")[0] ?? ""))),
    previousPairs: rekey(ctx.previousPairs),
  };
}
