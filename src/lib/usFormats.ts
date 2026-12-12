const states = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI AA AE AP'.split(' '));
export const validState = (value: string) => states.has(value);
export const validZip = (value: string) => /^\d{5}(-\d{4})?$/.test(value);
export const validNanp = (value: string) => /^[+\d().\s-]+$/.test(value) && /^1?[2-9]\d{2}[2-9]\d{6}$/.test(value.replace(/\D/g, ''));
export const validEin = (value: string) => /^\d{2}-?\d{7}$/.test(value);
export const validTaxonomy = (value: string) => /^[A-Z0-9]{10}$/.test(value);

export function validNpi(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  // The 80840 prefix contributes 24 to the Luhn sum.
  let sum = 24;
  for (let i = 0; i < value.length; i++) {
    const digit = Number(value[i]) * (i % 2 === 0 ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

export function usDate(isoDay: string): string {
  return isoDay.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$2/$3/$1');
}
