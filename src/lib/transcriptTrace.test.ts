import { expect, it } from 'vitest';
import { transcriptTrace } from './transcriptTrace';
it('distinguishes transcript wording, changes, omissions and absence of support', () => {
  const spoken = 'Takes 0.5 mg today. No chest pain. Vital signs reviewed.';
  const note = 'Takes 5 mg today. Chest pain. Vital signs reviewed. Unrelated finding.';
  const r = transcriptTrace(note, spoken, 'Vital signs reviewed.');
  expect(r.unmatched).toBe(3);
  expect(r.lines[0]).toMatchObject({ literal: false, excerpt: 'Takes 0.5 mg today.' });
  expect(r.lines[1]).toMatchObject({ literal: false, excerpt: 'No chest pain.' });
  expect(r.lines[2]).toMatchObject({ literal: true, original: true, position: 3 });
  expect(r.lines[3]?.excerpt).toBeUndefined();
});
it('keeps punctuation, flags partial input and avoids matching sentence fragments', () => {
  expect(transcriptTrace('Positive.', 'Not positive.', '').unmatched).toBe(1);
  expect(transcriptTrace('No pain. '.repeat(301), 'No pain.', '').partial).toBe(true);
});
