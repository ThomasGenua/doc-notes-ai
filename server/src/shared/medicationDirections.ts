// Literal comparison of locally available text. A name next to a dose is a
// candidate for review, never an identification of a prescribed medication.
export type DirectionField = 'dose' | 'action' | 'route' | 'frequency' | 'timing' | 'prn' | 'duration';
export type DirectionChange = DirectionField | 'missing' | 'added' | 'multiple' | 'count';
export type Passage = { start: number; end: number; text: string };
type Mention = Passage & { name: string; fields: Record<DirectionField, string> };
type Origin = 'source' | 'finding' | 'baseline' | 'draft';
export type DirectionReview = {
  name: string;
  changes: DirectionChange[];
  passages: Record<Origin, Passage[]>;
};
export type DirectionInput = {
  draft: string;
  baseline?: string | null;
  source?: string | null;
  finding?: string | null;
};

// Restrict the anchor to an explicit dose and an adjacent label. Keep release
// suffixes, units and decimal points. Never equate doses by scaling numbers.
const anchor =
  /(?<![\p{L}\d-])(?:(do not (?:start|take|stop|restart|continue)|don['’]t (?:take|stop)|stop(?:ped)?|discontinue[ds]?|hold|held|withhold|pause|resume|restart|start(?:ed)?|begin|continue[ds]?|maintain|keep|taking|take|increase|decrease|reduce|arrêter|cesser|suspendre|reprendre|débuter|commencer|continuer|prendre|augmenter|diminuer)\s+(?:the |your |le |la )?)?([\p{L}][\p{L}\d-]{1,44}(?:[ \t]+(?:XR|ER|SR|XL|CR|IR|LP|HCl))?)(?:[ \t]*:[ \t]*|[ \t]+(?:(?:at|to|à)[ \t]+)?)((?:\d{1,6}(?:[.,]\d{1,6})?|[.,]\d{1,6})[ \t]*(?:mcg|[µμu]g|mg|g|ml|iu|units?|unités?|ui|puffs?|inhalations?|tablets?|capsules?|comprimés?)(?:\/(?:m[lL]|kg|day|hr|h|jour))?)(?![\p{L}\d/])/giu;
const nonNames =
  /^(?:a|an|at|in|up|to|and|or|of|on|is|was|by|from|take|takes|dose|dosage|taking|give|given|weight|weighs|lost|gained|gain|loss|poids|perte|perdu|daily|weekly|every|morning|night|evening|for|then|with|plus|total|max|maximum|min|minimum|limit|inject|use|start|stop|continue|increase|reduce|decrease|hold|tablet|tablets|capsule|capsules|mg|mcg|ml|units?|blood|glucose|protein|sodium|alcohol|fluid|water|urine|fois|par|jour|prendre|de|du|soit|pendant)$/iu;
const fields: DirectionField[] = ['dose', 'action', 'route', 'frequency', 'timing', 'prn', 'duration'];
type Rules = Array<[string, RegExp]>;
const schedules: Rules = [
  ['alternate', /\b(?:every other day|alternate days|qod|un jour sur deux)\b/gi],
  [
    'twice-daily',
    /\b(?:bid|bd|twice (?:a day|daily|per day)|(?:two|2) times (?:a day|daily|per day)|(?:deux|2) fois par jour)\b/gi,
  ],
  ['three-daily', /\b(?:tid|tds|(?:three|3) times (?:a day|daily|per day)|(?:trois|3) fois par jour)\b/gi],
  ['four-daily', /\b(?:qid|qds|(?:four|4) times (?:a day|daily|per day)|(?:quatre|4) fois par jour)\b/gi],
  [
    'daily',
    /\b(?:(?:once )?daily|once (?:a|per) day|every day|qd|(?:une fois )?par jour|tous les jours|quotidiennement)\b/gi,
  ],
  [
    'twice-weekly',
    /\b(?:twice (?:a week|weekly|per week)|(?:two|2) times (?:a week|weekly|per week)|(?:deux|2) fois par semaine)\b/gi,
  ],
  ['three-weekly', /\b(?:(?:three|3) times (?:a week|weekly|per week)|(?:trois|3) fois par semaine)\b/gi],
  [
    'weekly',
    /\b(?:(?:once )?weekly|once (?:a|per) week|every week|(?:une fois )?par semaine|chaque semaine)\b/gi,
  ],
  ['monthly', /\b(?:(?:once )?monthly|once (?:a|per) month|every month|(?:une fois )?par mois)\b/gi],
];
const routes: Rules = [
  ['oral', /\b(?:po|by mouth|oral(?:ly)?|par voie orale)\b/gi],
  ['iv', /\b(?:iv|intravenous(?:ly)?|intraveineuse)\b/gi],
  ['im', /\b(?:im|intramuscular(?:ly)?|intramusculaire)\b/gi],
  ['sc', /\b(?:sc|sq|subcut(?:aneous(?:ly)?)?|sous-cutanée?)\b/gi],
  ['sl', /\b(?:sl|sublingual(?:ly)?)\b/gi],
  ['inhaled', /\b(?:inhaled|via inhalation)\b/gi],
  ['topical', /\b(?:topical(?:ly)?|apply to skin)\b/gi],
];
const times: Rules = [
  ['morning', /\b(?:morning|qam|matin)\b/gi],
  ['evening', /\b(?:evening|qpm|soir)\b/gi],
  ['bedtime', /\b(?:bedtime|nightly|night|qhs|coucher)\b/gi],
  ['before-meal', /\b(?:before meals?|avant les repas)\b/gi],
  ['after-meal', /\b(?:after meals?|après les repas)\b/gi],
  ['with-food', /\b(?:with (?:food|meals?)|avec les repas)\b/gi],
  ['clock', /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|h)\b/gi],
];

// Consume longer matches first so “twice daily” never also means “daily”.
function matches(text: string, rules: Rules) {
  const parts: string[] = [];
  for (const [key, pattern] of rules) {
    text = text.replace(pattern, (value) => {
      parts.push(key === 'clock' ? value.replace(/\s/g, '') : key);
      return ' ';
    });
  }
  return parts.sort().join('|');
}
function directions(action: string, dose: string, suffix: string): Mention['fields'] {
  const text = suffix.toLowerCase().replace(/\s+/g, ' ');
  const interval = [
    ...text.matchAll(
      /\b(?:q\s*|every |toutes? les |tous les )(\d{1,3}(?:\s*[-–]\s*\d{1,3})?)\s*(h|hrs?|heures?|hours?|days?|jours?|weeks?|semaines?|months?|mois)\b/g,
    ),
  ].map((m) => m[1]!.replace(/\s/g, '') + m[2]!.replace(/^(?:hr|heure|hour)s?$/, 'h'));
  const duration = [
    ...text.matchAll(
      /\b(?:for|x|pendant|durant)\s*(\d{1,4})\s*(days?|d|jours?|semaines?|weeks?|wks?|months?|mois|hours?|hrs?|heures?)\b/g,
    ),
  ].map((m) => m[1] + m[2]!.replace(/s$/, ''));
  return {
    dose: dose
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[µμu]g/g, 'mcg')
      .replace(/(\d),(\d)/, '$1.$2'),
    action: action.toLowerCase(),
    route: matches(text, routes),
    frequency: [matches(text, schedules), ...interval].filter(Boolean).join('|'),
    timing: matches(text, times),
    prn: /\b(?:as (?:needed|required)|prn|au besoin|si nécessaire)\b/i.test(text) ? 'prn' : '',
    duration: duration.join('|'),
  };
}

function mentions(input: string): Mention[] {
  const result: Mention[] = [];
  // Replace punctuation in a few familiar dotted abbreviations with spaces
  // so the sentence scanner preserves the original offsets for selection.
  const scanned = input.replace(/\b(?:[btq]\.i\.d|p\.r\.n|p\.o|i\.v|i\.m|s\.c|q\.d)\./gi, (m) =>
    m.replace(/\./g, ' '),
  );
  for (const clause of scanned.matchAll(/[^\r\n;!?•|]+/g)) {
    const anchors = [...clause[0].matchAll(anchor)];
    for (const [i, m] of anchors.entries()) {
      const [, action = '', name, dose] = m;
      if (!name || !dose || nonNames.test(name)) continue;
      const offset = m.index + m[0].length;
      const rest = clause[0].slice(offset, Math.min(anchors[i + 1]?.index ?? Infinity, offset + 160));
      const boundary = rest.search(
        /\.(?=\s|$)|\b(?:follow[- ]?up|return|repeat (?:labs?|tests?)|recheck|review in|suivi)\b/i,
      );
      const suffix = (boundary < 0 ? rest : rest.slice(0, boundary)).replace(
        /(?:\b(?:and|or|et|then|plus|but)\b|[,\s])+$/i,
        '',
      );
      const start = clause.index + m.index;
      const end = clause.index + offset + suffix.length;
      const text = input.slice(start, end);
      const tail = text
        .slice(m[0].length)
        .replace(/\b(?:[btq]\.i\.d|p\.r\.n|p\.o|i\.v|i\.m|s\.c|q\.d)\.?/gi, (v) => v.replace(/\./g, ''));
      result.push({ name, start, end, text, fields: directions(action, dose, tail) });
    }
  }
  return result;
}

type Group = Record<Origin, Mention[]>;
function changesFor(group: Group, hasBaseline: boolean) {
  const changes = new Set<DirectionChange>();
  const draft = group.draft;
  const signature = (m: Mention) => JSON.stringify(m.fields);
  const variants = (list: Mention[]) => new Set(list.map(signature));
  if (!draft.length) changes.add('missing');
  if (!group.baseline.length && draft.length && hasBaseline) changes.add('added');
  for (const reference of [group.baseline, group.source, group.finding]) {
    if (!reference.length || !draft.length) continue;
    if (variants(reference).size > 1 || variants(draft).size > 1) {
      // Never pair an ambiguous medication history with one preferred line.
      changes.add('multiple');
    }
    for (const field of fields) {
      const values = (lines: Mention[]) => [...new Set(lines.map((m) => m.fields[field]))].sort();
      if (JSON.stringify(values(reference)) !== JSON.stringify(values(draft))) changes.add(field);
    }
  }
  if (variants(draft).size > 1) changes.add('multiple');
  if (group.baseline.length && draft.length && group.baseline.length !== draft.length) changes.add('count');
  return [...changes];
}

/** Clinical text stays in the caller. Empty output makes no statement of agreement. */
export function reviewDirections({ draft, baseline, source, finding }: DirectionInput): DirectionReview[] {
  const groups = new Map<string, Group>();
  for (const [origin, text] of [
    ['draft', draft],
    ['baseline', baseline],
    ['source', source],
    ['finding', finding],
  ] as const) {
    if (!text) continue;
    for (const mention of mentions(text)) {
      const key = mention.name.toLowerCase().replace(/\s+/g, ' ');
      const group: Group = groups.get(key) ?? { draft: [], baseline: [], source: [], finding: [] };
      group[origin].push(mention);
      groups.set(key, group);
    }
  }
  return [...groups.values()].flatMap((group) => {
    const changes = changesFor(group, Boolean(baseline?.trim()));
    if (!changes.length) return [];
    const name = (group.draft[0] ?? group.baseline[0] ?? group.source[0] ?? group.finding[0])!.name;
    return [{ name, changes, passages: group }];
  });
}
