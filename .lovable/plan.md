# Plan: Build out the full PDF and document workflow

## What I’ll add

### 1. PDF polish for current note exports
- Upgrade the existing PDF generator so the PDFs look more like clinical documents.
- Add clearer headers, patient/provider metadata, visit date, region/country-aware formatting, section dividers, and page footers.
- Add optional signature/provider attestation block.
- Improve wrapping and pagination for long notes.

### 2. Expanded template picker
Add more export template choices beyond the current two:
- Clinical Note Summary
- SOAP Note
- Patient-Friendly Summary
- Referral Letter
- Work/School Note
- Medication + Plan Summary

Each template will use the same current note data but format it differently for the intended audience.

### 3. Automated AVS generation
Add an After-Visit Summary workflow that can generate a patient-facing summary from the active note, including:
- Reason for visit
- Diagnosis/assessment
- Treatment plan
- Follow-up instructions
- Medications/instructions if available
- Patient education section
- Red-flag symptoms / when to seek care

This will be available from the note export flow and/or as a new view depending on the existing routing patterns.

### 4. Saved export history
Add a lightweight local export history in the UI so users can see recent document exports during the session/browser use:
- Template used
- Patient/note name
- Export timestamp
- File name

If persistent history is desired later, this can be moved into Lovable Cloud with proper user-scoped access rules.

### 5. Batch exports
Add a batch export screen/tool that lets users:
- Select multiple notes/documents
- Choose a template
- Export selected items as individual PDFs or a combined PDF
- Use filters such as patient, date range, and document type where supported by existing data

### 6. Template library
Add a template library UI for reusable document formats:
- View built-in templates
- Preview template purpose/content
- Mark favorites or default template
- Organize templates by clinical vs patient-facing document type

For the first version, I’ll keep this mostly client-side and use built-in templates. A later version can support custom saved templates in the backend.

## Technical approach

- Extend `src/utils/pdfGenerator.ts` to support multiple template renderers cleanly instead of packing all logic into one branch.
- Update `src/components/medical/NoteDetailView.tsx` so the export button opens a richer picker/workflow.
- Reuse existing UI components such as `Dialog`, `Select`, `Tabs`, `Card`, `Button`, and toast notifications.
- Add new medical components as needed, likely including:
  - `AutoAVSView.tsx`
  - `BatchPrintView.tsx` or batch export equivalent
  - `PdfTemplateLibraryView.tsx` if the sidebar/navigation pattern supports it cleanly
- Update routing/sidebar/view types only for features that should be reachable as standalone views.
- Preserve the existing one-click path: users should still be able to export quickly after selecting a default/template.

## Notes

- I’ll avoid backend/database changes in the first pass unless they are necessary for the existing app structure.
- This keeps the feature fast to build and avoids adding persistence complexity until the document workflow is validated.
- After implementation, I’ll run the project build to catch TypeScript/runtime issues.