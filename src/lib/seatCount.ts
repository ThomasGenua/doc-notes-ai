/** Both clinic checkouts accept 1–500 seats. An estimate can omit one subscription. */
export const MAX_SEATS = 500;

export function seatCount(value: string, minimum: 0 | 1 = 1): number | null {
  const count = Number(value);
  return /^\d+$/.test(value) && count >= minimum && count <= MAX_SEATS ? count : null;
}
