// Local matching only. Every offered value comes from this fixed vocabulary.
// Never collect names, arbitrary snippets, diagnoses, doses or polarity changes.
const pairs: Record<string, [string, string][]> = {
  en: [
    ['follow-up', 'follow up'],
    ['patient reports', 'patient describes'],
    ['at this time', 'currently'],
    ['in order to', 'to'],
    ['medical history', 'past medical history'],
    ['counseling', 'counselling'],
    ['behavior', 'behaviour'],
    ['pediatric', 'paediatric'],
    ['anemia', 'anaemia'],
    ['edema', 'oedema'],
    ['hemoglobin', 'haemoglobin'],
    ['orthopedic', 'orthopaedic'],
    ['as needed', 'when needed'],
    ['discussed with the patient', 'discussed with patient'],
    ['blood pressure', 'BP'],
  ],
  fr: [
    ['rendez-vous de suivi', 'consultation de suivi'],
    ['pression artérielle', 'tension artérielle'],
    ['à ce jour', 'actuellement'],
  ],
};
export function proposedWording(before: string, after: string, language = 'en') {
  const lang = language.split('-')[0].toLowerCase();
  if (!before || !after || before === after || Math.max(before.length, after.length) > 100000) return [];
  const latest = after.toLowerCase();
  return (pairs[lang] ?? [])
    .flatMap(
      ([a, b]) =>
        [
          [a, b],
          [b, a],
        ] as const,
    )
    .flatMap(([term, preferred]) => {
      const pattern = new RegExp('(?<![\\p{L}\\p{N}])' + term + '(?![\\p{L}\\p{N}])', 'giu');
      for (const match of before.matchAll(pattern)) {
        const start = match.index,
          end = start + term.length;
        const left = before.slice(Math.max(0, start - 20), start).toLowerCase(),
          right = before.slice(end, end + 20).toLowerCase();
        if (
          latest.includes(left + preferred.toLowerCase() + right) &&
          !latest.includes(left + term.toLowerCase() + right)
        )
          return [{ term, preferred, language: lang }];
      }
      return [];
    });
}
