// Fixed fictional source, shared by the public preview and the actual rehearsal.
export const sampleDuration = { draft: 'three months', corrected: 'three weeks' } as const;
export const sampleDurationQuote = `About ${sampleDuration.corrected}. Never at rest, only when I push myself.`;

export function sampleNoteSentence(version: keyof typeof sampleDuration): string {
  return `Chest tightness on walking uphill for ${sampleDuration[version]}, settling after a few minutes.`;
}
