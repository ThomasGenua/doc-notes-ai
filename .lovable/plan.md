
# Insurance Billing Enhancement Plan

## Current State
The EHR currently supports billing documentation (superbills, prior authorizations, ICD/CPT codes) but lacks the infrastructure to actually submit claims to insurance payers.

## Proposed Enhancements

### Phase 1: Patient Insurance Data Management
Add insurance information storage to enable proper billing workflows.

**Database Changes:**
- Create `patient_insurance` table with fields:
  - `payer_name`, `payer_id`, `member_id`, `group_number`
  - `subscriber_name`, `subscriber_dob`, `relationship_to_patient`
  - `plan_type` (HMO, PPO, Medicare, Medicaid)
  - `effective_date`, `termination_date`
  - `copay_amount`, `deductible_amount`
  - `is_primary` (support for secondary insurance)

**UI Updates:**
- Add "Insurance" tab to Patient Detail view
- Insurance card capture/display
- Support primary + secondary insurance

---

### Phase 2: CMS-1500 Form Generation
Generate printable/faxable claim forms for practices not using electronic submission.

**Features:**
- Generate CMS-1500 (HCFA) PDF from superbill data
- Auto-populate from patient demographics + insurance
- Include provider NPI, Tax ID from practice settings
- Print-ready formatting

---

### Phase 3: Insurance Eligibility Verification
Verify patient coverage before appointments.

**Implementation:**
- Create `verify-eligibility` edge function
- Integration-ready structure (mock data initially)
- Display eligibility status: active/inactive, copay, deductible remaining
- Add eligibility check to check-in workflow

---

### Phase 4: Electronic Claims Preparation
Structure data for clearinghouse submission (EDI 837P format-ready).

**Features:**
- Create `claims` table to track claim lifecycle
- Generate claim data in structured JSON (837P-compatible fields)
- Export options: JSON, CSV for clearinghouse import
- Claim scrubbing: validate required fields before submission

---

### Phase 5: Remittance Tracking (ERA/EOB)
Track payments and adjustments from payers.

**Features:**
- Create `claim_payments` table
- Manual payment posting UI
- Link payments to claims
- Track adjustments, denials, patient responsibility
- Reconciliation reports

---

### Phase 6: Payer Directory & Fee Schedules
Manage contracted rates per payer.

**Features:**
- Create `payers` table (payer ID, name, address, phone)
- Create `fee_schedules` table (CPT code, payer, contracted rate)
- Auto-apply contracted rates on superbill creation
- Expected vs actual reimbursement tracking

---

## Technical Implementation Details

### New Database Tables

```text
patient_insurance
├── id (UUID)
├── patient_id (FK → patients)
├── is_primary (boolean)
├── payer_name (text)
├── payer_id (text)
├── member_id (text)
├── group_number (text)
├── subscriber_name (text)
├── subscriber_dob (date)
├── relationship_to_patient (self/spouse/child/other)
├── plan_type (HMO/PPO/Medicare/Medicaid/Other)
├── effective_date (date)
├── termination_date (date, nullable)
├── copay_amount (decimal)
├── deductible_amount (decimal)
└── created_at, updated_at

claims
├── id (UUID)
├── superbill_id (FK → superbills)
├── patient_id (FK → patients)
├── insurance_id (FK → patient_insurance)
├── claim_number (text)
├── status (draft/submitted/pending/paid/denied/appealed)
├── submitted_at (timestamp)
├── total_billed (decimal)
├── total_allowed (decimal)
├── total_paid (decimal)
├── patient_responsibility (decimal)
├── denial_reason (text, nullable)
├── era_data (JSONB)
└── created_at, updated_at

payers
├── id (UUID)
├── name (text)
├── payer_id (text, industry ID)
├── address, phone, fax
├── electronic_payer_id (for clearinghouse)
├── is_active (boolean)
└── created_at, updated_at

fee_schedules
├── id (UUID)
├── payer_id (FK → payers)
├── cpt_code (text)
├── description (text)
├── contracted_rate (decimal)
├── effective_date, termination_date
└── created_at, updated_at
```

### New UI Components

1. **PatientInsuranceView.tsx** - Manage patient insurance cards
2. **CMS1500Generator.tsx** - Generate printable claim forms
3. **EligibilityCheckView.tsx** - Verify insurance coverage
4. **ClaimFormView.tsx** - Create/edit claims from superbills
5. **PaymentPostingView.tsx** - Record payments and adjustments
6. **PayerManagementView.tsx** - Manage payer directory
7. **FeeScheduleView.tsx** - Manage contracted rates

### New Edge Functions

1. **verify-eligibility** - Check patient insurance status
2. **generate-cms1500** - Generate PDF claim form
3. **export-claims** - Export claims data for clearinghouse

---

## Implementation Priority

| Phase | Feature | Complexity | HIPAA Impact |
|-------|---------|------------|--------------|
| 1 | Patient Insurance Data | Medium | High - Required for any billing |
| 2 | CMS-1500 Forms | Medium | High - Paper backup for claims |
| 3 | Eligibility Verification | Medium | Medium - Reduces denials |
| 4 | Claims Preparation | High | High - Core billing workflow |
| 5 | Remittance Tracking | Medium | Medium - Revenue tracking |
| 6 | Payer/Fee Schedules | Low | Low - Optimization |

---

## Important Notes

**Clearinghouse Integration:**
Electronic claims submission to payers requires a clearinghouse (Availity, Change Healthcare, Trizetto, etc.). This plan prepares data in the correct format but actual submission would require:
- Clearinghouse account and credentials
- API integration or EDI file export
- This is typically a paid service ($50-200/month for small practices)

**HIPAA Compliance:**
All new tables will have RLS policies restricting access to the physician/practice who owns the data.

**Recommendation:**
Start with Phase 1 (Patient Insurance) and Phase 2 (CMS-1500) as these provide immediate value for practices currently doing manual billing.
