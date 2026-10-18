# Document sorting and reviewed portal delivery

Two explicit clinician workflows extend the document-action review. Nothing is automatically filed, sent, prescribed, or marked clinically complete.

## Incoming documents

Open **End of Day → Incoming document sorting** (also present in the full-surface Documents screen). Select up to five PDFs and upload them to an owner-only holding queue, outside all patient charts. Each file must be a static, unencrypted PDF of 1–20 pages and no more than 10 MB. Forms, signatures, attachments and active PDFs are refused: use their existing original-document workflows instead.

Select the pages to file, inspect the original preview, search for a patient, and explicitly choose the patient. Optional server-local text extraction suggests patient candidates and a document category; it calls no model. Name matching is advisory, date matching recognizes exact ISO dates, and category keywords are currently English. Never treat a suggestion as verified identity. A saved patient choice must be searched and verified again after reopening. Changing selected pages or refreshing patient candidates clears the candidate selection and confirmations.

Saving a sorting draft retains the selected pages, tentative patient, title and category without filing anything or approving extracted text. Filing requires every selected page to have rendered in the browser and explicit confirmation of patient identity, page ownership, and creation of a static image copy. The API independently verifies scope, version, original ETag/checksum and explicit attestations; the browser preview history is a usability guard, not proof of a human review.

Identity confirmation is bound to the displayed patient ID, name and date of birth. Filing checks those identifiers before rendering/uploading and again inside the final transaction; a concurrent correction requires reloading and verifying the patient again. The final transaction locks the patient row through commit. The database also prevents generic document edits from moving an intake-filed copy to another chart or replacing its file path, type or size. Title, category and description edits remain available. A wrong-chart filing needs a supervised correction process that preserves its history, not a generic metadata edit.

Only selected visible pages are rasterized into a new chart PDF. This avoids copying hidden text or shared PDF resources from another patient's pages. The copy uses a 3300-pixel maximum edge (300 dpi for letter paper), preserves visible aspect ratio, and normalizes the page width to 612 points. It is not an interactive, digitally signed, vector-preserving or exact-paper-dimensions archival substitute. Originals remain unchanged. Derived copies need their own text extraction and clinician approval before they can serve as clinical AI sources. The app does not resolve conflicting or uncertain patient identities.

Unfiled pages stay in the holding queue; filing every page from one intake marks that intake fully filed. Identical originals trigger duplicate warnings and share owner-scoped page filing history, including the intake of origin. Already-filed pages are disabled and removed from stale saved selections; any remaining pages need fresh confirmation. The server blocks overlapping page filings across identical uploads, both before expensive processing and again under a transaction lock. This detects exact-byte duplicates, not rescans, reordered pages or visually similar documents. A duplicate can remain held even when all its pages were filed from other uploads; use dismissal to close that queue entry. Dismissal closes an intake without deleting originals or existing chart copies.

## Reviewed messages

In an approved document's action review, expand **Approved message drafts and delivery**, then open a message. Existing action approval still only creates an unsent draft. Edit and save the message independently, or confirm the displayed patient/portal accounts and final wording to send explicitly.

Sending rechecks the active chart, the displayed patient name/date of birth, approved action, original source, saved draft version and current portal-account roster. Changed identifiers, changed or unavailable sources, stale drafts and changed recipients block sending. Refresh and reconfirm before trying again; unsent wording can still be saved. No active portal account means save-only. Messages are visible through the existing patient portal permissions to linked active accounts, including subsequently authorized accounts; this is not an individually addressed email service.

Each approved action can be released once. A payload-bound retry returns the original message, while a changed request or second release is refused. The screen distinguishes:

- **Sent to portal:** the message and release record committed to the database.
- **Opened by recipient:** the portal recipient recorded opening it; this does not establish understanding.
- **Patient replied:** an incoming message explicitly references that sent message. Unrelated messages do not count.

No email, SMS or attachment is transmitted. No task, referral or clinical follow-up is completed by any of these events. Open the portal inbox to review replies. Existing messages without an explicit reply link cannot retrospectively establish a linked reply. Message content, identity and reply linkage are immutable; the server records creation/read timestamps. Automated triage metadata remains updatable, without manufacturing read receipts.

## Data lifecycle and operations

Apply migrations `0057_document_intake_and_messages.sql` and `0058_preserve_intake_filing_identity.sql` after existing migrations, then release API and frontend together. Reload already-open clients to obtain the required identity snapshots. The existing API image already includes Poppler and Tesseract with the seven OCR language packs. Local development needs `pdfinfo`, `pdftotext`, `pdftoppm` and (for scanned pages) Tesseract on PATH. Missing tools fail closed and leave documents on hold.

The four new tables use owner-scoped RLS and guarded writes and are not exposed through generic data endpoints. Saving and filing use optimistic versions and payload-bound retries. Queue and duplicate lookups are indexed. Expensive sorting operations have two in-process slots; native subprocesses have deadlines, bounded output, stripped credential environments and private scratch cleanup. These limits are not an OS sandbox for hostile files or a cross-instance job queue.

Patient exports include that patient's messages, message drafts/releases and filing receipts, but never the mixed-patient holding original, extracted intake text or sorting plan. Account closure's authorized purge covers the new tables by cascade and storage by the owning clinician's prefix. Ordinary dismissal is retention, not erasure; there is no new timed intake purge.

Storage and PostgreSQL are not one transaction. A rejected upload or a storage-success/database-failure can leave an owner-private object without a committed intake/filing. Same-request filing retry reuses only the identical deterministic copy. There is no automatic orphan deletion that might erase an in-flight clinical object; supervised retention/cleanup must reconcile storage and records before deleting anything.

Interface labels cover English, French, Spanish, Portuguese, Simplified Chinese, Japanese and Italian. Documents, names and clinician-authored messages are never translated by the interface catalog. Multilingual clinical quality and scanned-document recognition still need separate clinic qualification.

## Verification

Synthetic checks cover patient/owner isolation, draft-only saves, source/recipient/identity changes (including during upload), duplicate sends/filings, immutable retries and filed-copy identity, incomplete sorting plans, selected-page separation, unchanged originals, real native PDF extraction/rendering, reply linkage, export exclusion of mixed-patient material and account deletion coverage. UI tests exercise duplicate filing history, per-page preview gating, confirmation resets, registration retry without re-upload, and save-and-leave without filing/sending.

`e2e/document-delivery.spec.ts` runs both journeys against the built app, real API and restricted PostgreSQL. It requires a localhost synthetic database and `S3_ENDPOINT=http://127.0.0.1:19010`; its local HTTP storage fixture implements PUT/GET/HEAD and conditional object semantics, not AWS signature verification. It sends no patient data to external services and calls no paid model. PDF visual QA uses synthetic original and selected-page copies. These checks are not a production deployment, security certification or clinical acceptance sign-off.
