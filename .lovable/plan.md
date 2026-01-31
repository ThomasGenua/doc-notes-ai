
# EDI 837P File Export Implementation Plan

## Overview
Add the capability to generate EDI 837P (Professional Claim) files from existing claims data for electronic submission to clearinghouses. The 837P is the HIPAA-mandated standard format for submitting professional healthcare claims electronically.

## Current State Analysis
The project already has:
- **Claims table** with full lifecycle tracking (draft, submitted, pending, paid, denied, appealed)
- **Patient insurance table** with member ID, group number, payer info, subscriber details
- **Payers table** with electronic_payer_id field (designed for clearinghouse routing)
- **Superbills** with ICD-10 diagnosis codes and CPT procedure codes
- **Practices table** with NPI and Tax ID
- **CMS-1500 PDF generator** utility that can serve as reference for data mapping

## Implementation Components

### 1. EDI 837P Generator Utility
Create `src/utils/edi837Generator.ts` - a utility that constructs valid X12 837P formatted files.

**Key EDI Segments to implement:**
- **ISA** - Interchange Control Header (sender/receiver IDs, control numbers)
- **GS** - Functional Group Header (application sender/receiver codes)
- **ST** - Transaction Set Header (837 identifier)
- **BHT** - Beginning of Hierarchical Transaction
- **NM1** - Name segments (billing provider, subscriber, patient)
- **N3/N4** - Address segments
- **DMG** - Demographic information
- **SBR** - Subscriber information
- **CLM** - Claim information (claim ID, total charge, facility code)
- **HI** - Health Care Diagnosis Codes
- **LX** - Service Line Number
- **SV1** - Professional Service (CPT code, charge, units)
- **DTP** - Date/Time Period
- **SE** - Transaction Set Trailer
- **GE** - Functional Group Trailer
- **IEA** - Interchange Control Trailer

**Data structure input:**
```text
EDI837ClaimData
├── Interchange Control Data
│   ├── senderId
│   ├── receiverId (clearinghouse ID)
│   └── controlNumber
├── Submitter Information
│   ├── name, NPI, taxId
│   └── address, phone
├── Receiver (Payer) Information
│   ├── payerName, electronicPayerId
│   └── address
├── Billing Provider
│   ├── practiceName, NPI, taxId
│   └── address, phone
├── Subscriber (Insurance Holder)
│   ├── name, memberId, groupNumber
│   ├── address, dateOfBirth
│   └── relationshipCode
├── Patient (if different from subscriber)
│   ├── name, dateOfBirth, gender
│   └── address
├── Claim Details
│   ├── claimId, totalCharge
│   ├── serviceDate, placeOfService
│   └── frequencyCode
├── Diagnosis Codes (up to 12)
│   └── Array of ICD-10 codes
└── Service Lines
    ├── CPT code, modifier
    ├── charge, units
    └── diagnosis pointers
```

### 2. Export Claims UI Component
Create `src/components/medical/EDIExportView.tsx` for batch export functionality.

**Features:**
- Select multiple claims for batch export
- Filter by status (ready for submission = finalized claims)
- Validate claims before export (check required fields)
- Generate single or batch 837P files
- Download as `.edi` or `.x12` file
- Option to export as structured JSON for debugging

### 3. Claims View Integration
Update `ClaimFormView.tsx` to add export button for individual claims.

**Add to existing UI:**
- "Export 837P" button for each claim with status "submitted" or ready
- Pre-submission validation with error messages
- Batch selection checkbox for multi-claim export

### 4. Validation Service
Create claim validation logic to ensure data completeness before 837P generation.

**Required validations:**
- Patient demographics complete (name, DOB, gender, address)
- Insurance information present (member ID, payer)
- Billing provider info (NPI, Tax ID required)
- At least one diagnosis code
- At least one service line with valid CPT
- Dates in valid format

---

## Technical Details

### EDI 837P File Structure
The 837P follows X12 standard with specific segment ordering:

```text
ISA*00*          *00*          *ZZ*SENDER...    *IEA*1*000000001~
  GS*HC*SENDER*RECEIVER*20260131*1200*1*X*005010X222A1~
    ST*837*0001*005010X222A1~
      BHT*0019*00*CLAIMID*20260131*1200*CH~
      NM1*41*2*BILLING PROVIDER NAME*****XX*1234567890~
      PER*IC*CONTACT NAME*TE*5551234567~
      NM1*40*2*PAYER NAME*****PI*PAYERID~
      HL*1**20*1~  (Billing Provider Level)
      HL*2*1*22*1~ (Subscriber Level)
      SBR*P*18*GROUPNUM******MC~
      NM1*IL*1*LASTNAME*FIRSTNAME****MI*MEMBERID~
      N3*123 MAIN ST~
      N4*CITY*ST*12345~
      DMG*D8*19800101*M~
      HL*3*2*23*0~ (Patient Level - if different from subscriber)
      CLM*CLAIMID*150*****11:B:1*Y*A*Y~
      HI*ABK:J069~  (Diagnosis)
      LX*1~
      SV1*HC:99213*95*UN*1***1~
      DTP*472*D8*20260115~
    SE*XX*0001~
  GE*1*1~
IEA*1*000000001~
```

### New Files to Create

1. **src/utils/edi837Generator.ts**
   - `generateEDI837P(claims: EDI837ClaimData[]): string`
   - `validateClaimForEDI(claim): ValidationResult`
   - `formatEDISegment(...elements): string`
   - `generateControlNumbers(): ControlNumbers`

2. **src/components/medical/EDIExportView.tsx**
   - Batch claim selection UI
   - Validation results display
   - Export button with file download
   - Export history/log

3. **src/types/edi.ts**
   - TypeScript interfaces for EDI data structures

### Files to Modify

1. **src/components/medical/ClaimFormView.tsx**
   - Add "Export EDI" button to claim actions
   - Add validation status indicator

2. **src/components/medical/Sidebar.tsx**
   - Add "EDI Export" navigation item under Billing section

3. **src/types/medical.ts**
   - Add 'edi-export' to ViewType union

4. **src/pages/Index.tsx**
   - Add EDIExportView route handler

### Export Options

The generator will support multiple output formats:
1. **Standard 837P (.edi)** - Raw X12 format for clearinghouse upload
2. **JSON Export** - Structured data for API-based clearinghouse integration
3. **CSV Summary** - Human-readable summary for records

---

## User Workflow

1. Create claims from superbills (existing flow)
2. Navigate to Billing → EDI Export
3. Select claims ready for submission
4. Click "Validate Selected" to check data completeness
5. Fix any validation errors (missing NPI, patient address, etc.)
6. Click "Generate 837P" to create the file
7. Download the .edi file
8. Upload to clearinghouse portal (external step)
9. Mark claims as "submitted" in the system

---

## Important Notes

**Clearinghouse Requirements:**
- Each clearinghouse has specific sender/receiver ID requirements
- The electronic_payer_id in the payers table maps to the payer routing in the 837P
- Control numbers must be unique per submission batch
- Production use requires clearinghouse enrollment and testing

**Compliance:**
- 837P follows HIPAA X12 5010 standards
- File format is 005010X222A1 (Professional Claims)
- All PHI handling follows existing RLS security model

**Limitations:**
- This generates the file format only; actual submission requires clearinghouse account
- No real-time status tracking (that would require clearinghouse API integration)
- Initial implementation covers primary insurance claims only
