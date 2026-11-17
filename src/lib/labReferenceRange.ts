/**
 * Whether a lab value falls outside the reference range written beside it.
 *
 * The abnormal flag on a lab result is set by hand, and the list shows a green
 * tick for anything not flagged — so a potassium of 6.8 against "3.5-5.0"
 * entered without touching the switch read as normal. This is the check that
 * catches it.
 *
 * Understands the forms the lab form suggests and labs commonly print:
 * "12.0-17.5", "0.4 – 4.0", "<200", "<=5.7", "≤ 5.7", ">40", "≥40".
 * Returns null when there is no value or the range is not one of those, so an
 * unparseable range is never reported as normal.
 */
export function isOutsideReferenceRange(value: number | null | undefined, range: string | null | undefined): boolean | null {
  if (value == null || !Number.isFinite(value) || !range) return null;
  const text = range.trim().replace(/,/g, '.');
  const num = String.raw`(-?\d+(?:\.\d+)?)`;

  const between = new RegExp(String.raw`^${num}\s*(?:-|–|—|to)\s*${num}$`, 'i').exec(text);
  if (between) {
    const low = Number(between[1]);
    const high = Number(between[2]);
    if (low > high) return null;
    return value < low || value > high;
  }

  const bound = new RegExp(String.raw`^(<=|>=|<|>|≤|≥)\s*${num}$`).exec(text);
  if (bound) {
    const limit = Number(bound[2]);
    switch (bound[1]) {
      case '<': return value >= limit;
      case '<=': case '≤': return value > limit;
      case '>': return value <= limit;
      case '>=': case '≥': return value < limit;
    }
  }
  return null;
}
