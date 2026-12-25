import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UI_MESSAGES, uiMessage } from './uiMessages';

/**
 * The French coverage audit.
 *
 * This app has two translation layers: the legacy marketing dictionary in
 * `useLanguage.tsx` (keyed `en`/`fr`) and the interface catalog in
 * `*Messages.ts` (an English source string with six translations). Both can
 * render English in French mode and look fine to a reader who does not read
 * French: the dictionary falls back to English per key, and `uiMessage` returns
 * the English source when a key is missing.
 *
 * So this file checks the two things nobody sees at runtime:
 *
 *  1. Both dictionaries have exactly the same keys in both directions. A key
 *     added to `en` and forgotten in `fr` is listed by name here.
 *  2. No catalog row has its English source copied into the French slot unless
 *     the term is genuinely the same in French — a unit, a product name, an
 *     acronym, or a cognate a Quebec clinician writes identically. A new
 *     untranslated clinical string therefore fails this test by name instead
 *     of quietly appearing in English.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function legacyDictionaryKeys(): Record<'en' | 'fr', string[]> {
  const file = `${SRC}hooks/useLanguage.tsx`;
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const keys: Record<'en' | 'fr', string[]> = { en: [], fr: [] };
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'translations' &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const property of node.initializer.properties) {
        if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue;
        if (property.name.text !== 'en' && property.name.text !== 'fr') continue;
        if (!ts.isObjectLiteralExpression(property.initializer)) continue;
        keys[property.name.text] = property.initializer.properties
          .filter(ts.isPropertyAssignment)
          .map((row) => (ts.isIdentifier(row.name) || ts.isStringLiteral(row.name) ? row.name.text : ''))
          .filter(Boolean);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

/**
 * Terms that are correctly identical in French: units and clinical
 * abbreviations, product/site names, machine values, and French words spelled
 * as they are in English. Adding a whole English sentence here is how this test
 * would be defeated, so the list is deliberately short and each entry is a
 * term, not copy.
 */
const INVARIANT_IN_FRENCH = new Set([
  'Patient', 'patient', 'Patients', 'Consultations', 'Contradictions', 'Observation', 'Observations',
  'Population', 'Exclusions', 'Phase', 'Province', 'Version', '{version}', 'Version {version}', 'version {version}',
  'page', 'pages', 'Page', 'Page {number}', 'Action', 'Suggestion', 'Total', 'Urgent', 'Pause', 'Notes',
  'Addendum', 'Addenda', 'Communications', 'Allergies', 'Plan', 'Sections', 'section', 'Organisation',
  'Destination', 'Sessions', 'Notifications', 'Source', 'Sources', 'Coordination', 'Indication', 'Assistance',
  'Description', 'Type', 'Messages', 'Document', 'Documents', 'Date', 'Logo', 'OCR', 'Microphone', 'Format',
  'Standard', 'SOAP', 'Minutes', 'Canada', 'MD-12345', 'Blue Cross Blue Shield', 'XYZ123456789', 'GRP001',
  'ICD-10', 'CPT', 'PMID', 'SHA-256', 'DIN {din}', '15 minutes', '30 minutes', '45 minutes', '{count} min',
  '{count} minutes', '{minutes} min', 'µmol/L', 'mg/dL', 'g/dL', 'g/L', 'mmol/L', 'mmHg', 'bpm', '/min', 'kg', 'lb', 'cm', 'Dose {number}', 'Dose (mg)',
  'Impression', 'Intervention', 'OPTN / UNOS (2016)',
  'Bush et al. (1998)', 'Cockcroft & Gault (1976)', 'Figge et al. (1998)', 'Kline et al. (2004)',
  'Kroenke et al. (2001)', 'Lim et al. (2003)', 'McIsaac et al. (1998)', 'Payne et al. (1973)',
  'Pisters et al. (2010)', 'Pugh et al. (1973)', 'Six et al. (2008)', 'Spitzer et al. (2006)',
  'Wells et al. (2000)', 'Wells et al. (2003)',
  'Albert et al. (1967)', 'Chung et al. (2008)', 'Katz (1973) · Hillier et al. (1999)',
  'Seymour et al. (2016)', 'Sterling et al. (2006)', 'Teasdale & Jennett (1974)',
  'Adrogué & Madias (2000)', 'Baxter & Shires (1968)', 'Bazett (1920) · Fridericia (1920)',
  'Espinel (1976)', 'HbA1c (%)', 'Hillman (1969)', 'Johns (1991)', 'Maddrey et al. (1978)',
  'via {method}', '{name} ({relationship})', '{time} · {source} · correction', 'Correction — {reason}',
  '{title} — {language}, {date}', '· version',
]);

describe('French interface coverage', () => {
  it('has no key present in en and missing in fr, or the reverse', () => {
    const keys = legacyDictionaryKeys();
    // The guard on the guard: a renamed dictionary must not make this pass by
    // comparing two empty lists.
    expect(keys.en.length, 'the marketing dictionary was not found').toBeGreaterThan(50);
    const missingInFr = keys.en.filter((key) => !keys.fr.includes(key));
    const missingInEn = keys.fr.filter((key) => !keys.en.includes(key));
    expect(missingInFr, `keys in en with no fr translation:\n  ${missingInFr.join('\n  ')}`).toEqual([]);
    expect(missingInEn, `keys in fr with no en source:\n  ${missingInEn.join('\n  ')}`).toEqual([]);
  });

  it('has a non-empty French translation for every catalog entry', () => {
    const empty = Object.entries(UI_MESSAGES)
      .filter(([, row]) => row[0].trim().length === 0)
      .map(([source]) => source);
    expect(empty, `catalog entries with an empty French translation:\n  ${empty.join('\n  ')}`).toEqual([]);
  });

  it('does not leave a French catalog row as untranslated English copy', () => {
    const untranslated = Object.entries(UI_MESSAGES)
      .filter(([source, row]) => row[0] === source && !INVARIANT_IN_FRENCH.has(source))
      .map(([source]) => source)
      .sort((a, b) => a.localeCompare(b));
    expect(
      untranslated,
      `${untranslated.length} catalog row(s) show the English source in French mode. Translate them, or add the term to INVARIANT_IN_FRENCH only if it is a unit, name, code or a word spelled the same in French:\n  ${untranslated.join('\n  ')}`,
    ).toEqual([]);
  });

  it('uses Quebec clinical vocabulary for the visit workflow, not a literal translation', () => {
    const expected: Array<[string, string]> = [
      ['Annual health exam', 'Examen médical annuel'],
      ['Follow-up visit', 'Visite de suivi'],
      ['Patient Check-In', 'Arrivée du patient'],
      ['Check In', 'Enregistrer l’arrivée'],
      ['Check-in failed', 'Échec de l’enregistrement de l’arrivée'],
      ['Appointment Reminders', 'Rappels de rendez-vous'],
      ['Scheduled: {time}', 'Prévu : {time}'],
      ['Sign this note', 'Signer cette note'],
      ['Sign and lock', 'Signer et verrouiller'],
      ['Note not signed', 'Note non signée'],
      ['Upload Documents', 'Téléverser des documents'],
      ['Document deleted', 'Document supprimé'],
      ['No documents', 'Aucun document'],
    ];
    for (const [source, french] of expected) {
      expect(uiMessage('fr', source), source).toBe(french);
    }
  });
});
