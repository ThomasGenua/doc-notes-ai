/** Rows for a letter's text: its lines, wrapped at about 62 characters, within reason. */
export function fitRows(text: string): number {
  const lines = text.split("\n").reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 62)), 0);
  return Math.min(70, Math.max(14, lines + 1));
}
