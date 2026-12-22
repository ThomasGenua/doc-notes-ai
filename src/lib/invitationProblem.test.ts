import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INVITATION_PROBLEMS, invitationProblemText } from './invitationProblem';
import { translatorFor } from './uiMessages';

describe('why a clinic invitation cannot be answered', () => {
  it('has each refusal word for word as the server sends it', () => {
    // Matched by its text, so a reworded one would fall back to English.
    const server = readFileSync(new URL('../../server/src/clinical/connected/invitations.ts', import.meta.url), 'utf8');
    for (const text of INVITATION_PROBLEMS) expect(server).toContain(`'${text}'`);
  });

  it('is said in the reader’s language, and anything else as it came', () => {
    const fr = translatorFor('fr');
    for (const text of INVITATION_PROBLEMS) expect(invitationProblemText(text, fr)).not.toBe(text);
    expect(invitationProblemText('Something new.', fr)).toBe('Something new.');
  });
});
