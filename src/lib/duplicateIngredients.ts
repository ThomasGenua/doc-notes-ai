/**
 * Local duplicate checks for a medication list.
 *
 * These need no licence and no network: the input is what the clinician just
 * typed. They are deliberately conservative about ingredient names — a
 * combination product is split on `+` and `/`, and case/whitespace is
 * normalized, but a dose suffix is NOT stripped. Stripping "Tylenol 3" down to
 * "tylenol" would flag it as a duplicate of plain Tylenol, which is a false
 * positive about a codeine combination. A missed match is safer than a made-up
 * one; the licensed interaction source is the place that resolves products.
 *
 * Matching is on the ingredient when the caller has one (for example from the
 * Canadian product directory) and on the medication name otherwise. Brand and
 * generic names are not equated here, because doing so without a term source
 * would be guesswork.
 */

export interface MedicationForDuplicateCheck {
  name: string;
  din?: string;
  ingredient?: string;
}

export type DuplicateFinding =
  | { kind: 'ingredient'; label: string; drugs: string[] }
  | { kind: 'din'; label: string; drugs: string[] };

function normalizeIngredient(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Splits `amoxicillin/clavulanate` and `trimethoprim + sulfamethoxazole`. */
export function ingredientsOf(medication: MedicationForDuplicateCheck): string[] {
  const raw = (medication.ingredient ?? medication.name).trim();
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[+/]/)
        .map(normalizeIngredient)
        .filter(Boolean),
    ),
  );
}

function entryLabel(medication: MedicationForDuplicateCheck): string {
  const name = medication.name.trim();
  const din = medication.din?.trim();
  return din ? `${name} (DIN ${din})` : name;
}

export function findDuplicateIngredients(
  medications: MedicationForDuplicateCheck[],
): DuplicateFinding[] {
  const findings: DuplicateFinding[] = [];

  const byIngredient = new Map<string, string[]>();
  for (const medication of medications) {
    const label = entryLabel(medication);
    for (const ingredient of ingredientsOf(medication)) {
      const entries = byIngredient.get(ingredient);
      if (entries) entries.push(label);
      else byIngredient.set(ingredient, [label]);
    }
  }
  for (const [ingredient, drugs] of byIngredient) {
    if (drugs.length > 1) findings.push({ kind: 'ingredient', label: ingredient, drugs });
  }

  const byDin = new Map<string, string[]>();
  for (const medication of medications) {
    const din = medication.din?.trim();
    if (!din) continue;
    const entries = byDin.get(din);
    const label = entryLabel(medication);
    if (entries) entries.push(label);
    else byDin.set(din, [label]);
  }
  for (const [din, drugs] of byDin) {
    if (drugs.length > 1) findings.push({ kind: 'din', label: din, drugs });
  }

  return findings;
}
