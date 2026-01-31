
# Comprehensive Billing Enhancement Plan

## Overview
This plan covers five major billing enhancements to complete the revenue cycle management functionality:

1. **Batch Eligibility Verification** - Pre-appointment insurance verification for multiple patients
2. **Denial Analytics Dashboard** - Track rejection trends, reasons, and appeal success rates
3. **Patient Billing Statements** - Generate statements for patient responsibility balances
4. **A/R Aging Report** - Dedicated view for tracking unpaid claims by aging bucket
5. **ERA/835 Import** - Parse Electronic Remittance Advice files for automated payment posting

---

## Current State

The system already has:
- Claims table with full lifecycle tracking (draft, submitted, pending, paid, denied, appealed)
- Claim payments table for recording insurance and patient payments
- Patient insurance table with member ID, group number, payer info
- Single-patient eligibility verification (mock implementation in EligibilityCheckView)
- Basic billing dashboard with simulated aging buckets and payer mix
- EDI 837P export capability for electronic claims submission

---

## Implementation Details

### 1. Batch Eligibility Verification

**New File: `src/components/medical/BatchEligibilityView.tsx`**

Features:
- Select patients by upcoming appointment date range
- Filter by payer or appointment type
- "Check All" button to verify multiple patients in sequence
- Progress indicator during batch processing
- Results table showing status (Active/Inactive/Error) for each patient
- Export verification results to CSV
- Visual indicators for patients with coverage issues

The verification will use the existing `verify-eligibility` edge function, calling it sequentially for each selected patient and aggregating results.

---

### 2. Denial Analytics Dashboard

**New File: `src/components/medical/DenialAnalyticsView.tsx`**

Features:
- KPI cards: Total denials, denial rate (%), average days to appeal, appeal success rate
- Denial trend chart (line chart by month)
- Denial reasons breakdown (pie chart showing top reasons)
- Denials by payer (bar chart showing which payers deny most often)
- Actionable denied claims list with "Start Appeal" button
- Appeal tracking with outcome logging

**Database Enhancement:**
Add `denial_code` and `appealed_at` columns to the claims table to track denial categories and appeal dates.

---

### 3. Patient Billing Statements

**New Files:**
- `src/components/medical/PatientStatementsView.tsx` - UI for generating statements
- `src/utils/statementGenerator.ts` - PDF generation utility

Features:
- Select patients with outstanding balances
- Generate individual or batch statements
- Statement includes: patient info, service date, charges, insurance payments, adjustments, patient responsibility
- Print-ready PDF format
- Email statement option (placeholder for future integration)
- Track statement generation history

**Statement Layout:**
- Practice header with logo/address
- Patient demographics and account number
- Itemized services table
- Payment summary (total charges, insurance paid, adjustments, balance due)
- Payment instructions and due date

---

### 4. A/R Aging Report

**New File: `src/components/medical/ARAgingReportView.tsx`**

Features:
- Aging buckets: Current (0-30), 31-60, 61-90, 91-120, 120+ days
- Drill-down capability to see claims in each bucket
- Filter by payer, provider, date range
- Summary totals and percentages per bucket
- Export to Excel/CSV
- Visual charts showing aging distribution
- Comparison to previous period

This enhances the existing aging tab in BillingDashboardView with a dedicated, detailed view.

---

### 5. ERA/835 Import

**New Files:**
- `src/components/medical/ERAImportView.tsx` - Upload and parse ERA files
- `src/utils/era835Parser.ts` - Parser for X12 835 format

Features:
- File upload for .835 or .edi files
- Parse and display remittance data in readable format
- Match payments to existing claims by claim number
- Show matched vs unmatched payments
- One-click "Post All Payments" to record payments
- Handle adjustments, denials, and partial payments
- Audit trail of ERA imports

**835 Segments to Parse:**
- BPR - Financial information (check/EFT amount, date)
- TRN - Trace number
- N1 - Payer and payee info
- CLP - Claim payment information
- SVC - Service line detail
- CAS - Claim adjustment codes

---

## Files to Create

| File | Purpose |
|------|---------|
| `src/components/medical/BatchEligibilityView.tsx` | Batch insurance verification UI |
| `src/components/medical/DenialAnalyticsView.tsx` | Denial trends and analytics |
| `src/components/medical/PatientStatementsView.tsx` | Statement generation UI |
| `src/components/medical/ARAgingReportView.tsx` | Detailed aging report |
| `src/components/medical/ERAImportView.tsx` | ERA file upload and processing |
| `src/utils/statementGenerator.ts` | PDF statement generation |
| `src/utils/era835Parser.ts` | X12 835 file parser |

---

## Files to Modify

| File | Changes |
|------|---------|
| `src/types/medical.ts` | Add 5 new view types |
| `src/components/medical/Sidebar.tsx` | Add navigation items in billing section |
| `src/pages/Index.tsx` | Add route handlers for new views |

---

## Database Changes

Add columns to the `claims` table:
```sql
ALTER TABLE claims ADD COLUMN denial_code text;
ALTER TABLE claims ADD COLUMN appealed_at timestamp with time zone;
```

---

## Navigation Structure

New items in the Tools section (grouped logically):
- **Billing** (existing)
- **Batch Eligibility** (new)
- **Claims** (existing)
- **Denial Analytics** (new)
- **A/R Aging** (new)
- **Patient Statements** (new)
- **ERA Import** (new)
- **Payments** (existing)

---

## User Workflows

**Batch Eligibility:**
1. Navigate to Batch Eligibility
2. Select date range for upcoming appointments
3. Click "Verify All"
4. Review results - address any inactive/error patients before visits

**Denial Management:**
1. Navigate to Denial Analytics
2. Review denial rate and top reasons
3. Click on specific denial to view claim details
4. File appeal with corrected information
5. Track appeal outcome

**Patient Statements:**
1. Navigate to Patient Statements
2. Filter for patients with balances over threshold
3. Select patients for statement generation
4. Generate and download/print statements
5. Mail or email to patients

**ERA Processing:**
1. Receive 835 file from clearinghouse
2. Upload to ERA Import view
3. Review parsed payments and matches
4. Click "Post Payments" to auto-apply
5. Review unmatched items for manual resolution

---

## Technical Considerations

- ERA parser handles variable segment delimiters (commonly `~` for segments, `*` for elements)
- Statement generator uses existing printUtils patterns
- All views follow existing RLS security model (physician_id filtering)
- Batch operations include progress feedback and error handling
- Large data sets use pagination to maintain performance
