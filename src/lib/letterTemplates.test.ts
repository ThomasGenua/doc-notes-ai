// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * The one-time move of letter templates out of the browser.
 *
 * Two things are worth holding still here. The parser runs once per browser on
 * the only copy of the data and then the key is deleted, so anything it drops
 * is a letter the clinician wrote and cannot get back. And the import must not
 * clear the key unless the rows really landed — the failure that matters is not
 * a duplicate template, it is a cleared key after a failed write.
 */

interface Row { name: string; body: string }

const db = {
  existing: [] as Row[],
  inserted: [] as Array<Record<string, unknown>>,
  readError: null as { message: string } | null,
  insertError: null as { message: string } | null,
};

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: async () => ({ data: db.readError ? null : db.existing, error: db.readError }),
      insert: async (rows: Array<Record<string, unknown>>) => {
        if (!db.insertError) db.inserted.push(...rows);
        return { error: db.insertError };
      },
    }),
  },
}));

const {
  parseLegacyLetterTemplates,
  importLegacyLetterTemplates,
  templatesForDocument,
  LEGACY_LETTER_TEMPLATES_KEY,
} = await import('./letterTemplates');

const recall = {
  id: 't-1',
  name: 'Recall — Annual Physical',
  subject: 'Time for your annual physical, {{patient.firstName}}',
  body: 'Dear {{patient.firstName}},\n\nYou are due for your annual physical.',
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-04-02T09:00:00.000Z',
};

beforeEach(() => {
  localStorage.clear();
  db.existing = [];
  db.inserted = [];
  db.readError = null;
  db.insertError = null;
});

describe('parseLegacyLetterTemplates', () => {
  it('carries a well-formed template across', () => {
    const [t] = parseLegacyLetterTemplates([recall]);
    expect(t.name).toBe('Recall — Annual Physical');
    expect(t.subject).toBe(recall.subject);
    expect(t.body).toBe(recall.body);
    expect(t.updatedAt).toBe('2026-04-02T09:00:00.000Z');
  });

  it('keeps merge tokens intact rather than resolving them', () => {
    // A stored template holds tokens, not values. Substituting at import time
    // would turn a reusable letter into a record about whichever patient
    // happened to be on screen.
    const [t] = parseLegacyLetterTemplates([recall]);
    expect(t.body).toContain('{{patient.firstName}}');
  });

  it('preserves body whitespace, which is the letter\'s layout', () => {
    const [t] = parseLegacyLetterTemplates([{ ...recall, body: '  Dear patient,\n\n  Regards' }]);
    expect(t.body).toBe('  Dear patient,\n\n  Regards');
  });

  it('drops the empty row the New template button leaves behind', () => {
    expect(parseLegacyLetterTemplates([{ ...recall, subject: '', body: '' }])).toEqual([]);
    expect(parseLegacyLetterTemplates([{ ...recall, subject: '   ', body: '\n' }])).toEqual([]);
  });

  it('keeps a template with a body but no subject', () => {
    // Half a letter is still a letter someone wrote.
    const [t] = parseLegacyLetterTemplates([{ ...recall, subject: '' }]);
    expect(t.body).toBe(recall.body);
  });

  it('names an unnamed template rather than dropping it', () => {
    expect(parseLegacyLetterTemplates([{ ...recall, name: '  ' }])[0].name).toBe('Untitled letter');
    expect(parseLegacyLetterTemplates([{ ...recall, name: undefined }])[0].name).toBe('Untitled letter');
  });

  it('falls back to now for an unparseable date', () => {
    const [t] = parseLegacyLetterTemplates([{ ...recall, updatedAt: 'last spring' }]);
    expect(Number.isNaN(new Date(t.updatedAt).getTime())).toBe(false);
  });

  it('keeps the good templates when one is malformed', () => {
    const out = parseLegacyLetterTemplates([recall, null, 'nonsense', 42, { ...recall, id: 't-2' }]);
    expect(out.map((t) => t.id)).toEqual(['t-1', 't-2']);
  });

  it('survives the shapes storage holds when something has gone wrong', () => {
    expect(parseLegacyLetterTemplates(null)).toEqual([]);
    expect(parseLegacyLetterTemplates({})).toEqual([]);
    expect(parseLegacyLetterTemplates('[]')).toEqual([]);
  });
});

describe('importLegacyLetterTemplates', () => {
  const store = (templates: unknown[]) =>
    localStorage.setItem(LEGACY_LETTER_TEMPLATES_KEY, JSON.stringify(templates));

  it('writes the browser copy into the database and then clears the key', async () => {
    store([recall]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(1);
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]).toMatchObject({ physician_id: 'doc-1', name: 'Recall — Annual Physical' });
    expect(localStorage.getItem(LEGACY_LETTER_TEMPLATES_KEY)).toBeNull();
  });

  it('does not re-import a starter template already in the database', async () => {
    // The view seeded the same two starters into every browser a clinician used,
    // so without this a third workstation means a third identical row.
    db.existing = [{ name: recall.name, body: recall.body }];
    store([recall]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(0);
    expect(db.inserted).toEqual([]);
    // Still cleared: the row is in Postgres, so the browser copy is redundant
    // rather than unique.
    expect(localStorage.getItem(LEGACY_LETTER_TEMPLATES_KEY)).toBeNull();
  });

  it('treats a same-named template with a different body as a different letter', async () => {
    db.existing = [{ name: recall.name, body: recall.body }];
    store([{ ...recall, body: 'A rewritten recall letter.' }]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(1);
    expect(db.inserted[0]).toMatchObject({ body: 'A rewritten recall letter.' });
  });

  it('does not import the same template twice from one browser', async () => {
    store([recall, { ...recall, id: 't-dup' }]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(1);
    expect(db.inserted).toHaveLength(1);
  });

  it('keeps the browser copy when the write fails', async () => {
    // The key is the only copy. Clearing it after a failed insert destroys the
    // thing the import was for.
    db.insertError = { message: 'insert failed' };
    store([recall]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(0);
    expect(localStorage.getItem(LEGACY_LETTER_TEMPLATES_KEY)).not.toBeNull();
  });

  it('keeps the browser copy when the existing rows cannot be read', async () => {
    // A failed read is not an empty table. Importing on the strength of it
    // would duplicate everything already there.
    db.readError = { message: 'network' };
    store([recall]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(0);
    expect(db.inserted).toEqual([]);
    expect(localStorage.getItem(LEGACY_LETTER_TEMPLATES_KEY)).not.toBeNull();
  });

  it('clears a key holding nothing importable', async () => {
    store([{ name: 'Untitled letter', subject: '', body: '' }]);

    expect(await importLegacyLetterTemplates('doc-1')).toBe(0);
    expect(localStorage.getItem(LEGACY_LETTER_TEMPLATES_KEY)).toBeNull();
  });

  it('does nothing when there is no browser copy', async () => {
    expect(await importLegacyLetterTemplates('doc-1')).toBe(0);
    expect(db.inserted).toEqual([]);
  });

  it('offers a template only on the document it was written for', () => {
    const templates = [
      { id: '1', name: 'General', subject: '', body: '', createdAt: '', updatedAt: '', kind: 'correspondence' },
      { id: '2', name: 'Referral', subject: '', body: '', createdAt: '', updatedAt: '', kind: 'referral_letter' },
      { id: '3', name: 'Work', subject: '', body: '', createdAt: '', updatedAt: '', kind: 'work_note' },
    ];
    expect(templatesForDocument(templates, 'referral_letter').map((item) => item.name)).toEqual(['General', 'Referral']);
    expect(templatesForDocument(templates, 'work_note').map((item) => item.name)).toEqual(['General', 'Work']);
  });

  it('survives a key holding something that is not JSON', async () => {
    localStorage.setItem(LEGACY_LETTER_TEMPLATES_KEY, 'not json');

    expect(await importLegacyLetterTemplates('doc-1')).toBe(0);
    // Left alone: unreadable here may still be recoverable by a person.
    expect(localStorage.getItem(LEGACY_LETTER_TEMPLATES_KEY)).not.toBeNull();
  });
});
