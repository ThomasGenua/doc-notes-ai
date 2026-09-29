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

  it('prints a note with no recognisable heading whole, under the chief complaint', () => {
    const plan = planNotePacket({ ...base, notes: 'Just a note, no headings.\nPlan to stretch daily.', signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(
      plan.sections.map((s) => s.heading),
      ['Chief complaint', 'Clinical note'],
    );
    assert.equal(plan.sections[0]?.body, 'Chest pain');
    assert.equal(plan.sections[1]?.body, 'Just a note, no headings.\nPlan to stretch daily.');
  });

  it('does not let "suspects plantar fasciitis" start a Plan and swallow the real one', () => {
    // The old parser matched "Plan" anywhere with an optional colon: "plantar"
    // opened a Plan section ("tar fasciitis ...") and the real plan was lost.
    const notes = 'Subjective:\nHeel pain. Suspects plantar fasciitis.\n\nObjective:\nTender heel.\n\nAssessment:\nPlantar fasciitis, right.\n\nPlan:\nStretching, NSAIDs.';
    const plan = planNotePacket({ ...base, notes, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(plan.sections.map((s) => s.heading), ['Subjective', 'Objective', 'Assessment', 'Plan']);
    assert.equal(plan.sections[0]?.body, 'Heel pain. Suspects plantar fasciitis.');
    assert.equal(plan.sections[2]?.body, 'Plantar fasciitis, right.');
    assert.equal(plan.sections[3]?.body, 'Stretching, NSAIDs.');
  });

  it('does not read a line that merely starts with a heading word as a heading', () => {
    const notes = 'Assessment:\nPlantar fasciitis, right.\nPlan to review in six weeks.\nObjective findings are stable.\n\nPlan:\nStretching.';
    const plan = planNotePacket({ ...base, notes, signedAt: null });
    assert.deepEqual(plan.sections.map((s) => s.heading), ['Assessment', 'Plan']);
    assert.equal(plan.sections[0]?.body, 'Plantar fasciitis, right.\nPlan to review in six weeks.\nObjective findings are stable.');
    assert.equal(plan.sections[1]?.body, 'Stretching.');
  });

  it('keeps a problem-oriented note whole, splitting at the note\'s own stored headings', () => {
    const notes = [
      'Reason for Visit:', 'Diabetes review and a sore heel.', '',
      'Findings:', 'HbA1c 7.1. Heel tender.', '',
      'Problems and Plans:', 'Plantar fasciitis', 'Stretching and a heel cup.', 'Plan: review in six weeks.', '',
      'Follow-up and Safety-netting:', 'Return if the pain spreads.',
    ].join('\n');
    const storedSections = ['Reason for Visit', 'Findings', 'Problems and Plans', 'Follow-up and Safety-netting'].map((heading) => ({ heading, text: 'ai draft' }));
    const plan = planNotePacket({ ...base, notes, storedSections, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(plan.sections.map((s) => s.heading), ['Reason for Visit', 'Findings', 'Problems and Plans', 'Follow-up and Safety-netting']);
    // "Plan:" inside a problem stays with the problem: the stored headings decide what a heading is.
    assert.match(plan.sections[2]!.body, /Plan: review in six weeks\./);
    assert.equal(plan.sections[3]?.body, 'Return if the pain spreads.');
  });

  it('keeps a History / Examination / Impression / Plan note whole', () => {
    const notes = 'History:\nTwo weeks of shoulder pain.\n\nExamination:\nPainful arc.\n\nImpression:\nRotator cuff tendinopathy.\n\nPlan:\nEccentric loading.';
    // At the note's own stored headings, all four are sections.
    const storedSections = ['History', 'Examination', 'Impression', 'Plan'].map((heading) => ({ heading, text: '' }));
    const stored = planNotePacket({ ...base, notes, storedSections, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(stored.sections.map((s) => s.heading), ['History', 'Examination', 'Impression', 'Plan']);
    assert.equal(stored.sections[2]?.body, 'Rotator cuff tendinopathy.');

    // Without them only "Plan" is a built-in heading: the rest prints ahead of it, whole.
    const bare = planNotePacket({ ...base, notes, storedSections: null, signedAt: new Date('2026-09-20T15:00:00Z') });
    assert.deepEqual(bare.sections.map((s) => s.heading), ['Clinical note', 'Plan']);
    assert.match(bare.sections[0]!.body, /Two weeks of shoulder pain\.[\s\S]*Painful arc\.[\s\S]*Rotator cuff tendinopathy\./);
    assert.equal(bare.sections[1]?.body, 'Eccentric loading.');
  });

  it('keeps "Impression:" and "Examination:" lines inside the SOAP section that holds them', () => {
    const notes = 'Subjective:\nCough.\n\nObjective:\nExamination: chest clear.\n\nAssessment:\nImpression: viral URTI.\n\nPlan:\nFluids.';
    const plan = planNotePacket({ ...base, notes, signedAt: null });
    assert.deepEqual(plan.sections.map((s) => s.heading), ['Subjective', 'Objective', 'Assessment', 'Plan']);
    assert.equal(plan.sections[1]?.body, 'Examination: chest clear.');
    assert.equal(plan.sections[2]?.body, 'Impression: viral URTI.');
  });

  it('keeps text before the first heading', () => {
    const plan = planNotePacket({ ...base, notes: 'Seen with her daughter.\n\nSubjective:\nCough.', signedAt: null });
    assert.deepEqual(plan.sections.map((s) => s.heading), ['Clinical note', 'Subjective']);
    assert.equal(plan.sections[0]?.body, 'Seen with her daughter.');
  });

  it('reads Windows line endings', () => {
    const notes = 'Subjective:\r\nCough.\r\n\r\nPlan:\r\nFluids.';
    const plan = planNotePacket({ ...base, notes, signedAt: null });
    assert.deepEqual(plan.sections.map((s) => [s.heading, s.body]), [['Subjective', 'Cough.'], ['Plan', 'Fluids.']]);
  });

  it('never loses a word of the note, whatever its structure', () => {
    const fixtures = [
      base.notes,
      'Subjective:\nSuspects plantar fasciitis.\nPlan:\nStretching. Plan to review.\nAssessment:\nPlantar fasciitis.',
      'Reason for Visit:\nSore heel.\nProblems and Plans:\nPlantar fasciitis\nPlan: stretch.\nFollow-up and Safety-netting:\nReturn if worse.',
      'History:\nPain.\nExamination:\nTender.\nImpression:\nTendinopathy.\nPlan:\nLoading.',
      'Free text. Plan: to be decided.\nAssessment of the plan follows.',
      'Seen early.\nSubjective:\nCough.',
      'Subjective:\r\nCough.\r\nPlan\r\nFluids.',
    ];
    for (const notes of fixtures) {
      const plan = planNotePacket({ ...base, notes, signedAt: null });
      const printed = plan.sections.map((s) => `${s.heading}\n${s.body}`).join('\n');
      for (const word of notes.split(/\s+/).filter(Boolean)) {
        // A heading token ("Plan:" at the start of a line) is printed as the section heading, without its colon.
        const bare = word.replace(/:$/, '');
        if (printed.includes(word) || (word !== bare && printed.includes(bare))) continue;
        assert.fail(`"${word}" from ${JSON.stringify(notes.slice(0, 50))} is missing from the printed sections`);
      }
    }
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
      patientName: 'A', chiefComplaint: null,
      notes: 'x'.repeat(3000), visitDate: new Date(), physicianName: 'Dr. X', signedAt: new Date(), addenda: [], language: 'en',
    });
    const aPages = await pageCount(a);
    const bPages = await pageCount(b);
    const merged = await mergePdfs([a, b]);
    assert.equal(await pageCount(merged), aPages + bPages);
  });
});
