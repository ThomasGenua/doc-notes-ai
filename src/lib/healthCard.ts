/**
 * Format checks for provincial health card numbers. These only catch typos;
 * they never prove coverage is active (that needs the province's eligibility check).
 */
import type { ProvinceCode } from './provinces';
import { inEnglish, type Translate } from './uiMessages';

export interface HealthCardResult {
  valid: boolean;
  normalized: string;
  message?: string;
}

const strip = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

/** Luhn check, used by Ontario health numbers. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** BC PHN: 10 digits, starts with 9, mod-11 check digit. */
function bcPhn(d: string): boolean {
  if (!/^9\d{9}$/.test(d)) return false;
  const w = [2, 4, 8, 5, 10, 9, 7, 3];
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += (Number(d[i + 1]) * w[i]) % 11;
  const check = 11 - (sum % 11);
  return check < 10 && check === Number(d[9]);
}

/** `ui` translates the message for the screen; it defaults to English. */
export function validateHealthCard(province: ProvinceCode | string | null | undefined, raw: string, ui: Translate = inEnglish): HealthCardResult {
  const n = strip(raw ?? '');
  if (!n) return { valid: false, normalized: n, message: ui('Enter the health card number.') };
  switch (province) {
    case 'ON': {
      const m = /^(\d{10})([A-Z]{0,2})$/.exec(n);
      if (!m) return { valid: false, normalized: n, message: ui('Ontario numbers are 10 digits, plus an optional 2-letter version code.') };
      if (!luhn(m[1])) return { valid: false, normalized: n, message: ui('This Ontario health number fails its check digit. Check for a typo.') };
      return { valid: true, normalized: n };
    }
    case 'BC':
      return bcPhn(n)
        ? { valid: true, normalized: n }
        : { valid: false, normalized: n, message: ui('BC PHNs are 10 digits starting with 9, with a valid check digit.') };
    case 'QC':
      return /^[A-Z]{4}\d{8}$/.test(n)
        ? { valid: true, normalized: n }
        : { valid: false, normalized: n, message: ui('RAMQ numbers are 4 letters followed by 8 digits.') };
    case 'AB':
    case 'SK':
    case 'NL':
      return /^\d{9}$|^\d{12}$/.test(n) && (province !== 'NL' || n.length === 12) && (province === 'NL' || n.length === 9)
        ? { valid: true, normalized: n }
        : { valid: false, normalized: n, message: ui(province === 'NL' ? 'NL MCP numbers are 12 digits.' : 'This province uses 9-digit health numbers.') };
    case 'MB':
    case 'NB':
    case 'YT':
      return /^\d{9}$/.test(n)
        ? { valid: true, normalized: n }
        : { valid: false, normalized: n, message: ui('This province uses 9-digit health numbers.') };
    case 'NS':
    case 'PE':
      return /^\d{10}$|^\d{8}$/.test(n) && (province === 'NS' ? n.length === 10 : n.length === 8)
        ? { valid: true, normalized: n }
        : { valid: false, normalized: n, message: ui(province === 'NS' ? 'Nova Scotia numbers are 10 digits.' : 'PEI numbers are 8 digits.') };
    default:
      // NT, NU and unknown: accept 6–12 alphanumerics rather than block care.
      return /^[A-Z0-9]{6,12}$/.test(n)
        ? { valid: true, normalized: n }
        : { valid: false, normalized: n, message: ui('Use 6 to 12 letters or digits.') };
  }
}
