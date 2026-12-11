import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { formatAiResult } from '../ai/results.js';
import { AI_FUNCTIONS } from '../ai/registry.js';
import { diagnosticRows, feeRows, sources } from './data.js';
import { CARE_SETTINGS, inferCareSetting, type CareSetting } from './settings.js';
import { withCodingReference } from '../ai/coding-reference.js';
import { TYPED_NOTE_FUNCTIONS } from '../ai/registry.js';
import { physicianCode, searchOhip } from './catalog.js';
import { diagnosisHeading } from './note-label.js';

describe('versioned Ministry reference', () => {
  it('records editions, verified source metadata and a source page for every row', () => {
    for (const source of Object.values(sources)) {
      assert.ok(new URL(source.url).hostname.endsWith('ontario.ca'));
      assert.ok(source.title);
      assert.match(source.sha256, /^[a-f0-9]{64}$/);
    }
    assert.equal(sources.fee.effective, '2026-07-01');
    assert.equal(sources.master.effective, '2026-11-01');
    assert.equal(sources.diagnostic.published, '2026-03-13');
    assert.equal(sources.diagnostic.effective, null);
    for (const [rows, re] of [[diagnosticRows, /^\d{3}$/], [feeRows, /^[A-Z]\d{3}$/]] as const) {
      assert.ok(rows.length > 500);
      for (const [code, description, page] of rows) {
        assert.match(code, re);
        assert.ok(description.trim() && page > 0);
      }
    }
    assert.equal(new Set(feeRows.map(([code]) => code)).size, feeRows.length);
  });
  it('preserves leading zeros, alternate physician descriptors and physiotherapy scope', () => {
    assert.match(physicianCode('diagnostic', '002')!.description, /typhoid/i);
    assert.equal(physicianCode('diagnostic', '2'), undefined);
    assert.match(physicianCode('diagnostic', '780')!.description, /ataxia/i);
    assert.match(physicianCode('diagnostic', '780')!.description, /convulsions/i);
    assert.match(physicianCode('diagnostic', '072')!.description, /mumps/i);
    assert.ok(searchOhip('diagnostic', 'physiotherapy gait').some(row => row.code === '072'));
    assert.equal(physicianCode('diagnostic', '903'), undefined);
    assert.ok(searchOhip('fee', 'well baby').some(row => row.code === 'A007'));
  });
});

describe('physician-confirmed coding suggestions', () => {
  const log = { warn: mock.fn((_fields: object, _event: string) => {}) };
  const render = (name: string, data: unknown) => formatAiResult(AI_FUNCTIONS[name]!, { content: JSON.stringify(data) }, log);
  it('drops unknown and wrong-system codes, replaces descriptors and logs only the count', () => {
    const result = render('ai-coding-suggestions', {
      ohip_diagnostic_codes: [{ code: '002', description: 'invented descriptor' }, { code: 'A007' }],
      ohip_fee_codes: [{ code: 'a007' }, { code: 'UNKNOWN-SYNTHETIC' }],
    }) as { ohip_diagnostic_codes: { description: string }[]; ohip_fee_codes: { code: string; description: string }[] };
    assert.deepEqual(result.ohip_diagnostic_codes.map(c => c.description), [physicianCode('diagnostic', '002')!.description]);
    assert.deepEqual(result.ohip_fee_codes.map(c => c.code), ['A007']);
    assert.match(result.ohip_fee_codes[0]!.description, /Intermediate assessment/);
    assert.deepEqual(log.warn.mock.calls.at(-1)?.arguments, [{ count: 2 }, 'ai_unknown_ohip_codes_dropped']);
  });
  it('limits fee references and returned fees to the selected setting, including the office default', () => {
    const spec = AI_FUNCTIONS['ai-coding-suggestions']!;
    const fees = { office: 'A007', inpatient: 'C473', emergency: 'H055', home: 'A900', virtual: 'A101' };
    for (const setting of Object.keys(fees) as CareSetting[]) {
      const request = { noteText: 'Synthetic medical specific assessment for respiratory disease; consultation', setting };
      const prompt = spec.buildUserMessage(request);
      assert.ok(String(prompt).includes(CARE_SETTINGS[setting]));
      if (setting === 'office') assert.doesNotMatch(withCodingReference(spec, prompt, setting), /C473\b/);
      const raw = { ohip_diagnostic_codes: ['002'], ohip_fee_codes: [
        ...Object.values(fees), 'NOT-A-CODE', 'G001', 'C193', // No location for the lab or admission status for this hospital assessment.
      ] };
      const result = formatAiResult(spec, { content: JSON.stringify(raw) }, log, { setting }) as {
        ohip_diagnostic_codes: { code: string }[]; ohip_fee_codes: { code: string }[];
      };
      assert.deepEqual(result.ohip_fee_codes.map(row => row.code), [fees[setting]]);
      assert.deepEqual(result.ohip_diagnostic_codes.map(row => row.code), ['002']);
    }
    assert.match(String(spec.buildUserMessage({})), /Setting: Office \/ clinic/);
    assert.ok(spec.validate!({ setting: 'unrecognized' }));
    assert.equal(inferCareSetting('Productive cough. Plan: go to the emergency department if worse.'), 'office');
    assert.equal(inferCareSetting('Subjective:\nSeen in the emergency department today.'), 'emergency');
    assert.equal(inferCareSetting('ED visit 3 days ago. Office follow-up today.'), 'office');
    assert.equal(inferCareSetting('Hospital day 2. Cough persists.'), 'inpatient');
    assert.equal(inferCareSetting('Setting: Home visit'), 'home');
    assert.equal(inferCareSetting('Telephone visit for follow-up'), 'virtual');
  });

  it('accepts an optional short complaint without letting a malformed title lose the SOAP draft', () => {
    const spec = TYPED_NOTE_FUNCTIONS['regenerate-soap-from-transcript']!;
    const fields = { subjective: 'Productive cough', objective: '', assessment: '', plan: '', ohip_diagnostic_codes: [] };
    for (const value of [null, {}, 'Not documented', 'two\nlines', 'bad\u0000title', 'X'.repeat(61), '<title>']) {
      const result = formatAiResult(spec, { content: JSON.stringify({ ...fields, chief_complaint: value }) }, log) as { content: string; chiefComplaint?: string };
      assert.equal(result.chiefComplaint, undefined);
      assert.match(result.content, /Subjective:\nProductive cough/);
    }
    const title = 'Productive cough and fever, 3 days';
    for (const value of [title, 'Cough '.repeat(20).trim()]) {
      const result = formatAiResult(spec, { content: JSON.stringify({ ...fields, chief_complaint: value }) }, log) as { chiefComplaint: string };
      assert.equal(result.chiefComplaint, value === title ? title : 'Cough '.repeat(10).trim());
    }
  });

  it('renders only verified diagnostic suggestions inside Assessment for every SOAP writer', () => {
    for (const name of ['voice-to-note', 'regenerate-soap-from-transcript', 'refine-note']) {
      const result = render(name, { subjective: 'Synthetic', objective: 'BP 120/80', assessment: 'Synthetic assessment', plan: 'Review',
        ohip_diagnostic_codes: ['002', 'NOT-A-CODE'] }) as { content: string };
      assert.match(result.content, /Assessment:\nSynthetic assessment\nSuggested OHIP diagnostic codes \(physician to confirm\):\n002 — .*?\n\nPlan:/s);
      assert.doesNotMatch(result.content, /NOT-A-CODE/);
      assert.match(result.content, /BP 120\/80/);
    }
  });
  it('keeps extracted source text and filters fabricated OCR/documentation code fields', () => {
    assert.deepEqual(render('ocr-chart-import', { raw_text: 'Synthetic source', problems: [
      { description: 'one', ohip_diagnostic_code: 'ZZZ' }, { description: 'two', ohip_diagnostic_code: '002' },
    ] }), { raw_text: 'Synthetic source', problems: [{ description: 'one' }, { description: 'two', ohip_diagnostic_code: '002' }] });
    const result = render('clinical-documentation', { suggestions: [{ type: 'coding', ohip_diagnostic_code: 'ZZZ' }] }) as { suggestions: unknown[] };
    assert.deepEqual(result.suggestions, []);
  });
  it('removes misplaced code-list rows while preserving clinical measurements', () => {
    const result = render('voice-to-note', { subjective: 'Synthetic', objective: '120-130 mmHg\nDose 100 mg', assessment: 'Clinical impression\n903 — retired code\nOHIP 99999', plan: 'Review', ohip_diagnostic_codes: [] }) as { content: string };
    assert.match(result.content, /120-130 mmHg\nDose 100 mg/);
    assert.match(result.content, /Clinical impression/);
    assert.doesNotMatch(result.content, /903|99999|retired code/);
    assert.deepEqual(log.warn.mock.calls.at(-1)?.arguments, [{ count: 2 }, 'ai_unknown_ohip_codes_dropped']);
  });
  it('never falls back to unchecked raw output for a coding feature', () => {
    assert.throws(() => formatAiResult(AI_FUNCTIONS['voice-to-note']!, { content: 'OHIP: Z999' }, log));
    assert.throws(() => render('voice-to-note', { subjective: 'Synthetic', objective: 'Synthetic', assessment: { unexpected: 'synthetic' }, plan: 'Review', ohip_diagnostic_codes: [] }));
  });
  it('labels previously saved diagnosis text without converting its identifiers', () => {
    assert.equal(diagnosisHeading('I10 hypertension'), 'Diagnosis (ICD-10)');
    assert.equal(diagnosisHeading('Synthetic assessment (E11.9)'), 'Diagnosis (ICD-10)');
    assert.equal(diagnosisHeading('Synthetic clinical impression'), 'Diagnosis');
    assert.equal(diagnosisHeading('Suggested OHIP diagnostic codes (physician to confirm):\n002 — fixture'), 'Diagnosis (OHIP diagnostic codes)');
  });
});
