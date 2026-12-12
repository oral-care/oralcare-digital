// Which treatment a booking type counts as (plan 4.15). New bookings on
// oralcare.se use Muntra's default procedures; reschedules and cancellations
// use each clinic's own booking types, grouped here by their name. Pure.

export const NO_TYPE = "No type in Muntra";
export const OTHER = "Other";

const DEFAULT_PROCEDURES: Record<string, string> = {
  "default-procedure-1": "Basundersökning",
  "default-procedure-23": "Akut",
  "default-procedure-11": "Tandhygienist",
  "default-procedure-26": "Konsultation tandreglering",
};

const RULES: [RegExp, string][] = [
  [/hyg|profylax|^prof$|tandsten|^dep$/i, "Tandhygienist"],
  [/akut|^aknypat$/i, "Akut"],
  [/^us\b|^us$|undersökning|^barn us$/i, "Basundersökning"],
  [/^lagn/i, "Lagning"],
  [/endodonti|^rf$|rotfyll/i, "Endodonti"],
  [/parodont/i, "Parodontologi"],
  [/extraktion|^ex$/i, "Extraktion"],
  [/tandreglering/i, "Konsultation tandreglering"],
  [/implantat/i, "Implantat"],
  [/blekning/i, "Tandblekning"],
];

/** The treatment a booking type counts as; a visit without a type is "No type in Muntra". */
export function treatmentGroup(label: string | null, typeId: string | null = null, emptyIs = OTHER): string {
  const fixed = typeId ? DEFAULT_PROCEDURES[typeId] : undefined;
  if (fixed) return fixed;
  const name = (label ?? "").trim();
  if (name === "" || name === "-") return emptyIs;
  return RULES.find(([rule]) => rule.test(name))?.[1] ?? OTHER;
}
