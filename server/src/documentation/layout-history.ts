import type { DocumentationRule } from './preferences.js';

// Signed notes are eligible only when presentation transforms reproduce the
// entire revision. A single clinical edit disqualifies the pair.
export function signedLayout(original: string, final: string): DocumentationRule[] {
  if (!original || !final || original === final || Math.max(original.length, final.length) > 100000)
    return [];
  const input = original.replace(/\r\n/g, '\n').split('\n');
  const target = final.replace(/\r\n/g, '\n');
  const heading =
    /^(subjective|objective|assessment|plan|history|examination|impression|follow[- ]up|investigations|allergies|medications):$/i;
  if (new Set(input.filter((l) => heading.test(l)).map((l) => l.toLowerCase())).size < 2) return [];
  const plan = input.findIndex((l) => /^plan:$/i.test(l)),
    lines: number[] = [];
  if (plan >= 0)
    for (let i = plan + 1; i < input.length; i++) {
      if (input[i]!.endsWith(':')) break;
      if (input[i]!.trim()) lines.push(i);
    }
  const numbered = new Map(lines.map((v, i) => [v, i + 1]));
  const rules: DocumentationRule[] = ['uppercase-headings', 'space-sections', 'numbered-plan'];
  for (let mask = 1; mask < 8; mask++) {
    if (mask & 4 && (lines.length < 2 || !lines.every((i) => /^\p{L}/u.test(input[i]!)))) continue;
    const candidate = input
      .map((line, i) => {
        if (mask & 4 && numbered.has(i)) return numbered.get(i) + '. ' + line;
        if (!heading.test(line)) return line;
        return (
          (mask & 2 && i > 0 && input[i - 1]!.trim() ? '\n' : '') + (mask & 1 ? line.toUpperCase() : line)
        );
      })
      .join('\n');
    if (candidate === target && candidate !== input.join('\n'))
      return rules.filter((_, i) => mask & (1 << i));
  }
  return [];
}
