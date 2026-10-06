# Letters, referrals, forms and visit packages

What a clinician can do between the end of a visit and the documents that follow, and what this repository still cannot claim.

## Migrations

Apply with `cd server && npm run migrate`.

| File | What it adds |
| --- | --- |
| `server/migrations/0032_chart_letters.sql` | Immutable saved letters (already on main). |
| `server/migrations/0033_document_workflow.sql` | Drafts, letterhead, signature images, recipient address book, template versions, referral links, referral events. |
| `server/migrations/0034_referral_event_insert.sql` | Lets the signed-in clinician insert their own referral events. |
| `server/migrations/0035_referral_event_idempotency.sql` | Lets a report record keep its own event instead of a second automatic one. |

`npm run generate:types` rewrites the registered-table block in `src/integrations/supabase/types.ts` after those columns exist. New tables that are reached only through `/clinical/letters` are not in that file.

Patient-access export includes saved letters, letter drafts, the frozen attachment list, and referral events. Account deletion still removes the clinician's drafts, letterhead and address book. Referral rows and their events are retained, as referrals already were.

## What works

- **Drafts.** Referral letters and work/school notes autosave on the server. The same mutation id retries a lost response. A second tab with a stale version is refused. Discard clears the text and keeps the row so a late save cannot recreate it. Refresh or another device loads the draft from the chart. Drafts are not stored in `localStorage`.
- **Saved copies stay immutable.** A later draft edit or a renamed recipient does not change a saved letter. "Create a new draft from this copy" starts a new draft linked with `derived_from_id`. Save to chart, Download PDF, and Start referral freeze one copy of the letter in front of the clinician. A change to the text, recipient, selected documents, or signature choice is a new copy. The earlier one stays.
- **PDF.** Download PDF is rendered from the saved row and the letterhead frozen on that row: clinic details, optional logo, clinician name, credentials and licence, recipient, date, patient name, and date of birth only when the clinician included it. Long lines wrap, including long addresses. French and Japanese use the existing clinical fonts and refuse a character the font cannot draw. Page numbers are on every page. A draft preview is watermarked and is not the saved copy. Plain text remains. Copy, download, print and fax still record disclosure before release.
- **Signature image.** Optional, physician-scoped, and applied only when the clinician ticks **Apply signature image** after saving an image on the letterhead. The PDF says it is not a verified digital signature. A typed name does not mark a document signed.
- **EMR paste.** **Copy for the EMR** copies the exact letter with the selected Canadian profile’s name. It says copying did not transmit anything. There is still no live EMR connection.
- **Address book.** The clinician maintains their own recipients: name, organization, specialty, address, phone, fax, notes, requirements, favorite, archived, last verified. A similar name or the same fax asks for confirmation. Selecting a contact fills the letter and can be corrected. Archived contacts are not used unless the clinician confirms. There is no scraped directory and no clinic-wide sharing.
- **Referrals.** A saved referral letter can start a referral without retyping the patient, specialty, reason or urgency. The row stores `patient_id`. The database rejects a new referral with no chart and overwrites a typed name with the chart's name. Copy, print and download do not set sent. A manual status of "sent" is labeled as a manual record. A fax provider acceptance sets `provider_confirmed_at` and a `provider_confirmed` event. **Record that the recipient confirmed receipt** sets `recipient_confirmed_at` and a manual event. It does not set sent, and it is not a provider confirmation. On the saved letter, **Record report received** is separate from **Review the report**. The summary stays on the referral and is not copied into the event log. A document from another chart cannot be attached to the report. Overdue referrals and unread reports are listed on Finish my day and are not part of that screen's documentation claim.
- **Attachments.** The clinician picks, orders and reviews documents already on that chart. Another patient's document is refused. The letter says documents are included only when names were selected. The saved manifest is the list that was included.
- **Forms.** Drafting can use the fictional demonstration form or a `custom_forms` template, including two clinic samples that are labeled as samples. The draft keeps its template snapshot. Approved forms can be downloaded as PDF and saved to the chart. Saving the same approved text again keeps that chart copy. A later change to the answers is a new copy. The screen says the save did not send the form. Suggested answers still require a source; judgement fields are not drafted.
- **Templates.** Letter templates keep versions. A template is general correspondence, a referral letter, or a work/school note. A referral letter does not offer work-note templates, and a work/school note does not offer referral templates. Inserting one previews missing placeholders and does not fill them with invented findings. Changing a template does not change a letter already saved.
- **Chart list.** Search, type and date filters run on the server and do not load letter text. A referral letter also shows whether it is not sent, marked sent by hand, or accepted by a fax provider, and whether a receipt, an arrived report, or a review is recorded. Recording those facts on the open letter updates that line immediately. The report summary is not on that list. A work or school note shows the seen-on day stored with that copy. When the clinician excused the patient for a period, the list shows those days, and the return day when one was entered. The list does not show the reason or the restrictions. From and to match that day, the day the copy was saved, and a work or school note whose absence or return day meets the range. A work or school note draft shows that same seen-on day, and names the clinic day of the signed note when the date came from one. The draft list does not include that note's wording. The same from and to range applies to drafts: a draft stays when it was updated in that range, when its seen-on day is in that range, or when its absence or return day meets the range. Search and document type apply to drafts as well as saved copies. Search matches the title and recipient, not the letter text. The list still does not load the letter text. When a saved copy's seen-on day came from a signed note, the list says so, and names that note's clinic day. The list does not include that note's wording. Opening a result is bound to the patient id of the request.
- **Visit packets** can add saved letters and completed forms the clinician selects. A letter or form that is missing, the wrong kind, unreadable, or carrying a signature image that cannot be placed is named with that reason before the packet is downloaded. A saved signature image stays on that letter inside the packet. The packet does not include the whole chart. When the chart has no saved letters or completed forms, the packet says so. `e2e/visit-packet-letters.spec.ts` writes two letters for a synthetic patient and, before download, sees the one the font cannot draw named and left out, and the plain letter included.
- **Visit agendas.** The clinician can bring topic labels from the last signed or approved note, or from a small set of agendas. Only the labels they tick are applied. Old findings are not copied, and the problem list is not updated.
- **Signed note into a referral.** Choosing a signed or approved note copies the chief complaint into the reason and the reported history, plus the chart's medical history, into relevant history. The assessment is copied only when the clinician ticks **Include the assessment from that note**. The plan is not copied. The clinician edits both fields before writing the letter.
- **Work and school notes.** Choosing a signed or approved note sets the seen-on date to that note's clinic day and records that note on the draft and the saved copy. It does not copy the complaint, findings, assessment, or plan. The chart list shows the absence days and return day the clinician entered. It does not show the reason or the restrictions. Changing the date by hand drops the link. Absence dates and any extra wording stay what the clinician typed.

## Object storage for browser tests

`deploy/object-storage.sh` starts `bitnamilegacy/minio:2025.7.23-debian-12-r5` pinned by digest `sha256:6dabb4a2088c9a79908de3bc05f4586c23ad2182c8908e7e3acbf61c1467fb20`, waits for `/minio/health/live`, and creates `patient-documents`. MinIO's `PutBucketCors` endpoint is unsupported: browser origins are configured through `MINIO_API_CORS_ALLOW_ORIGIN`, then verified with actual PUT preflights for the content-type and SSE headers. By default these origins are `http://localhost:4173` and `http://localhost:5173`; override `OBJECT_STORAGE_CORS_ORIGINS` for another local preview port. Startup also proves an unapproved origin receives no CORS grant, an SSE-S3 object reads back unchanged, and an unsigned object read returns 403. CI calls the same script and removes the container at the end. This is the test bucket only. Production objects stay in AWS `ca-central-1`, with the bucket CORS configuration described in `docs/deployment.md`.

## What is not done, and why

- **No live EMR.** Canadian profiles remain plain-text paste helpers. No vendor was chosen.
- **No fax provider.** Without `FAX_PROVIDER` and credentials, faxing still reports that nothing was sent. Provider confirmation is recorded only when a provider accepts the job.
- **No official government or insurer form.** The samples are clinic-authored. The Northmoor form is fictional.
- **No qualified clinical translation.** Interface strings exist in English, French, Spanish, Portuguese, Chinese, Japanese and Italian. Letter bodies are English or French drafts the clinician edits. That is not a translation sign-off.
- **No production deployment** was performed.
- **Referral tracking stays unreviewed** and out of the pilot build. The chart-linked path is on the referral letter screen, which is in the pilot.
- **Form drafting stays unreviewed.** Its browser test is `@full-surface`.
- **Scanned documents are not read.** A filename is not treated as the document's contents.
- `e2e/letter-workflow.spec.ts` was run against the shipped build, the API, and Postgres: write a letter for the synthetic patient Margaret Adeyemi, see the draft save, reload, resume it, download the PDF, and start a referral whose row has her patient id and no `sent_at`. On the saved letter, the same run records that the recipient confirmed receipt, records that a report arrived, and reviews the report. The row then has a receipt time, a report time, and a review time, and still has no `sent_at`. The MinIO startup script was not executed here because this environment has no Docker.

## Manual walkthrough (synthetic)

1. Sign in. Open **Tools → Referral Letters**. Choose a synthetic patient.
2. Open **Recipients**, add a fictional specialist with a fax number, and use that contact.
3. Optionally tick documents that are already on that synthetic chart.
4. Write the letter. Leave the page. Open the patient, **Saved letters**, **Resume draft**. The text is still there.
5. **Save to chart**, then **Download PDF**. Reopen the saved copy and download it again; the text matches.
6. **Start referral from this letter**. Finish my day can show it later if it becomes overdue. It is not marked sent.
7. Open the patient, **Saved letters**, and the saved referral. **Record that the recipient confirmed receipt** is a manual note, not a fax confirmation. **Record report received**, then **Review the report**. The letter still says it has not been sent.
8. For a form, **Tools → Draft form answers**, add the sample clinic templates, and complete one. Approve it, download the PDF, and save it to the chart.
