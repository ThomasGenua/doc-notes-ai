# Reviewed document extraction

From a chart timeline or the form source picker, choose **Review document text**.
The original must belong to that physician and patient. Unlinked documents must
be linked to the correct chart first. Generic data endpoints cannot create or
approve an extraction.

The server processes originals locally with Poppler and Tesseract, with no new
OCR cloud provider or AI disclosure. PDF, PNG and JPEG bytes are checked. Limits:
10 MB, twenty pages, 12,000 characters per page and 160,000 per document. Images
are dimension-bounded; PDF raster pages are scaled to 1,800 pixels. Each native
command has a 45-second/output limit and a job has a four-minute deadline. Two
jobs can run per API process; this is not a cluster-wide quota. The runtime image
runs without root privileges. Keep its native packages patched.

Choose the original's language independently of the interface: English, French,
Spanish, Portuguese, Simplified Chinese, Japanese or Italian. Installed packs
and translated controls do not establish clinical extraction quality.

## Page review

Default extraction uses embedded PDF text and OCR on pages without it. A scanned
page with an embedded footer or incomplete text layer can miss clinical content.
**Force full-page OCR** processes every PDF page as a rendered image instead.
Compare against the original; tables, handwriting, rotation, poor contrast and
mixed-language pages still need manual review.
Ambiguous, duplicated or malformed PDF page-count records are rejected rather
than choosing a metadata value that could hide pages.

**Compare with original page** displays an authenticated raster of that exact
page. PDFs are rendered locally to a bounded PNG, not an active browser PDF
frame. Image originals are sniffed and bounded before display. The server binds
the preview to the current chart, document, immutable review ID, version and
original bytes. Page previews stay in browser memory only and are released when
replaced or closed; they are not stored as new chart documents. Open the original
separately if a page cannot be rendered. Original download links expire after
five minutes and can be reopened. Two preview jobs per API process and twelve
requests per clinician per minute bound rendering alongside the extraction
quota. The preview has a sixty-second processing budget and forty-five-second
native commands; in-flight storage calls retain their existing deadlines and
are awaited rather than abandoned when the processing budget expires.

Raw extraction, page numbers and methods stay intact. Correct the reviewed text,
include/exclude pages, and acknowledge comparison of every page, including doses,
dates and negation. Editing text/inclusion clears that page's acknowledgement.
Save corrections to keep an unfinished draft. Approval requires every page
acknowledged and at least one included text page. Unsaved edits are in memory;
save them before navigating away.

Approval is not a signed note, diagnosis, medication reconciliation or automatic
chart update. The form picker uses only explicitly selected approved text, with
page provenance. It rechecks the object before model disclosure and retains the
existing consent, disclosure and evidence controls. Descriptions are not
substituted for unread originals.

## Recovery and lifecycle

Extraction starts a persisted background lease. Closing the window does not
cancel it. A crashed process can be retried after six minutes; failed jobs can
be retried. Identical source/language/mode drafts and approvals are reused.
Changing source, language or mode starts fresh review. Immutable review IDs and
optimistic versions keep a second tab from silently overwriting corrections or
approvals, including when a discarded review is recreated at the same version.

Source key, ETag and SHA-256 identify the extracted original. Conditional reads
and returned ETags are verified. Changed/unavailable originals cannot contribute
previously approved text to a form. Moving a document between charts or changing
its path/type invalidates review. Discard removes derived text, not the original.
Document/account deletion removes the extracted PHI copy. Patient-access export
includes review provenance. Audit events hold action/page counts, not extracted
text; native stderr is never exposed in errors or logs.

Synthetic qualification uses real native tools, non-bypass Postgres, real MinIO,
HTTP and UI regressions. It does not replace clinician language review or the
actual clinic device exercises in [scribe-review-pilot.md](./scribe-review-pilot.md).
