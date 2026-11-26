/**
 * The filler, against blanks generated in this file.
 *
 * Every PDF here is built with pdf-lib — no government blank is downloaded,
 * committed or embedded, and every field name is synthetic. The encrypted cases
 * need `qpdf` to encrypt the generated blank; when it is absent those cases are
 * skipped with the reason, following the pattern this repository already uses
 * for `pdftotext`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  approvedAnswers,
  decryptBlank,
  fillPdfForm,
  MAX_FORM_FIELDS,
  PdfFillError,
} from './pdf-fill.js';
import {
  answersForBlank,
  assertMappingsAreUnambiguous,
  OFFICIAL_FORMS,
  officialForm,
} from './official-forms.js';

/** Builds a blank with `fieldCount` text fields spread over enough pages. */
async function syntheticBlank(fieldCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const perPage = 24;
  const pages = Math.max(1, Math.ceil(fieldCount / perPage));
  let created = 0;
  for (let pageIndex = 0; pageIndex < pages; pageIndex++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Synthetic blank, page ${pageIndex + 1}`, { x: 40, y: 760, size: 10, font });
    for (let row = 0; row < perPage && created < fieldCount; row++, created++) {
      doc
        .getForm()
        .createTextField(`synthetic_field_${created}`)
        .addToPage(page, { x: 200, y: 730 - row * 28, width: 260, height: 18 });
    }
  }
  return Buffer.from(await doc.save());
}

function answersFor(fieldCount: number): Record<string, string> {
  const answers: Record<string, string> = {};
  for (let i = 0; i < fieldCount; i++) answers[`synthetic_field_${i}`] = `value ${i}`;
  return answers;
}

const run = (args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile('qpdf', args, { timeout: 30_000, windowsHide: true }, (error) =>
      error ? reject(error) : resolve(),
    );
  });

const qpdfAvailable = await (async () => {
  try {
    await run(['--version']);
    return true;
  } catch {
    return false;
  }
})();

const needsQpdf = qpdfAvailable
  ? {}
  : {
      skip:
        'qpdf is not installed, so an encrypted blank cannot be generated here. ' +
        'The four encrypted cases (120 fields, wrong password, password required, ' +
        'owner-password-only) did not run.',
    };

const USER_PASSWORD = 'clinic-blank-password';

/** Encrypts a generated blank with qpdf: --encrypt user owner 256 -- in out. */
async function encrypted(blank: Buffer, userPassword = USER_PASSWORD): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'gptdoc-pdf-fill-test-'));
  try {
    const input = join(folder, 'plain.pdf');
    const output = join(folder, 'encrypted.pdf');
    await writeFile(input, blank);
    await run(['--encrypt', userPassword, 'owner-password', '256', '--', input, output]);
    return await readFile(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

describe('an encrypted blank with more fields than the old cap', () => {
  // Individual `it`s rather than a skipped suite: a suite-level skip is visible
  // in the TAP stream but the runner's summary counts zero skipped tests, and a
  // summary that says nothing was skipped is the wrong thing to report.
  it('fills all 120 fields, preserves both pages, and returns an unencrypted file', needsQpdf, async () => {
    const plain = await syntheticBlank(120);
    const blank = await encrypted(plain);
    const answers = answersFor(120);

    const filled = await fillPdfForm({ blank, password: USER_PASSWORD, answers });

    assert.equal(filled.decrypted, true);
    assert.equal(filled.filledFields.length, 120);
    assert.equal(filled.pageCount, 5);
    assert.notEqual(filled.blankSha256, filled.outputSha256);

    // Reopening without a password proves the output is no longer encrypted.
    const reopened = await PDFDocument.load(filled.bytes);
    assert.equal(reopened.getPageCount(), 5);
    const form = reopened.getForm();
    assert.equal(form.getFields().length, 120);
    assert.equal(form.getTextField('synthetic_field_0').getText(), 'value 0');
    assert.equal(form.getTextField('synthetic_field_119').getText(), 'value 119');
    // Every field, not just the first and last.
    for (let i = 0; i < 120; i++) {
      assert.equal(form.getTextField(`synthetic_field_${i}`).getText(), `value ${i}`);
    }
  });

  it('refuses the wrong password and names nothing from the request', needsQpdf, async () => {
    const blank = await encrypted(await syntheticBlank(3));
    await assert.rejects(
      () => fillPdfForm({ blank, password: 'not-the-password', answers: {} }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.code, 'wrong-password');
        assert.equal(error.status, 422);
        assert.doesNotMatch(error.message, /not-the-password/);
        return true;
      },
    );
  });

  it('requires a password when the blank really has a user password', needsQpdf, async () => {
    const blank = await encrypted(await syntheticBlank(2));
    await assert.rejects(
      () => fillPdfForm({ blank, answers: {} }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.code, 'encrypted-password-required');
        return true;
      },
    );
  });

  it('fills an owner-password-only blank without asking for a password', needsQpdf, async () => {
    // The common case for a government form: it opens in any viewer and only
    // restricts editing. Refusing it for want of a password nobody has would
    // make the route unusable for exactly the form it was built for.
    const blank = await encrypted(await syntheticBlank(2), '');
    const filled = await fillPdfForm({
      blank,
      answers: { synthetic_field_0: 'no password needed' },
    });
    assert.equal(filled.decrypted, true);
    const reopened = await PDFDocument.load(filled.bytes);
    assert.equal(reopened.getForm().getTextField('synthetic_field_0').getText(), 'no password needed');
  });
});

describe('the field cap', () => {
  it('fills more than the old 100-field limit', async () => {
    // Unencrypted, so this runs without qpdf: the cap is what is under test.
    const blank = await syntheticBlank(150);
    const filled = await fillPdfForm({ blank, answers: answersFor(150) });
    assert.equal(filled.filledFields.length, 150);
    assert.equal(filled.decrypted, false);
  });

  it(`refuses ${MAX_FORM_FIELDS + 1} fields and names the count`, async () => {
    const blank = await syntheticBlank(MAX_FORM_FIELDS + 1);
    await assert.rejects(
      () => fillPdfForm({ blank, answers: {} }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.code, 'too-many-fields');
        assert.match(error.message, new RegExp(String(MAX_FORM_FIELDS + 1)));
        assert.match(error.message, new RegExp(String(MAX_FORM_FIELDS)));
        return true;
      },
    );
  });
});

describe('unknown field names', () => {
  it('refuses an answer the blank has no field for, rather than dropping it', async () => {
    const blank = await syntheticBlank(2);
    await assert.rejects(
      () =>
        fillPdfForm({
          blank,
          answers: { synthetic_field_0: 'kept', invented_field: 'dropped?' },
        }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.code, 'unknown-field');
        assert.match(error.message, /invented_field/);
        return true;
      },
    );
  });

  it('refuses a PDF with no form fields at all', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const blank = Buffer.from(await doc.save());
    await assert.rejects(
      () => fillPdfForm({ blank, answers: {} }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.code, 'no-fields');
        return true;
      },
    );
  });
});

describe('page count', () => {
  it('keeps every page of the blank', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
      const page = doc.addPage([612, 792]);
      page.drawText(`Synthetic page ${pageIndex + 1}`, { x: 40, y: 760, size: 10, font });
      doc
        .getForm()
        .createTextField(`synthetic_field_${pageIndex}`)
        .addToPage(page, { x: 200, y: 700, width: 260, height: 18 });
    }
    const blank = Buffer.from(await doc.save());
    const filled = await fillPdfForm({
      blank,
      answers: { synthetic_field_0: 'a', synthetic_field_1: 'b', synthetic_field_2: 'c' },
    });
    assert.equal(filled.pageCount, 3);
    const reopened = await PDFDocument.load(filled.bytes);
    assert.equal(reopened.getPageCount(), 3);
  });
});

describe('decryption availability', () => {
  it('returns a typed unsupported refusal when qpdf is missing, not a broken file', async () => {
    const missing = Object.assign(new Error('spawn qpdf ENOENT'), { code: 'ENOENT' });
    await assert.rejects(
      () =>
        decryptBlank(Buffer.from('%PDF-1.7 synthetic'), USER_PASSWORD, () =>
          Promise.reject(missing),
        ),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.status, 503);
        assert.equal(error.unsupported, 'decryption-unavailable');
        return true;
      },
    );
  });

  it('classifies a bad password from qpdf’s own error text', async () => {
    const badPassword = Object.assign(new Error('qpdf: invalid password'), { code: '2' });
    await assert.rejects(
      () =>
        decryptBlank(Buffer.from('%PDF-1.7 synthetic'), USER_PASSWORD, () =>
          Promise.reject(badPassword),
        ),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.code, 'wrong-password');
        return true;
      },
    );
  });
});

describe('only approved answers reach a blank', () => {
  const approved = {
    status: 'approved',
    approvedAt: new Date('2026-11-01T12:00:00Z'),
  };

  it('blocks an unapproved draft with a 409', () => {
    assert.throws(
      () =>
        approvedAnswers({
          status: 'draft',
          approvedAt: null,
          answers: { a: { state: 'accepted', value: 'x', approvedAt: '2026-11-01T12:00:00Z' } },
        }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.status, 409);
        assert.equal(error.code, 'draft-not-approved');
        return true;
      },
    );
  });

  it('blocks an answered field that lost its approval stamp', () => {
    assert.throws(
      () =>
        approvedAnswers({
          ...approved,
          answers: { a: { state: 'edited', value: 'x', approvedAt: null } },
        }),
      (error: unknown) => {
        assert.ok(error instanceof PdfFillError);
        assert.equal(error.status, 409);
        return true;
      },
    );
  });

  it('takes accepted, edited and clinician answers, and leaves the rest blank', () => {
    const answers = approvedAnswers({
      ...approved,
      answers: {
        accepted: { state: 'accepted', value: 'one', approvedAt: '2026-11-01T12:00:00Z' },
        edited: { state: 'edited', value: 'two', approvedAt: '2026-11-01T12:00:00Z' },
        clinician: { state: 'clinician', value: 'three', approvedAt: '2026-11-01T12:00:00Z' },
        suggested: { state: 'suggested', value: 'unreviewed', approvedAt: null },
        conflict: { state: 'conflict', value: 'disputed', approvedAt: null },
        rejected: { state: 'rejected', value: '', approvedAt: null },
        'needs-info': { state: 'needs-info', value: '', approvedAt: null },
      },
    });
    assert.deepEqual(answers, { accepted: 'one', edited: 'two', clinician: 'three' });
  });
});

describe('the official form registry', () => {
  it('has the seven entries, all unverified and none redistributed', () => {
    const ids = OFFICIAL_FORMS.map((form) => form.id).sort();
    assert.deepEqual(ids, [
      'cpp-disability',
      'cra-t2201',
      'mto-medical-condition-report',
      'ocf-18',
      'ocf-23',
      'on-4422-84',
      'wsib-form-8',
    ]);
    for (const form of OFFICIAL_FORMS) {
      assert.equal(form.verified, false, form.id);
      assert.equal(form.redistributed, false, form.id);
      assert.equal(typeof form.notes, 'string', form.id);
      assert.ok(form.notes.length > 0, form.id);
      // The registry holds a mapping, never a document.
      assert.equal(Object.hasOwn(form, 'bytes'), false, form.id);
      assert.equal(Object.hasOwn(form, 'pdfBase64'), false, form.id);
    }
    assert.equal(officialForm('on-4422-84')?.canonicalFieldCount, 109);
    assert.equal(officialForm('no-such-form'), null);
  });

  it('rejects two mapping rows claiming the same canonical field at load', () => {
    assert.throws(
      () =>
        assertMappingsAreUnambiguous([
          {
            ...OFFICIAL_FORMS[0]!,
            mapping: [
              { canadianField: 'date_of_birth', canonicalName: 'dob' },
              { canadianField: 'health_number', canonicalName: 'dob' },
            ],
          },
        ]),
      /two mapping rows claim the canonical field dob/,
    );
  });

  it('places a mapped answer on the canonical name, and passes unmapped ones through', () => {
    const { canonical, unmapped } = answersForBlank(
      {
        id: 'synthetic',
        mapping: [
          { canadianField: 'Date of birth', canonicalName: 'synthetic_dob' },
          {
            canadianField: 'sex',
            canonicalName: 'synthetic_sex',
            transform: (value) => value.toUpperCase(),
          },
        ],
      },
      [
        { id: 'dob_field', label: 'Date of birth' },
        { id: 'sex', label: 'Sex' },
      ],
      { dob_field: '1980-01-02', sex: 'f', already_canonical: 'unchanged' },
    );
    assert.deepEqual(canonical, {
      synthetic_dob: '1980-01-02',
      synthetic_sex: 'F',
      already_canonical: 'unchanged',
    });
    assert.deepEqual(unmapped, ['already_canonical']);
  });
});
