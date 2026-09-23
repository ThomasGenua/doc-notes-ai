import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { composeCoverPdf, composeInstructionPdf, composeNotePdf, mergePdfs, packetFontFor, planNotePacket, PacketFontError } from './note-pdf.js';

/**
 * The composer produces valid, readable, honest PDFs — honest meaning a
 * draft cannot be mistaken for the signed record, and a character the
 * embedded font cannot render is refused rather than dropped or mangled.
 *
 * A PDF's content stream is compressed binary, so asserting text against the
 * raw bytes would be asserting pdf-lib's compression choices, not this
 * module's — the same reason src/utils/pdfGenerator.ts's own tests exercise
 * buildNoteDocumentSections/buildNoteAttestation (pure data) rather than the
 * jsPDF output. planNotePacket is that split here: every content and
 * watermark decision is checked directly, in plain data, below. The
 * composeXPdf tests that follow are deliberately structural — real fonts,
 * real pdf-lib, real PDFDocument.load() on the output — because a mock of the
 * PDF library would only prove this file's idea of what pdf-lib does.
 */

async function pageCount(bytes: Buffer): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

describe('planNotePacket', () => {
  const base = {
    patientName: 'Margaret Adeyemi',
    chiefComplaint: 'Chest pain',
    diagnosis: 'Atypical chest pain, likely musculoskeletal',
    treatmentPlan: 'Refer to cardiology.',
    notes: 'Subjective:\nThree days of chest pain.\n\nObjective:\nVitals stable.\n\nAssessment:\nAtypical chest pain.\n\nPlan:\nRefer to cardiology.',
    visitDate: new Date('2026-09-20T14:00:00Z'),
    physicianName: 'Dr. Alice Okonkwo',
    addenda: [],
    language: 'en',
  };

  it('parses SOAP headings out of the note body when they are present', () => {
    const plan = planNotePacket({ ...base, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(
      plan.sections.map((s) => s.heading),
      ['Subjective', 'Objective', 'Assessment', 'Plan'],
    );
    assert.equal(plan.sections[0]?.body, 'Three days of chest pain.');
    assert.equal(plan.sections[3]?.body, 'Refer to cardiology.');
  });

  it('falls back to the flat fields when the note has no SOAP headings', () => {
    const plan = planNotePacket({ ...base, notes: 'Just a note, no headings.', signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(
      plan.sections.map((s) => s.heading),
      ['Chief complaint', 'Clinical note', 'Diagnosis', 'Treatment plan'],
    );
    assert.equal(plan.sections[1]?.body, 'Just a note, no headings.');
  });

  it('appends every addendum after the signed text, never folded into a section', () => {
    const plan = planNotePacket({
      ...base,
      signedAt: new Date('2026-09-20T15:00:00Z'),
      addenda: [
        { body: 'Corrected dosage to 10mg.', reason: 'Transcription error', createdAt: new Date('2026-09-21T09:00:00Z') },
        { body: 'Follow-up call placed.', reason: 'Documentation', createdAt: new Date('2026-09-22T09:00:00Z') },
      ],
    });
    const headings = plan.sections.map((s) => s.heading);
    // The four SOAP sections, unchanged, then a framing line, then one
    // heading per addendum — nothing about the signed sections above changed.
    assert.deepEqual(headings.slice(0, 4), ['Subjective', 'Objective', 'Assessment', 'Plan']);
    assert.equal(headings[4], 'Addenda');
    assert.match(plan.sections[4]!.body, /corrected 2 times/);
    assert.match(headings[5]!, /Transcription error/);
    assert.equal(plan.sections[5]?.body, 'Corrected dosage to 10mg.');
    assert.match(headings[6]!, /Documentation/);
    assert.equal(plan.sections[6]?.body, 'Follow-up call placed.');
  });

  it('adds no Addenda section at all when there are none', () => {
    const plan = planNotePacket({ ...base, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.ok(!plan.sections.some((s) => s.heading === 'Addenda'));
  });

  it('marks a signed note as not a draft, with the physician’s attestation', () => {
    const plan = planNotePacket({ ...base, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.equal(plan.isDraft, false);
    assert.equal(plan.attestationLine, 'Electronically signed by Dr. Alice Okonkwo');
    assert.equal(plan.attestationDate, 'September 20, 2026');
  });

  it('marks an unsigned note as a draft — the flag the watermark is drawn from', () => {
    const plan = planNotePacket({ ...base, signedAt: null });
    assert.equal(plan.isDraft, true, 'isDraft must be exactly !signedAt');
    assert.match(plan.attestationLine, /^Unsigned draft/);
  });
});

describe('packetFontFor', () => {
  it('picks by declared language first, then by script in the content', () => {
    assert.equal(packetFontFor('ja', 'hello'), 'JP');
    assert.equal(packetFontFor('zh-Hans', 'hello'), 'SC');
    assert.equal(packetFontFor('en', 'hello'), 'Latin');
    assert.equal(packetFontFor(null, 'こんにちは'), 'JP');
    assert.equal(packetFontFor(null, '你好'), 'SC');
    assert.equal(packetFontFor(null, 'bonjour'), 'Latin');
  });
});

describe('composeNotePdf', () => {
  const base = {
    patientName: 'Margaret Adeyemi',
    chiefComplaint: 'Chest pain',
    diagnosis: 'Atypical chest pain, likely musculoskeletal',
    treatmentPlan: 'Refer to cardiology.',
    notes: 'Subjective:\nThree days of chest pain.\n\nObjective:\nVitals stable.\n\nAssessment:\nAtypical chest pain.\n\nPlan:\nRefer to cardiology.',
    visitDate: new Date('2026-09-20T14:00:00Z'),
    physicianName: 'Dr. Alice Okonkwo',
    addenda: [],
    language: 'en',
  };

  it('produces a valid, loadable PDF for a signed note', async () => {
    const bytes = await composeNotePdf({ ...base, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.ok(bytes.length > 0);
    assert.equal(await pageCount(bytes), 1);
  });

  it('draws a strictly larger document once addenda are added, and a draft is not simply a shorter signed one', async () => {
    // Content correctness (which headings, whose text, isDraft) is
    // planNotePacket's job and is checked directly above. What is left to
    // check on the actual pdf-lib output is that composeNotePdf really does
    // consume that plan rather than a hardcoded shape of its own: more input
    // sections must mean more bytes drawn, and a draft must not happen to
    // collapse to byte-identical output with a signed note of the same text.
    const withAddenda = await composeNotePdf({
      ...base,
      signedAt: new Date('2026-09-20T15:00:00Z'),
      addenda: [{ body: 'Corrected dosage to 10mg.', reason: 'Transcription error', createdAt: new Date('2026-09-21T09:00:00Z') }],
    });
    const withoutAddenda = await composeNotePdf({ ...base, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.ok(withAddenda.length > withoutAddenda.length, 'addenda must add content, not replace it');

    const draft = await composeNotePdf({ ...base, signedAt: null });
    const signed = withoutAddenda;
    assert.equal(await pageCount(draft), 1);
    assert.notDeepEqual(draft, signed);
  });

  it('adds pages rather than truncating a long note', async () => {
    const long = await composeNotePdf({ ...base, signedAt: new Date('2026-09-20T15:00:00Z'), notes: 'Line of clinical text. '.repeat(400) });
    assert.ok((await pageCount(long)) > 1);
  });

  it('refuses a character the embedded font cannot render, rather than dropping it', async () => {
    // Korean and Greek fall outside all three shipped Noto subsets, and
    // packetFontFor picks Latin for them (no ja/zh script match), so this is
    // a genuine mismatch between the font and the content — not a detection
    // gap. Hangul and Greek script, deliberately outside the app's declared
    // language list.
    await assert.rejects(
      composeNotePdf({ ...base, signedAt: new Date(), notes: '안녕하세요', language: 'en' }),
      PacketFontError,
    );
  });
});

describe('composeInstructionPdf', () => {
  it('renders Japanese and Simplified Chinese instructions in their own font', async () => {
    const jp = await composeInstructionPdf({ title: '服薬指示', text: 'これは日本語のテストです。'.repeat(20), language: 'ja' });
    const zh = await composeInstructionPdf({ title: '用药说明', text: '这是中文测试内容。'.repeat(20), language: 'zh-Hans' });
    assert.ok(jp.length > 0);
    assert.ok(zh.length > 0);
    assert.equal(await pageCount(jp), 1);
    assert.equal(await pageCount(zh), 1);
  });
});

describe('composeCoverPdf', () => {
  it('lists what is included and, separately, what is excluded and why', async () => {
    const bytes = await composeCoverPdf({
      patientName: 'Margaret Adeyemi',
      visitDate: new Date('2026-09-20T14:00:00Z'),
      builtAt: new Date('2026-09-22T10:00:00Z'),
      builtBy: 'Dr. Alice Okonkwo',
      included: ['Signed note', '2 addenda'],
      excluded: [{ item: 'Discharge summary', reason: 'not reviewed' }],
      draftIncluded: false,
    });
    assert.ok(bytes.length > 0);
    assert.equal(await pageCount(bytes), 1);
  });

  it('produces a longer document when a draft-inclusion warning is added', async () => {
    const withWarning = await composeCoverPdf({
      patientName: 'X', visitDate: new Date(), builtAt: new Date(), builtBy: 'Dr. X',
      included: ['Draft note'], excluded: [], draftIncluded: true,
    });
    const without = await composeCoverPdf({
      patientName: 'X', visitDate: new Date(), builtAt: new Date(), builtBy: 'Dr. X',
      included: ['Draft note'], excluded: [], draftIncluded: false,
    });
    assert.ok(withWarning.length > without.length);
  });
});

describe('mergePdfs', () => {
  it('concatenates pages from every input, in order', async () => {
    const a = await composeCoverPdf({ patientName: 'A', visitDate: new Date(), builtAt: new Date(), builtBy: 'Dr. X', included: [], excluded: [], draftIncluded: false });
    const b = await composeNotePdf({
      patientName: 'A', chiefComplaint: null, diagnosis: null, treatmentPlan: null,
      notes: 'x'.repeat(3000), visitDate: new Date(), physicianName: 'Dr. X', signedAt: new Date(), addenda: [], language: 'en',
    });
    const aPages = await pageCount(a);
    const bPages = await pageCount(b);
    const merged = await mergePdfs([a, b]);
    assert.equal(await pageCount(merged), aPages + bPages);
  });
});
