Recommended next build-out: Persistent Compliance Review Center

The audit reporting layer is now useful, but the “reviewed” state is local-only. The highest-value next step is to make audit review a real compliance workflow backed by Lovable Cloud, so review status persists across sessions and can be used for internal compliance sign-off.

1. Add persistent audit review tracking
- Create a dedicated backend table for audit review records.
- Store:
  - audit log id
  - reviewer user id
  - review status: reviewed, flagged, needs follow-up
  - reviewer note
  - reviewed timestamp
- Keep review data separate from the original immutable audit events.

2. Upgrade Audit Log row actions
- Replace local-only “Mark reviewed” with persistent review actions.
- Add row-level controls:
  - Mark reviewed
  - Flag for follow-up
  - Add reviewer note
  - Clear review status, if allowed
- Show persistent badges on each event: Reviewed, Flagged, Needs Follow-up.

3. Add a Compliance Review Queue
- Add a focused queue for events that need attention:
  - unreviewed PDF exports
  - delete events
  - high-volume activity
  - flagged rows
- Include quick filters for “PDF exports needing review,” “flagged,” and “reviewed this week.”

4. Improve Audit Analytics with review metrics
- Replace local review counts with persistent counts.
- Add cards for:
  - events pending review
  - flagged events
  - reviewed this week
  - average time to review
- Add charts for review volume over time and flagged events by action/source.

5. Security and access rules
- Keep audit logs readable only to authorized users.
- Allow users with audit/compliance permissions to create review records.
- Do not modify or delete immutable audit log events.

Technical details

- Add a new Lovable Cloud table, for example `audit_log_reviews`:
  - `id`
  - `audit_log_id`
  - `reviewer_id`
  - `status`
  - `note`
  - `created_at`
  - `updated_at`
- Add row-level access rules so only authorized authenticated users can read/write review records for audit logs they can access.
- Update:
  - `src/components/medical/AuditLogView.tsx`
  - `src/components/medical/AuditAnalyticsView.tsx`
  - optionally add `src/components/medical/ComplianceReviewQueueView.tsx`
  - optionally add a small hook such as `src/hooks/useAuditReviews.tsx`
- Keep the original audit records immutable and use the new review table only for compliance workflow state.