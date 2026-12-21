import { pairKey, type Context } from "./context";
import type { PairResult } from "./evaluate";
import type { Pair } from "./pairs";
import type { RegistryWrites } from "./registry";

// What a measurement saves when its registry changes could not be written
// (plan 6.1): everything measured for the clinics and treatments already in
// the app, so one change on oralcare.se never costs the whole measurement. A
// stored clinic whose oralcare.se id was about to change is saved as not
// measured on the web, since its answer belongs to the registry that wasn't
// saved. A clinic whose Muntra id was about to change is saved under the id
// stored for it, with what was measured, and the next measurement tries the
// change again. New clinics and treatments wait for the next measurement. Pure
// module.

/** The reason saved for those web values. */
export const REGISTRY_NOT_SAVED_REASON = "registry_not_saved";

export const NO_REGISTRY_WRITES: RegistryWrites = {
  regions: [],
  clinicMoves: [],
  newClinics: [],
  clinicSlugs: [],
  clinicNames: [],
  clinicRegions: [],
  newTreatments: [],
  treatmentNames: [],
  offerings: [],
  procedures: [],
  events: [],
};

export type WithoutRegistry = {
  pairs: Pair[];
  results: Map<string, PairResult>;
  /** Stored clinics saved as not measured on the web. */
  unmeasuredClinics: number;
  /** Pairs left out because their clinic or treatment isn't in the app yet. */
  leftOut: number;
};

export function withoutRegistry(input: {
  /** The context as stored, before moved clinics were followed. */
  ctx: Context;
  pairs: Pair[];
  results: Map<string, PairResult>;
  writes: RegistryWrites;
}): WithoutRegistry {
  const { ctx, writes } = input;
  const moving = new Set(writes.clinicSlugs.map((w) => w.eprId));
  const storedId = new Map(writes.clinicMoves.map((m) => [m.to, m.from]));
  const measured = input.pairs.map((pair) => {
    const from = storedId.get(pair.eprId);
    return {
      measuredKey: pair.key,
      pair: from === undefined ? pair : { ...pair, eprId: from, key: pairKey(from, pair.webKey) },
    };
  });
  const kept = measured.filter(({ pair: p }) => ctx.clinics.has(p.eprId) && ctx.treatments.has(p.webKey));
  const pairs = kept.map((k) => k.pair);
  const results = new Map<string, PairResult>();
  for (const { pair, measuredKey } of kept) {
    const result = input.results.get(measuredKey);
    if (!result) continue;
    results.set(
      pair.key,
      moving.has(pair.eprId)
        ? {
            ...result,
            web: { kind: "failed", reason: REGISTRY_NOT_SAVED_REASON, requestedAt: null, respondedAt: null },
          }
        : result,
    );
  }
  const unmeasured = new Set(pairs.filter((p) => moving.has(p.eprId)).map((p) => p.eprId));
  return {
    pairs,
    results,
    unmeasuredClinics: unmeasured.size,
    leftOut: input.pairs.length - pairs.length,
  };
}
