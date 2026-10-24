export interface TerminologyEntry { id: string; term: string; preferred: string; language: string; enabled: boolean; version: number }

/** Local fictional preview only. Never applied automatically to chart text. */
export function previewTerminology(text: string, entries: TerminologyEntry[], language: string): string {
  return entries.filter(entry => entry.enabled && (entry.language === '*' || entry.language === language))
    .reduce((preview, entry) => {
      const escaped = entry.term.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
      // Unicode boundaries: avoid changing a substring inside another word.
      const pattern = new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'giu');
      return preview.replace(pattern, () => entry.preferred);
    }, text);
}
