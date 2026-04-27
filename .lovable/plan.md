Recommended next build-out: Compliance Audit Reports

Since you just added PDF export audit logging, the most valuable next step is to make those logs usable for compliance reviews, internal audits, and download/export requests.

1. Upgrade Audit Log filtering
- Add date range filters: today, 7 days, 30 days, custom range.
- Add action filter improvements, with quick access to PDF exports.
- Add patient/name search and template/filename search for export events.
- Add a “PDF Exports Only” shortcut view.

2. Add compliance-ready export reports
- Add CSV export for filtered audit results.
- Add printable/PDF audit summary for a selected date range.
- Include the key compliance fields:
  - user / physician id
  - action
  - patient name/id
  - record id
  - template used
  - exported filename
  - source workflow
  - timestamp

3. Add reviewer workflow
- Add a lightweight “Review status” section to Audit Analytics:
  - total events reviewed
  - export events needing review
  - most active export users/templates
- Add UI badges for export log rows: template, source, and file.
- Add a “mark reviewed locally” option for audit sessions if persistent reviewer sign-off is not required yet.

4. Improve Audit Analytics for the new export logs
- Add PDF export count cards.
- Add top templates chart.
- Add exports by day chart.
- Add exports by source chart: note detail, auto AVS, batch print.

Technical details

- Reuse the existing `audit_logs` table and `useAuditLog` metadata already implemented.
- No new database table is needed for the first version.
- Update:
  - `src/components/medical/AuditLogView.tsx`
  - `src/components/medical/AuditAnalyticsView.tsx`
  - optionally add `src/utils/auditExportUtils.ts` for CSV/report generation helpers.
- Keep backend access protected by the existing user-based audit log query.
- Keep export reporting client-side for now, using only rows the authenticated user can already read.