// Which treatment a booking type counts as (plan 4.15). The treatments are the
// active ones on oralcare.se (plan 5.8), with their names there. New bookings
// on oralcare.se use Muntra's default procedure for the treatment, whose id is
// the treatment's Muntra id. Reschedules, cancellations and visits use each
// clinic's own booking types, counted by their name: as the treatment with the
// same name, or by the rules below. Pure.

export const NO_TYPE = "No type in Muntra";
export const OTHER = "Other";

/** An active treatment on oralcare.se, as the app has it, with Muntra's id when known. */
export type SiteTreatment = { name: string; eprTreatmentId: string | null };

const DEFAULT_PROCEDURE = /^default-procedure-(\d+)$/;

// A clinic's booking type by its name: an active treatment, known by its Muntra
// id, or a group of its own for care that isn't booked on oralcare.se. The name
// is used when the treatment isn't active.
const RULES: { rule: RegExp; id?: string; name: string }[] = [
  { rule: /hyg|profylax|^prof$|tandsten|^dep$/i, id: "11", name: "Tandhygienist" },
  { rule: /akut|^aknypat$/i, id: "23", name: "Akut" },
  { rule: /^us\b|^us$|undersökning|^barn us$/i, id: "1", name: "Basundersökning" },
  { rule: /^lagn/i, name: "Lagning" },
  { rule: /endodonti|^rf$|rotfyll/i, name: "Endodonti" },
  { rule: /parodont/i, name: "Parodontologi" },
  { rule: /extraktion|^ex$/i, name: "Extraktion" },
  { rule: /tandreglering/i, id: "26", name: "Konsultation tandreglering" },
  { rule: /implantat/i, id: "138", name: "Implantat" },
  { rule: /blekning/i, id: "9", name: "Tandblekning" },
];

/** The treatment a booking type counts as; a visit without a type is "No type in Muntra". */
export function treatmentGroup(
  label: string | null,
  typeId: string | null = null,
  emptyIs = OTHER,
  site: SiteTreatment[] = [],
): string {
  const byId = (id: string | undefined) =>
    id === undefined ? undefined : site.find((t) => t.eprTreatmentId === id)?.name;
  const procedure = typeId ? DEFAULT_PROCEDURE.exec(typeId)?.[1] : undefined;
  if (procedure !== undefined) {
    const fixed = byId(procedure) ?? RULES.find((r) => r.id === procedure)?.name;
    if (fixed) return fixed;
  }
  const name = (label ?? "").trim();
  if (name === "" || name === "-") return emptyIs;
  const same = site.find((t) => t.name.toLocaleLowerCase("sv") === name.toLocaleLowerCase("sv"));
  if (same) return same.name;
  const hit = RULES.find(({ rule }) => rule.test(name));
  return hit ? (byId(hit.id) ?? hit.name) : OTHER;
}
