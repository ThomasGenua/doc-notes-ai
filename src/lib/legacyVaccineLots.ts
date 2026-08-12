/**
 * Reads the vaccine inventory this app kept in localStorage before
 * 20260812010000_vaccine-lots-table.sql.
 *
 * This exists so the migration does not destroy data. Shipping the table
 * without it would make a clinic's stock — and every expiry warning that stock
 * drives — disappear on upgrade, silently, because an empty inventory renders
 * identically to a fridge with nothing in it. The clinician would have no
 * reason to suspect anything was lost until an expired vial was drawn.
 *
 * Parsing is defensive because the source is a browser value with no schema:
 * it was written by an older version of this app, possibly by an older version
 * of this app that had bugs, and it can be edited by anyone with devtools.
 */

/** The key the pre-migration screen wrote to. */
export const LEGACY_KEY = 'vaccine_lots_v1';
/** Set once the legacy data has been imported or explicitly dismissed. */
export const LEGACY_HANDLED_KEY = 'vaccine_lots_v1_handled';

export interface LegacyLot {
  vaccine: string;
  lotNumber: string;
  expiryDate: string;
  manufacturer: string;
  quantityOnHand: number;
  initialQuantity: number;
}

function positiveInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * Parses the stored array, dropping entries that cannot become a usable lot.
 *
 * Strict about vaccine, lot number and expiry date — the table requires all
 * three, and an entry missing the expiry cannot drive the warning that is the
 * reason to carry it across at all. Forgiving about the rest: a missing
 * manufacturer or a missing count is worth importing with a sensible default
 * rather than discarding a real lot over.
 */
export function parseLegacyLots(raw: unknown): LegacyLot[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry): LegacyLot[] => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;

    const vaccine = typeof row.vaccine === 'string' ? row.vaccine.trim() : '';
    const lotNumber = typeof row.lotNumber === 'string' ? row.lotNumber.trim() : '';
    const expiryDate = typeof row.expiryDate === 'string' ? row.expiryDate.trim() : '';
    if (!vaccine || !lotNumber || !expiryDate) return [];

    // An unparseable date is worse than a missing one: it would import a lot
    // whose expiry warning silently never fires.
    if (Number.isNaN(new Date(expiryDate).getTime())) return [];

    const onHand = positiveInt(row.quantityOnHand) ?? 0;
    // Falling back to what is on hand keeps the "9 of 10 used" badge from
    // rendering as 9/0 for entries written before the field existed.
    const initial = positiveInt(row.initialQuantity) ?? onHand;

    return [{
      vaccine,
      lotNumber,
      expiryDate,
      manufacturer: typeof row.manufacturer === 'string' ? row.manufacturer.trim() : '',
      quantityOnHand: onHand,
      initialQuantity: Math.max(initial, onHand),
    }];
  });
}

/** Reads and parses the legacy inventory, or returns [] once it has been handled. */
export function readLegacyLots(): LegacyLot[] {
  try {
    if (localStorage.getItem(LEGACY_HANDLED_KEY)) return [];
    return parseLegacyLots(JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]'));
  } catch {
    // Unreadable or unparseable storage is treated as nothing to import. The
    // raw value is left untouched either way, so it stays recoverable by hand.
    return [];
  }
}
