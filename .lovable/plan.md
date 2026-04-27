Plan: PDF export audit log

1. Record every PDF export in the existing audit log
- Use the current Lovable Cloud-backed `audit_logs` table, which already supports `export` actions and protects each physician’s entries with row-level access rules.
- No new database table is needed.
- For each PDF download, save:
  - who exported it: current authenticated user / physician id
  - what was exported: patient note record id and patient name
  - which template was used: template id and readable template label
  - when it happened: `audit_logs.created_at` timestamp, plus the PDF generator’s exported timestamp
  - supporting metadata: generated filename and export source/workflow

2. Wire audit logging into all current PDF export paths
- `NoteDetailView.tsx`: log exports from the template picker and After-Visit Summary dialog.
- `AutoAVSView.tsx`: log exports of generated AVS PDFs.
- `BatchPrintView.tsx`: log one export entry per selected note PDF, including the shared selected template.
- Keep the local “Recent exports” UI as a session convenience, but make the real audit trail persistent in Lovable Cloud.

3. Improve the audit log display for PDF exports
- Update `AuditLogView.tsx` so export rows show meaningful details like:
  - template label
  - filename
  - export source, when available
- Add `patient_notes` / export metadata visibility without exposing raw JSON awkwardly.
- Ensure the existing action filter “Export” continues to work.

Technical details

- Reuse `useAuditLog()` and its existing `newValues` JSON field to store export details, for example:

```text
new_values: {
  template: "soap-note",
  templateLabel: "SOAP Note",
  fileName: "Jane_Doe_soap_note_2026-04-27.pdf",
  exportedAt: "...",
  source: "note-detail" | "auto-avs" | "batch-print"
}
```

- The audit record itself will use:

```text
action: "export"
tableName: "patient_notes"
recordId: note.id
patientId: note.patientId
patientName: note.patientName
```

- Export logging should be best-effort: if the audit insert fails, the PDF download should still complete and the failure should only be logged to the console, matching the existing `useAuditLog` behavior.