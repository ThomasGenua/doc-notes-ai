/** Stored patient-facing questions, not interface copy. Keep their language stable
 * when the clinician changes UI language, and show a preview before assignment.
 * Full medication entries are retained separately in the immutable snapshot.
 */
export function medicationCheckinQuestions(items: Array<{key: string; label: string}>) {
  return [
    ...items.flatMap(item => [
      {key: `${item.key}:status`, label: `Reported use: ${item.label}`.slice(0, 180)},
      {key: `${item.key}:details`, label: `Actual dose, frequency, barriers or uncertainty: ${item.label}`.slice(0, 180)},
    ]),
    {key: 'medication:additional', label: 'Other medicines, non-prescription products, supplements or questions (or none / not known)'},
  ];
}
