/**
 * Fill a blank a clinic supplied, without shipping the blank.
 *
 * The mechanism, in order:
 *
 *   1. Recognise an encrypted blank and decrypt it with `qpdf --decrypt`. An
 *      owner-password-only blank opens with no password, as it does in a
 *      viewer; a blank with a real user password is refused until the clinic
 *      supplies it. The password belongs to the request; it is not stored,
 *      logged, or written anywhere but the child process argument list.
 *   2. Fill only the field names the blank actually has. An answer naming a
 *      field that is not there is refused — writing it somewhere plausible is
 *      how an answer ends up in the wrong box on a government form.
 *   3. Keep every page and every non-form content stream. pdf-lib edits the
 *      AcroForm and appends widgets; it does not rewrite page content. The page
 *      count is asserted against the input, before and after saving.
 *   4. Flatten only when the caller asks. A flattened file can no longer be
 *      corrected, so it is not the default.
 *
 * What this module deliberately does not do: fetch a government blank, ship one,
 * claim a form is qualified, or decide that a form is filled correctly. The
 * answers come from an approved draft (routes.ts) and the layout is reviewed by
 * a person (docs/form-drafting.md).
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
} from 'pdf-lib';
import { nativeEnvironment } from '../documents/extract.js';

/** The old cap was 100 mapped fields; 4422-84 alone needs 109. */
export const MAX_FORM_FIELDS = 400;
/** Matches the clinic blank-template limit; an upload is not the place to raise it. */
export const MAX_FORM_BYTES = 3 * 1024 * 1024;
export const QPDF_TIMEOUT_MS = 30_000;

export type PdfFillCode =
  | 'invalid-pdf'
  | 'encrypted-password-required'
  | 'wrong-password'
  | 'decryption-unavailable'
  | 'no-fields'
  | 'too-many-fields'
  | 'unknown-field'
  | 'unsupported-field'
  | 'unencodable-text'
  | 'page-count-changed'
  | 'verification-failed'
  | 'draft-not-approved';

export class PdfFillError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: PdfFillCode,
    /**
     * Set only for `decryption-unavailable`. The caller reports "this server
     * cannot do that" rather than producing an unreadable file.
     */
    readonly unsupported: 'decryption-unavailable' | null = null,
  ) {
    super(message);
    this.name = 'PdfFillError';
  }
}

/**
 * Injected in tests, and the seam that keeps the qpdf spawn out of the unit
 * tests that do not need a binary. A runner throws; it never returns a path.
 */
export type QpdfDecrypt = (options: {
  input: string;
  output: string;
  password: string;
}) => Promise<void>;

const runQpdf: QpdfDecrypt = (options) =>
  new Promise((resolve, reject) => {
    execFile(
      'qpdf',
      // Documented qpdf CLI: --password=... --decrypt <in> <out>. The password
      // is on the argument list because that is the only form qpdf accepts.
      [`--password=${options.password}`, '--decrypt', options.input, options.output],
      {
        encoding: 'utf8',
        timeout: QPDF_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        // No shell, and only the environment a native decoder needs: an
        // inherited database URL or API key has no business in this process.
        shell: false,
        windowsHide: true,
        env: nativeEnvironment(process.env),
        maxBuffer: 1024 * 1024,
      },
      (error, _stdout, stderr) => {
        if (!error) return resolve();
        const code = (error as NodeJS.ErrnoException).code;
        // A missing or non-executable qpdf is a deployment gap, not a bad
        // request — it must not read as "the password was wrong".
        if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
          const unavailable = new Error('qpdf is not available') as NodeJS.ErrnoException;
          unavailable.code = code;
          return reject(unavailable);
        }
        const detail = new Error(String(stderr || error.message));
        (detail as NodeJS.ErrnoException).code = String(code);
        return reject(detail);
      },
    );
  });

export interface PdfFillInput {
  /** The clinic's own blank. Never a file this repository shipped. */
  blank: Buffer;
  /** Used for this request only. Never persisted. */
  password?: string | null;
  /** Canonical field name → approved value. Keys not on the blank are refused. */
  answers: Readonly<Record<string, string>>;
  /** Only when the route explicitly asks; a flattened file cannot be edited. */
  flatten?: boolean;
  /** Test seam. Defaults to spawning qpdf. */
  decrypt?: QpdfDecrypt;
}

export interface PdfFillResult {
  bytes: Buffer;
  pageCount: number;
  decrypted: boolean;
  filledFields: string[];
  /** SHA-256 of the uploaded blank, exactly as received (still encrypted). */
  blankSha256: string;
  /** SHA-256 of the returned bytes. */
  outputSha256: string;
  flattened: boolean;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isPdf(bytes: Buffer): boolean {
  return bytes.length > 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-';
}

/** Decrypt in a private temp directory, always removed, success or failure. */
export async function decryptBlank(
  blank: Buffer,
  password: string,
  decrypt: QpdfDecrypt,
): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'gptdoc-pdf-fill-'));
  try {
    const input = join(folder, 'blank.pdf');
    const output = join(folder, 'decrypted.pdf');
    await writeFile(input, blank, { mode: 0o600 });
    try {
      await decrypt({ input, output, password });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
        throw new PdfFillError(
          503,
          'PDF decryption is unavailable on this server. The blank was not altered; contact support.',
          'decryption-unavailable',
          'decryption-unavailable',
        );
      }
      if (code === 'ETIMEDOUT') {
        throw new PdfFillError(
          504,
          'Decrypting the blank timed out. The blank was not altered.',
          'wrong-password',
        );
      }
      // qpdf reports a bad password as an error whose text names it. Everything
      // else (a damaged file, an unsupported scheme) is also refused, because
      // both produce a file we cannot fill honestly.
      const message = String((error as Error)?.message ?? '');
      const badPassword = /password/i.test(message);
      throw new PdfFillError(
        422,
        badPassword
          ? 'The blank could not be decrypted with that password. Nothing was written.'
          : 'The blank could not be decrypted. It may be damaged or use an unsupported encryption scheme.',
        badPassword ? 'wrong-password' : 'invalid-pdf',
      );
    }
    return await readFile(output);
  } finally {
    // The decrypted copy is a patient-form blank with form fields; leaving it in
    // a temp directory after a failed request is not acceptable.
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Whether the bytes themselves declare encryption.
 *
 * A PDF marks encryption with an /Encrypt entry in its trailer, which is not
 * compressed, so the marker is visible in the file as it arrived. This is the
 * check that does not depend on the library's type identity: pdf-lib ships both
 * a CommonJS and an ESM build, an error thrown by one is not an 'instanceof'
 * the class exported by the other, and while the code only matched the class an
 * encrypted blank was refused as "not a readable PDF" and never reached qpdf.
 * A false positive costs one unnecessary qpdf pass, which succeeds and returns
 * an unchanged copy; a false negative refuses a blank the clinic can use.
 */
function hasEncryptDictionary(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .toString('latin1')
    .includes('/Encrypt');
}

async function loadDocument(bytes: Buffer): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (hasEncryptDictionary(bytes)) {
      // Caller decides; an encrypted blank is not a malformed file.
      throw error;
    }
    throw new PdfFillError(422, 'This file is not a readable PDF. Nothing was written.', 'invalid-pdf');
  }
}

/**
 * Fills the blank and returns the bytes.
 *
 * Every refusal is typed. A caller that receives an error has no partial file,
 * and no temp file remains on disk.
 */
export async function fillPdfForm(input: PdfFillInput): Promise<PdfFillResult> {
  const blank = input.blank;
  if (!isPdf(blank)) {
    throw new PdfFillError(400, 'Upload the blank as a PDF file.', 'invalid-pdf');
  }
  if (blank.length > MAX_FORM_BYTES) {
    throw new PdfFillError(
      413,
      `The blank is larger than ${Math.floor(MAX_FORM_BYTES / (1024 * 1024))} MB.`,
      'invalid-pdf',
    );
  }

  let decrypted = false;
  let working = blank;
  let doc: PDFDocument;
  try {
    doc = await loadDocument(working);
  } catch (error) {
    // Structure, not class identity: pdf-lib ships a CJS and an ESM build, so an
    // error crossing that boundary fails instanceof against the other build's
    // class. The trailer carries the answer and does not depend on which build
    // threw it.
    if (!hasEncryptDictionary(blank)) throw error;
    if (input.password) {
      working = await decryptBlank(blank, input.password, input.decrypt ?? runQpdf);
    } else {
      // Owner-password-only blanks are the common case for government forms:
      // they open in any viewer and only restrict editing, so qpdf can open
      // them with no password at all. Trying that first is what a viewer does,
      // and it means a clinician is not asked for a password that does not
      // exist. A blank that really has a user password fails here and is asked
      // for one below.
      try {
        working = await decryptBlank(blank, '', input.decrypt ?? runQpdf);
      } catch (attempt) {
        if (attempt instanceof PdfFillError && attempt.code === 'wrong-password') {
          throw new PdfFillError(
            422,
            'This blank is encrypted. Supply the password that opens the clinic’s copy; it is used for this request and not stored.',
            'encrypted-password-required',
          );
        }
        throw attempt;
      }
    }
    decrypted = true;
    try {
      doc = await loadDocument(working);
    } catch {
      // qpdf exited 0 but the result is still unreadable: never hand back a
      // half-open file.
      throw new PdfFillError(
        422,
        'The blank could not be opened after decryption. Nothing was written.',
        'invalid-pdf',
      );
    }
  }

  const pageCount = doc.getPageCount();
  if (pageCount < 1) {
    throw new PdfFillError(422, 'The blank has no pages.', 'invalid-pdf');
  }

  const form = doc.getForm();
  const fields = form.getFields();
  if (fields.length === 0) {
    throw new PdfFillError(
      422,
      'This PDF has no form fields. Use the clinic’s fillable blank, not a scan or a print-only copy.',
      'no-fields',
    );
  }
  if (fields.length > MAX_FORM_FIELDS) {
    throw new PdfFillError(
      422,
      `This blank has ${fields.length} form fields; the limit is ${MAX_FORM_FIELDS}. Nothing was written.`,
      'too-many-fields',
    );
  }

  const byName = new Map(fields.map((field) => [field.getName(), field]));
  const totalCharacters = Object.values(input.answers).reduce((sum, value) => sum + (value ?? '').length, 0);
  if (totalCharacters > 50_000) {
    throw new PdfFillError(413, 'The answers are too long for one form.', 'unsupported-field');
  }
  const unknown = Object.keys(input.answers).filter((name) => !byName.has(name));
  if (unknown.length > 0) {
    // The name is a canonical field name from the clinic's own blank, not
    // clinical content. Naming it is what lets them fix the mapping.
    throw new PdfFillError(
      422,
      `The blank has no field named ${unknown
        .slice(0, 5)
        .map((name) => `"${name}"`)
        .join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}. Nothing was written.`,
      'unknown-field',
    );
  }

  for (const [name, raw] of Object.entries(input.answers)) {
    const field = byName.get(name)!;
    const value = raw ?? '';
    if (field instanceof PDFTextField) {
      // A max length is the form's own instruction about what fits there.
      const max = field.getMaxLength();
      if (max !== undefined && value.length > max) {
        throw new PdfFillError(
          422,
          `The answer for "${name}" is longer than the field allows (${max} characters).`,
          'unsupported-field',
        );
      }
      field.setText(value);
    } else if (field instanceof PDFCheckBox) {
      if (value !== '' && value !== 'true' && value !== 'false') {
        throw new PdfFillError(
          422,
          `Use true or false for the checkbox "${name}".`,
          'unsupported-field',
        );
      }
      if (value === 'true') field.check();
      else field.uncheck();
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      if (value === '') field.clear();
      else if (!field.getOptions().includes(value)) {
        throw new PdfFillError(
          422,
          `"${value}" is not one of the listed options for "${name}".`,
          'unsupported-field',
        );
      } else field.select(value);
    } else if (field instanceof PDFRadioGroup) {
      if (value === '') field.clear();
      else if (!field.getOptions().includes(value)) {
        throw new PdfFillError(
          422,
          `"${value}" is not one of the listed options for "${name}".`,
          'unsupported-field',
        );
      } else field.select(value);
    } else if (field instanceof PDFSignature) {
      throw new PdfFillError(
        422,
        `"${name}" is a signature field. Signatures are not filled, altered or flattened by this route.`,
        'unsupported-field',
      );
    } else {
      throw new PdfFillError(
        422,
        `"${name}" is a field type this route does not fill.`,
        'unsupported-field',
      );
    }
  }

  try {
    // Regenerates /AP streams so the values are visible when the file is
    // printed, not just present in /V. Standard Helvetica covers WinAnsi;
    // anything outside it is refused below rather than drawn as blanks.
    form.updateFieldAppearances();
  } catch {
    throw new PdfFillError(
      422,
      'The answers could not be rendered in this blank’s font. Shorten them or check for characters the form cannot display.',
      'unencodable-text',
    );
  }

  if (input.flatten) form.flatten({ updateFieldAppearances: false });

  const bytes = Buffer.from(await doc.save({ updateFieldAppearances: false }));

  // The page count is the cheap, decisive check that nothing was dropped. A
  // two-page requisition that comes back as one page is not a filled form.
  const reopened = await PDFDocument.load(bytes, { updateMetadata: false });
  if (reopened.getPageCount() !== pageCount) {
    throw new PdfFillError(
      500,
      `The filled file has ${reopened.getPageCount()} pages but the blank had ${pageCount}. Nothing was returned.`,
      'page-count-changed',
    );
  }

  if (!input.flatten) {
    // Values are read back from the saved bytes: pdf-lib can report a set value
    // that never reached the widget, and a silent mismatch on a government form
    // is worse than a refusal.
    const savedForm = reopened.getForm();
    for (const [name, raw] of Object.entries(input.answers)) {
      const field = savedForm.getField(name);
      const expected = raw ?? '';
      const actual =
        field instanceof PDFTextField
          ? field.getText() ?? ''
          : field instanceof PDFCheckBox
            ? String(field.isChecked())
            : field instanceof PDFDropdown || field instanceof PDFOptionList
              ? field.getSelected()[0] ?? ''
              : field instanceof PDFRadioGroup
                ? field.getSelected() ?? ''
                : '';
      const wanted = field instanceof PDFCheckBox ? String(expected === 'true') : expected;
      if (actual !== wanted) {
        throw new PdfFillError(
          500,
          `The saved PDF does not hold the approved answer for "${name}". Nothing was returned.`,
          'verification-failed',
        );
      }
    }
  }

  return {
    bytes,
    pageCount,
    decrypted,
    filledFields: Object.keys(input.answers).sort(),
    blankSha256: sha256(blank),
    outputSha256: sha256(bytes),
    flattened: Boolean(input.flatten),
  };
}

/**
 * Answers a route may put on a blank: only the ones a person approved.
 *
 * Refuses the whole request when the draft is not approved, or when an answered
 * field's approval stamp is missing — a draft can only be approved while every
 * answered field carries one, so a mismatch means the row changed after the
 * approval and the answers are no longer what was approved.
 */
export function approvedAnswers(draft: {
  status: string;
  approvedAt: Date | string | null;
  answers: Record<string, { state?: string; value?: string; approvedAt?: string | null }> | null;
}): Record<string, string> {
  const approved = draft.status === 'approved' && Boolean(draft.approvedAt);
  if (!approved) {
    throw new PdfFillError(
      409,
      'Approve the form before filling a paper copy. This draft has not been approved.',
      'draft-not-approved',
    );
  }
  const answers: Record<string, string> = {};
  for (const [fieldId, answer] of Object.entries(draft.answers ?? {})) {
    const state = answer?.state ?? '';
    const value = (answer?.value ?? '').trim();
    // Suggested, needs-info, conflict and rejected are not answers. An empty
    // value stays blank on the form, which is the honest thing to print.
    if (!value || (state !== 'accepted' && state !== 'edited' && state !== 'clinician')) continue;
    if (!answer?.approvedAt) {
      throw new PdfFillError(
        409,
        'An answered field lost its approval stamp. Reload the draft and approve it again.',
        'draft-not-approved',
      );
    }
    answers[fieldId] = value;
  }
  return answers;
}
