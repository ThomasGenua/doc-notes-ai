// EDI 837P Professional Claim Types
// X12 5010 Standard (005010X222A1)

export interface EDIInterchangeControl {
  senderId: string;          // ISA06 - Sender ID (up to 15 chars)
  senderQualifier: string;   // ISA05 - Sender ID Qualifier (ZZ = Mutually Defined)
  receiverId: string;        // ISA08 - Receiver ID (clearinghouse ID)
  receiverQualifier: string; // ISA07 - Receiver ID Qualifier
  controlNumber: string;     // ISA13 - 9-digit unique control number
  date: Date;                // ISA09 - Date
}

export interface EDISubmitter {
  name: string;
  npi: string;
  taxId: string;
  address: {
    street: string;
    city: string;
    state: string;
    zip: string;
  };
  phone?: string;
  contactName?: string;
}

export interface EDIPayer {
  name: string;
  electronicPayerId: string; // Payer ID for electronic routing
  address?: {
    street: string;
    city: string;
    state: string;
    zip: string;
  };
}

export interface EDIBillingProvider {
  name: string;              // Practice/Organization name
  npi: string;               // 10-digit NPI
  taxId: string;             // EIN or SSN
  taxonomyCode?: string;     // Provider taxonomy code
  address: {
    street: string;
    city: string;
    state: string;
    zip: string;
  };
  phone?: string;
}

export interface EDISubscriber {
  firstName: string;
  lastName: string;
  middleName?: string;
  memberId: string;          // Insurance member ID
  groupNumber?: string;
  dateOfBirth: Date;
  gender: 'M' | 'F' | 'U';
  address: {
    street: string;
    city: string;
    state: string;
    zip: string;
  };
  relationshipCode: string;  // 18 = Self, 01 = Spouse, 19 = Child, etc.
  payerResponsibilityCode: 'P' | 'S' | 'T'; // Primary, Secondary, Tertiary
}

export interface EDIPatient {
  firstName: string;
  lastName: string;
  middleName?: string;
  dateOfBirth: Date;
  gender: 'M' | 'F' | 'U';
  address: {
    street: string;
    city: string;
    state: string;
    zip: string;
  };
  relationshipToSubscriber: string;
}

export interface EDIClaimDetails {
  claimId: string;           // Unique claim identifier
  totalCharge: number;       // Total claim amount
  serviceDate: Date;
  placeOfService: string;    // 2-digit POS code (11 = Office, 12 = Home, etc.)
  frequencyCode: string;     // 1 = Original, 7 = Replacement, 8 = Void
  providerSignatureOnFile: boolean;
  releaseInfoCode?: 'Y' | 'I';
  providerAssignmentCode?: 'A' | 'B' | 'C';
  filingIndicator?: string;
  assignmentAccepted: 'Y' | 'N';
  priorAuthNumber?: string;
}

export interface EDIDiagnosisCode {
  code: string;              // ICD-10 code without decimal
  qualifier: 'ABK';          // ABK = ICD-10-CM Principal Diagnosis
}

export interface EDIServiceLine {
  lineNumber: number;
  cptCode: string;
  modifier1?: string;
  modifier2?: string;
  modifier3?: string;
  modifier4?: string;
  charge: number;
  units: number;
  serviceDate: Date;
  diagnosisPointers: number[]; // 1-based index to diagnosis codes
  placeOfService: string;
  renderingProviderNpi?: string;
  description?: string;
}

export interface EDI837ClaimData {
  interchange: EDIInterchangeControl;
  submitter: EDISubmitter;
  receiver: EDIPayer;
  billingProvider: EDIBillingProvider;
  subscriber: EDISubscriber;
  patient?: EDIPatient;      // Only if different from subscriber
  claim: EDIClaimDetails;
  diagnoses: EDIDiagnosisCode[];
  serviceLines: EDIServiceLine[];
}

export interface EDI837BatchData {
  interchange: EDIInterchangeControl;
  submitter: EDISubmitter;
  receiver: EDIPayer;
  claims: Array<{
    billingProvider: EDIBillingProvider;
    subscriber: EDISubscriber;
    patient?: EDIPatient;
    claim: EDIClaimDetails;
    diagnoses: EDIDiagnosisCode[];
    serviceLines: EDIServiceLine[];
  }>;
}

export interface EDIValidationError {
  field: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface EDIValidationResult {
  isValid: boolean;
  errors: EDIValidationError[];
  warnings: EDIValidationError[];
}

export interface EDIExportResult {
  success: boolean;
  content?: string;
  filename?: string;
  claimCount: number;
  errors?: string[];
}

// Place of Service Codes
export const PLACE_OF_SERVICE_CODES: Record<string, string> = {
  '11': 'Office',
  '12': 'Home',
  '21': 'Inpatient Hospital',
  '22': 'Outpatient Hospital',
  '23': 'Emergency Room - Hospital',
  '24': 'Ambulatory Surgical Center',
  '31': 'Skilled Nursing Facility',
  '32': 'Nursing Facility',
  '81': 'Independent Laboratory',
  '02': 'Telehealth',
};

// Relationship Codes (Loop 2000C SBR09)
export const RELATIONSHIP_CODES: Record<string, string> = {
  '18': 'Self',
  '01': 'Spouse',
  '19': 'Child',
  '20': 'Employee',
  '21': 'Unknown',
  '39': 'Organ Donor',
  '40': 'Cadaver Donor',
  '53': 'Life Partner',
  'G8': 'Other Relationship',
};

// Payer Responsibility Sequence Codes
export const PAYER_RESPONSIBILITY_CODES: Record<string, string> = {
  'P': 'Primary',
  'S': 'Secondary',
  'T': 'Tertiary',
};
