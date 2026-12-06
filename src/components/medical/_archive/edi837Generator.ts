// EDI 837P Professional Claim Generator
// HIPAA X12 5010 Standard (005010X222A1)

import {
  EDI837ClaimData,
  EDI837BatchData,
  EDIValidationResult,
  EDIValidationError,
  EDIExportResult,
  EDIServiceLine,
  EDIDiagnosisCode,
} from './edi';
import { validNpi, validEin, validTaxonomy } from '@/lib/usFormats';
import { format } from 'date-fns';

// Segment terminator and element separator
const SEGMENT_TERMINATOR = '~';
const ELEMENT_SEPARATOR = '*';
const SUB_ELEMENT_SEPARATOR = ':';

// Helper to format EDI segment
function seg(...elements: (string | number | undefined)[]): string {
  return elements.map(e => e?.toString() ?? '').join(ELEMENT_SEPARATOR) + SEGMENT_TERMINATOR;
}

// Format date as CCYYMMDD
function formatDate(date: Date): string {
  return format(date, 'yyyyMMdd');
}

// Format time as HHMM
function formatTime(date: Date): string {
  return format(date, 'HHmm');
}

// Pad string to specific length
function padRight(str: string, length: number): string {
  return str.padEnd(length, ' ').substring(0, length);
}

function padLeft(str: string, length: number, char = '0'): string {
  return str.padStart(length, char).substring(0, length);
}

// Clean string for EDI (remove special characters)
function cleanEDI(str: string): string {
  return str.replace(/[~*:]/g, '').toUpperCase().trim();
}

// Format phone number (just digits)
function formatPhone(phone?: string): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '').substring(0, 10);
}

// Format NPI (10 digits)
function formatNPI(npi: string): string {
  return npi.replace(/\D/g, '').substring(0, 10);
}

// Format Tax ID (9 digits, no hyphen)
function formatTaxId(taxId: string): string {
  return taxId.replace(/\D/g, '').substring(0, 9);
}

// Generate unique control number
export function generateControlNumber(): string {
  const timestamp = Date.now().toString().slice(-9);
  return padLeft(timestamp, 9, '0');
}

// Validate claim data before generating EDI
export function validateClaimForEDI(claim: EDI837ClaimData): EDIValidationResult {
  const errors: EDIValidationError[] = [];
  const warnings: EDIValidationError[] = [];

  const unsafeElement = (value: unknown): boolean => {
    if (value instanceof Date) return !Number.isFinite(value.getTime());
    if (typeof value === 'string') return /[~*:^\r\n]/.test(value);
    return Boolean(value && typeof value === 'object' && Object.values(value).some(unsafeElement));
  };
  if (!/^[A-Z0-9]{2}$/.test(claim.claim.filingIndicator ?? '') ||
      !['A','B','C'].includes(claim.claim.providerAssignmentCode ?? '') ||
      !['Y','I'].includes(claim.claim.releaseInfoCode ?? '') ||
      !['Y','N'].includes(claim.claim.assignmentAccepted)) {
    errors.push({field:'claim',message:'Check filing indicator, assignment and release particulars',severity:'error'});
  }
  if (unsafeElement(claim)) errors.push({field:'elements',message:'Invalid date or reserved X12 separator in input',severity:'error'});
  if (!/^\d{1,9}$/.test(claim.interchange.controlNumber) ||
      ![claim.interchange.senderQualifier,claim.interchange.receiverQualifier].every(q => /^[A-Z0-9]{2}$/.test(q)) ||
      ![claim.interchange.senderId,claim.interchange.receiverId].every(id => /^[\x20-\x7E]{1,15}$/.test(id))) {
    errors.push({field:'interchange',message:'Invalid interchange control or identifier',severity:'error'});
  }
  if (claim.serviceLines.some(line => line.renderingProviderNpi && !validNpi(line.renderingProviderNpi))) {
    errors.push({field:'serviceLines.renderingProviderNpi',message:'Invalid rendering provider NPI',severity:'error'});
  }
  if (claim.billingProvider.taxonomyCode && !validTaxonomy(claim.billingProvider.taxonomyCode)) {
    errors.push({field:'billingProvider.taxonomyCode',message:'Invalid provider taxonomy',severity:'error'});
  }
  const totalCents = claim.serviceLines.reduce((sum,line) => sum + Math.round(line.charge * 100),0);
  if (totalCents !== Math.round(claim.claim.totalCharge * 100)) {
    errors.push({field:'claim.totalCharge',message:'Claim total must equal the sum of service line charges',severity:'error'});
  }
  // Billing Provider validations
  if (!validNpi(claim.billingProvider.npi)) {
    errors.push({ field: 'billingProvider.npi', message: 'Valid 10-digit NPI is required', severity: 'error' });
  }
  if (!validEin(claim.billingProvider.taxId)) {
    errors.push({ field: 'billingProvider.taxId', message: 'Tax ID is required', severity: 'error' });
  }
  if (!claim.billingProvider.name) {
    errors.push({ field: 'billingProvider.name', message: 'Billing provider name is required', severity: 'error' });
  }
  if (!claim.billingProvider.address.street || !claim.billingProvider.address.city ||
      !claim.billingProvider.address.state || !claim.billingProvider.address.zip) {
    errors.push({ field: 'billingProvider.address', message: 'Complete billing provider address is required', severity: 'error' });
  }

  // Subscriber validations
  if (!claim.subscriber.memberId) {
    errors.push({ field: 'subscriber.memberId', message: 'Insurance member ID is required', severity: 'error' });
  }
  if (!claim.subscriber.firstName || !claim.subscriber.lastName) {
    errors.push({ field: 'subscriber.name', message: 'Subscriber name is required', severity: 'error' });
  }
  if (!claim.subscriber.dateOfBirth) {
    errors.push({ field: 'subscriber.dateOfBirth', message: 'Subscriber date of birth is required', severity: 'error' });
  }
  if (!claim.subscriber.address.street || !claim.subscriber.address.city ||
      !claim.subscriber.address.state || !claim.subscriber.address.zip) {
    errors.push({ field: 'subscriber.address', message: 'Complete subscriber address is required', severity: 'error' });
  }

  // Patient validations (if different from subscriber)
  if (claim.patient) {
    if (!claim.patient.firstName || !claim.patient.lastName) {
      errors.push({ field: 'patient.name', message: 'Patient name is required', severity: 'error' });
    }
    if (!claim.patient.dateOfBirth) {
      errors.push({ field: 'patient.dateOfBirth', message: 'Patient date of birth is required', severity: 'error' });
    }
  }

  // Receiver/Payer validations
  if (!claim.receiver.electronicPayerId) {
    errors.push({ field: 'receiver.electronicPayerId', message: 'Electronic Payer ID is required', severity: 'error' });
  }

  // Claim validations
  if (!claim.claim.claimId) {
    errors.push({ field: 'claim.claimId', message: 'Claim ID is required', severity: 'error' });
  }
  if (!Number.isFinite(claim.claim.totalCharge) || claim.claim.totalCharge <= 0) {
    errors.push({ field: 'claim.totalCharge', message: 'Total charge must be greater than 0', severity: 'error' });
  }

  // Diagnosis validations
  if (claim.diagnoses.length === 0) {
    errors.push({ field: 'diagnoses', message: 'At least one diagnosis code is required', severity: 'error' });
  }
  if (claim.diagnoses.length > 12) {
    errors.push({ field: 'diagnoses', message: 'At most 12 diagnoses can be represented', severity: 'error' });
  }

  // Service line validations
  if (claim.serviceLines.length === 0) {
    errors.push({ field: 'serviceLines', message: 'At least one service line is required', severity: 'error' });
  }
  claim.serviceLines.forEach((line, idx) => {
    if (!line.cptCode) {
      errors.push({ field: `serviceLines[${idx}].cptCode`, message: `Service line ${idx + 1}: CPT code is required`, severity: 'error' });
    }
    if (!Number.isFinite(line.charge) || line.charge <= 0) {
      errors.push({ field: `serviceLines[${idx}].charge`, message: `Service line ${idx + 1}: Charge must be greater than 0`, severity: 'error' });
    }
    if (!Number.isInteger(line.units) || line.units <= 0) {
      errors.push({ field: `serviceLines[${idx}].units`, message: `Service line ${idx + 1}: Units must be greater than 0`, severity: 'error' });
    }
    if (!line.diagnosisPointers.length || line.diagnosisPointers.length > 4 || line.diagnosisPointers.some(i => !Number.isInteger(i) || i < 1 || i > claim.diagnoses.length)) {
      errors.push({ field: `serviceLines[${idx}].diagnosisPointers`, message: `Service line ${idx + 1}: At least one diagnosis pointer is required`, severity: 'error' });
    }
  });

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  };
}

// Generate ISA segment (Interchange Control Header)
function generateISA(claim: EDI837ClaimData): string {
  const now = claim.interchange.date;
  return seg(
    'ISA',
    '00',                                           // ISA01 - Auth Info Qualifier
    padRight('', 10),                              // ISA02 - Auth Info (blank)
    '00',                                           // ISA03 - Security Info Qualifier
    padRight('', 10),                              // ISA04 - Security Info (blank)
    claim.interchange.senderQualifier,             // ISA05 - Sender ID Qualifier
    padRight(cleanEDI(claim.interchange.senderId), 15), // ISA06 - Sender ID
    claim.interchange.receiverQualifier,           // ISA07 - Receiver ID Qualifier
    padRight(cleanEDI(claim.interchange.receiverId), 15), // ISA08 - Receiver ID
    formatDate(now).substring(2),                  // ISA09 - Date (YYMMDD)
    formatTime(now),                               // ISA10 - Time (HHMM)
    '^',                                            // ISA11 - Repetition Separator
    '00501',                                        // ISA12 - Version
    padLeft(claim.interchange.controlNumber, 9),   // ISA13 - Control Number
    '0',                                            // ISA14 - Ack Requested
    'T',                                            // Synthetic interchange only
    ':'                                             // ISA16 - Component Separator
  );
}

// Generate GS segment (Functional Group Header)
function generateGS(claim: EDI837ClaimData, groupControlNumber: string): string {
  const now = claim.interchange.date;
  return seg(
    'GS',
    'HC',                                          // GS01 - Functional ID Code (Health Care Claim)
    cleanEDI(claim.submitter.npi || claim.interchange.senderId), // GS02 - Application Sender
    cleanEDI(claim.receiver.electronicPayerId),    // GS03 - Application Receiver
    formatDate(now),                               // GS04 - Date
    formatTime(now),                               // GS05 - Time
    groupControlNumber,                            // GS06 - Group Control Number
    'X',                                           // GS07 - Responsible Agency
    '005010X222A1'                                 // GS08 - Version
  );
}

// Generate ST segment (Transaction Set Header)
function generateST(transactionControlNumber: string): string {
  return seg('ST', '837', padLeft(transactionControlNumber, 4), '005010X222A1');
}

// Generate BHT segment (Beginning of Hierarchical Transaction)
function generateBHT(claim: EDI837ClaimData): string {
  const now = claim.interchange.date;
  return seg(
    'BHT',
    '0019',                                        // BHT01 - Hierarchical Structure Code
    '00',                                          // BHT02 - Transaction Set Purpose (00 = Original)
    cleanEDI(claim.claim.claimId).substring(0, 30), // BHT03 - Reference ID
    formatDate(now),                               // BHT04 - Date
    formatTime(now),                               // BHT05 - Time
    'CH'                                           // BHT06 - Transaction Type (CH = Chargeable)
  );
}

// Generate 1000A - Submitter Name
function generate1000A(claim: EDI837ClaimData): string[] {
  const lines: string[] = [];
  
  // NM1 - Submitter Name
  lines.push(seg(
    'NM1',
    '41',                                          // NM101 - Entity ID Code (Submitter)
    '2',                                           // NM102 - Entity Type (Organization)
    cleanEDI(claim.submitter.name),                // NM103 - Name
    '', '', '', '',                                // NM104-07 - Not used for org
    '46',                                          // NM108 - ID Code Qualifier (Electronic Transmitter ID)
    cleanEDI(claim.submitter.npi)                  // NM109 - ID Code
  ));

  // PER - Submitter Contact
  if (claim.submitter.contactName || claim.submitter.phone) {
    lines.push(seg(
      'PER',
      'IC',                                        // PER01 - Contact Function (Info Contact)
      cleanEDI(claim.submitter.contactName || claim.submitter.name),
      'TE',                                        // PER03 - Phone qualifier
      formatPhone(claim.submitter.phone)
    ));
  }

  return lines;
}

// Generate 1000B - Receiver Name
function generate1000B(claim: EDI837ClaimData): string[] {
  return [
    seg(
      'NM1',
      '40',                                        // NM101 - Receiver
      '2',                                         // NM102 - Organization
      cleanEDI(claim.receiver.name),
      '', '', '', '',
      '46',                                        // NM108 - Electronic Transmitter ID
      cleanEDI(claim.receiver.electronicPayerId)
    )
  ];
}

// Generate 2000A - Billing Provider Hierarchical Level
function generate2000A(claim: EDI837ClaimData, hlCounter: number): string[] {
  const lines: string[] = [];
  const bp = claim.billingProvider;

  // HL - Hierarchical Level (Billing Provider)
  lines.push(seg('HL', hlCounter.toString(), '', '20', '1'));

  // PRV - Provider Info (if taxonomy code exists)
  if (bp.taxonomyCode) {
    lines.push(seg('PRV', 'BI', 'PXC', bp.taxonomyCode));
  }

  // NM1 - Billing Provider Name
  lines.push(seg(
    'NM1',
    '85',                                          // Billing Provider
    '2',                                           // Organization
    cleanEDI(bp.name),
    '', '', '', '',
    'XX',                                          // NPI qualifier
    formatNPI(bp.npi)
  ));

  // N3 - Address
  lines.push(seg('N3', cleanEDI(bp.address.street)));

  // N4 - City, State, Zip
  lines.push(seg('N4', cleanEDI(bp.address.city), bp.address.state.toUpperCase(), bp.address.zip.replace(/\D/g, '')));

  // REF - Tax ID
  lines.push(seg('REF', 'EI', formatTaxId(bp.taxId)));

  // PER - Contact (optional)
  if (bp.phone) {
    lines.push(seg('PER', 'IC', cleanEDI(bp.name), 'TE', formatPhone(bp.phone)));
  }

  return lines;
}

// Generate 2000B - Subscriber Hierarchical Level
function generate2000B(claim: EDI837ClaimData, hlCounter: number, parentHL: number): string[] {
  const lines: string[] = [];
  const sub = claim.subscriber;
  const hasPatient = claim.patient && claim.subscriber.relationshipCode !== '18';

  // HL - Hierarchical Level (Subscriber)
  lines.push(seg('HL', hlCounter.toString(), parentHL.toString(), '22', hasPatient ? '1' : '0'));

  // SBR - Subscriber Info
  lines.push(seg(
    'SBR',
    sub.payerResponsibilityCode,                   // SBR01 - Payer Responsibility
    hasPatient ? '' : sub.relationshipCode,     // The dependent relationship belongs in PAT01.
    sub.groupNumber || '',                         // SBR03 - Group Number
    '', '', '', '', '',
    claim.claim.filingIndicator || ''              // SBR09 - Claim Filing Indicator
  ));

  // NM1 - Subscriber Name
  lines.push(seg(
    'NM1',
    'IL',                                          // Insured/Subscriber
    '1',                                           // Person
    cleanEDI(sub.lastName),
    cleanEDI(sub.firstName),
    sub.middleName ? cleanEDI(sub.middleName).charAt(0) : '',
    '', '',
    'MI',                                          // Member ID qualifier
    cleanEDI(sub.memberId)
  ));

  // N3 - Address
  lines.push(seg('N3', cleanEDI(sub.address.street)));

  // N4 - City, State, Zip
  lines.push(seg('N4', cleanEDI(sub.address.city), sub.address.state.toUpperCase(), sub.address.zip.replace(/\D/g, '')));

  // DMG - Demographics
  lines.push(seg('DMG', 'D8', formatDate(sub.dateOfBirth), sub.gender));

  return lines;
}

// Generate 2000C - Patient Hierarchical Level (if different from subscriber)
function generate2000C(claim: EDI837ClaimData, hlCounter: number, parentHL: number): string[] {
  if (!claim.patient || claim.subscriber.relationshipCode === '18') {
    return [];
  }

  const lines: string[] = [];
  const pat = claim.patient;

  // HL - Hierarchical Level (Patient)
  lines.push(seg('HL', hlCounter.toString(), parentHL.toString(), '23', '0'));

  // PAT - Patient Info
  lines.push(seg('PAT', pat.relationshipToSubscriber));

  // NM1 - Patient Name
  lines.push(seg(
    'NM1',
    'QC',                                          // Patient
    '1',                                           // Person
    cleanEDI(pat.lastName),
    cleanEDI(pat.firstName),
    pat.middleName ? cleanEDI(pat.middleName).charAt(0) : ''
  ));

  // N3 - Address
  lines.push(seg('N3', cleanEDI(pat.address.street)));

  // N4 - City, State, Zip
  lines.push(seg('N4', cleanEDI(pat.address.city), pat.address.state.toUpperCase(), pat.address.zip.replace(/\D/g, '')));

  // DMG - Demographics
  lines.push(seg('DMG', 'D8', formatDate(pat.dateOfBirth), pat.gender));

  return lines;
}

// Generate 2010BB - Payer Name
function generate2010BB(claim: EDI837ClaimData): string[] {
  const lines: string[] = [];
  const payer = claim.receiver;

  // NM1 - Payer Name
  lines.push(seg(
    'NM1',
    'PR',                                          // Payer
    '2',                                           // Organization
    cleanEDI(payer.name),
    '', '', '', '',
    'PI',                                          // Payer ID qualifier
    cleanEDI(payer.electronicPayerId)
  ));

  // N3/N4 - Payer Address (if available)
  if (payer.address) {
    lines.push(seg('N3', cleanEDI(payer.address.street)));
    lines.push(seg('N4', cleanEDI(payer.address.city), payer.address.state.toUpperCase(), payer.address.zip.replace(/\D/g, '')));
  }

  return lines;
}

// Generate 2300 - Claim Information
function generate2300(claim: EDI837ClaimData): string[] {
  const lines: string[] = [];
  const clm = claim.claim;

  // CLM - Claim
  const facilityCode = `${clm.placeOfService}${SUB_ELEMENT_SEPARATOR}B${SUB_ELEMENT_SEPARATOR}${clm.frequencyCode}`;
  lines.push(seg(
    'CLM',
    cleanEDI(clm.claimId).substring(0, 20),        // CLM01 - Claim ID
    clm.totalCharge.toFixed(2),                    // CLM02 - Total Charge
    '', '',                                        // CLM03-04 - Not used
    facilityCode,                                  // CLM05 - Facility/Location
    clm.providerSignatureOnFile ? 'Y' : 'N',       // CLM06 - Provider signature
    clm.providerAssignmentCode || '',              // CLM07 - Provider assignment
    clm.assignmentAccepted,                        // CLM08 - Benefit assignment
    clm.releaseInfoCode || ''                      // CLM09 - Release of info
  ));

  // DTP - Service Date
  lines.push(seg('DTP', '472', 'D8', formatDate(clm.serviceDate)));

  // Prior Auth (if exists)
  if (clm.priorAuthNumber) {
    lines.push(seg('REF', 'G1', cleanEDI(clm.priorAuthNumber)));
  }

  // HI - Diagnosis Codes
  const diagnosisSegments = generateDiagnosisCodes(claim.diagnoses);
  lines.push(...diagnosisSegments);

  return lines;
}

// Generate HI segments for diagnosis codes
function generateDiagnosisCodes(diagnoses: EDIDiagnosisCode[]): string[] {
  if (diagnoses.length === 0) return [];

  const lines: string[] = [];
  
  // First HI segment with principal diagnosis
  const firstDiag = diagnoses[0];
  let hiLine = `HI*${firstDiag.qualifier}${SUB_ELEMENT_SEPARATOR}${cleanEDI(firstDiag.code).replace('.', '')}`;
  
  // Add remaining diagnoses (up to 11 more on first HI, then additional HI if needed)
  for (let i = 1; i < Math.min(diagnoses.length, 12); i++) {
    hiLine += `*ABF${SUB_ELEMENT_SEPARATOR}${cleanEDI(diagnoses[i].code).replace('.', '')}`;
  }
  
  lines.push(hiLine + SEGMENT_TERMINATOR);

  return lines;
}

// Generate 2400 - Service Lines
function generate2400(serviceLines: EDIServiceLine[]): string[] {
  const lines: string[] = [];

  serviceLines.forEach((sl) => {
    // LX - Line Number
    lines.push(seg('LX', sl.lineNumber.toString()));

    // SV1 - Professional Service
    let procedureCode = `HC${SUB_ELEMENT_SEPARATOR}${cleanEDI(sl.cptCode)}`;
    if (sl.modifier1) procedureCode += SUB_ELEMENT_SEPARATOR + cleanEDI(sl.modifier1);
    if (sl.modifier2) procedureCode += SUB_ELEMENT_SEPARATOR + cleanEDI(sl.modifier2);
    if (sl.modifier3) procedureCode += SUB_ELEMENT_SEPARATOR + cleanEDI(sl.modifier3);
    if (sl.modifier4) procedureCode += SUB_ELEMENT_SEPARATOR + cleanEDI(sl.modifier4);

    const diagPointers = sl.diagnosisPointers.join(SUB_ELEMENT_SEPARATOR);

    lines.push(seg(
      'SV1',
      procedureCode,                               // SV101 - CPT code
      sl.charge.toFixed(2),                        // SV102 - Charge
      'UN',                                        // SV103 - Unit qualifier
      sl.units.toString(),                         // SV104 - Units
      '',                                          // SV105 - POS (use claim level)
      '',                                          // SV106 - Not used
      diagPointers                                 // SV107 - Diagnosis pointers
    ));

    // DTP - Service Date
    lines.push(seg('DTP', '472', 'D8', formatDate(sl.serviceDate)));

    // Rendering Provider NPI (if different from billing)
    if (sl.renderingProviderNpi) {
      lines.push(seg('NM1', '82', '1', '', '', '', '', '', 'XX', formatNPI(sl.renderingProviderNpi)));
    }
  });

  return lines;
}

// Generate complete 837P for a single claim
export function generateEDI837P(claim: EDI837ClaimData): EDIExportResult {
  const validation = validateClaimForEDI(claim);
  if (!validation.isValid) {
    return {
      success: false,
      claimCount: 0,
      errors: validation.errors.map(e => `${e.field}: ${e.message}`),
    };
  }

  const lines: string[] = [];
  let segmentCount = 0;
  const groupControlNumber = generateControlNumber();
  const transactionControlNumber = '0001';

  // Interchange Header
  lines.push(generateISA(claim));

  // Functional Group Header
  lines.push(generateGS(claim, groupControlNumber));

  // Transaction Set Header
  lines.push(generateST(transactionControlNumber));
  segmentCount++;

  // BHT
  lines.push(generateBHT(claim));
  segmentCount++;

  // 1000A - Submitter
  const submitterLines = generate1000A(claim);
  lines.push(...submitterLines);
  segmentCount += submitterLines.length;

  // 1000B - Receiver
  const receiverLines = generate1000B(claim);
  lines.push(...receiverLines);
  segmentCount += receiverLines.length;

  // Hierarchical levels
  let hlCounter = 1;

  // 2000A - Billing Provider
  const billingLines = generate2000A(claim, hlCounter);
  lines.push(...billingLines);
  segmentCount += billingLines.length;
  const billingHL = hlCounter;
  hlCounter++;

  // 2000B - Subscriber
  const subscriberLines = generate2000B(claim, hlCounter, billingHL);
  lines.push(...subscriberLines);
  segmentCount += subscriberLines.length;
  const subscriberHL = hlCounter;
  hlCounter++;

  // 2010BB belongs to the subscriber, before any dependent hierarchy.
  const payerLines = generate2010BB(claim);
  lines.push(...payerLines);
  segmentCount += payerLines.length;

  const patientLines = generate2000C(claim, hlCounter, subscriberHL);
  if (patientLines.length > 0) {
    lines.push(...patientLines);
    segmentCount += patientLines.length;
    hlCounter++;
  }

  // 2300 - Claim Info
  const claimLines = generate2300(claim);
  lines.push(...claimLines);
  segmentCount += claimLines.length;

  // 2400 - Service Lines
  const serviceLines = generate2400(claim.serviceLines);
  lines.push(...serviceLines);
  segmentCount += serviceLines.length;

  // Transaction Set Trailer
  segmentCount++; // Include SE in count
  lines.push(seg('SE', segmentCount.toString(), padLeft(transactionControlNumber, 4)));

  // Functional Group Trailer
  lines.push(seg('GE', '1', groupControlNumber));

  // Interchange Trailer
  lines.push(seg('IEA', '1', padLeft(claim.interchange.controlNumber, 9)));

  const content = lines.join('\n');
  const filename = `837P_${claim.claim.claimId}_${formatDate(new Date())}.edi`;

  return {
    success: true,
    content,
    filename,
    claimCount: 1,
  };
}

// Generate batch 837P for multiple claims
export function generateBatchEDI837P(batch: EDI837BatchData): EDIExportResult {
  const errors: string[] = [];
  
  if (!batch.claims.length || batch.claims.length > 9999) return {success:false, claimCount:0, errors:['Expected 1 to 9999 claims']};
  // Validate all claims first
  batch.claims.forEach((claim, idx) => {
    const fullClaim: EDI837ClaimData = {
      interchange: batch.interchange,
      submitter: batch.submitter,
      receiver: batch.receiver,
      ...claim,
    };
    const validation = validateClaimForEDI(fullClaim);
    if (!validation.isValid) {
      validation.errors.forEach(e => {
        errors.push(`Claim ${idx + 1}: ${e.field} - ${e.message}`);
      });
    }
  });

  if (errors.length > 0) {
    return {
      success: false,
      claimCount: 0,
      errors,
    };
  }

  const lines: string[] = [];
  let totalSegments = 0;
  const groupControlNumber = generateControlNumber();

  // Interchange Header
  lines.push(generateISA({
    interchange: batch.interchange,
    submitter: batch.submitter,
    receiver: batch.receiver,
    billingProvider: batch.claims[0].billingProvider,
    subscriber: batch.claims[0].subscriber,
    claim: batch.claims[0].claim,
    diagnoses: batch.claims[0].diagnoses,
    serviceLines: batch.claims[0].serviceLines,
  }));

  // Functional Group Header
  lines.push(generateGS({
    interchange: batch.interchange,
    submitter: batch.submitter,
    receiver: batch.receiver,
    billingProvider: batch.claims[0].billingProvider,
    subscriber: batch.claims[0].subscriber,
    claim: batch.claims[0].claim,
    diagnoses: batch.claims[0].diagnoses,
    serviceLines: batch.claims[0].serviceLines,
  }, groupControlNumber));

  // Generate each claim as a transaction set
  batch.claims.forEach((claim, idx) => {
    const transactionNumber = padLeft((idx + 1).toString(), 4);
    const fullClaim: EDI837ClaimData = {
      interchange: batch.interchange,
      submitter: batch.submitter,
      receiver: batch.receiver,
      ...claim,
    };

    let segmentCount = 0;

    // ST
    lines.push(generateST(transactionNumber));
    segmentCount++;

    // BHT
    lines.push(generateBHT(fullClaim));
    segmentCount++;

    // 1000A & 1000B
    const submitterLines = generate1000A(fullClaim);
    lines.push(...submitterLines);
    segmentCount += submitterLines.length;

    const receiverLines = generate1000B(fullClaim);
    lines.push(...receiverLines);
    segmentCount += receiverLines.length;

    // HL levels
    let hlCounter = 1;

    const billingLines = generate2000A(fullClaim, hlCounter);
    lines.push(...billingLines);
    segmentCount += billingLines.length;
    const billingHL = hlCounter;
    hlCounter++;

    const subscriberLines = generate2000B(fullClaim, hlCounter, billingHL);
    lines.push(...subscriberLines);
    segmentCount += subscriberLines.length;
    const subscriberHL = hlCounter;
    hlCounter++;

    const payerLines = generate2010BB(fullClaim);
    lines.push(...payerLines);
    segmentCount += payerLines.length;

    const patientLines = generate2000C(fullClaim, hlCounter, subscriberHL);
    if (patientLines.length > 0) {
      lines.push(...patientLines);
      segmentCount += patientLines.length;
      hlCounter++;
    }

    const claimLines = generate2300(fullClaim);
    lines.push(...claimLines);
    segmentCount += claimLines.length;

    const serviceLineData = generate2400(claim.serviceLines);
    lines.push(...serviceLineData);
    segmentCount += serviceLineData.length;

    // SE
    segmentCount++;
    lines.push(seg('SE', segmentCount.toString(), transactionNumber));
    totalSegments += segmentCount;
  });

  // GE
  lines.push(seg('GE', batch.claims.length.toString(), groupControlNumber));

  // IEA
  lines.push(seg('IEA', '1', padLeft(batch.interchange.controlNumber, 9)));

  const content = lines.join('\n');
  const filename = `837P_BATCH_${formatDate(new Date())}_${batch.claims.length}claims.edi`;

  return {
    success: true,
    content,
    filename,
    claimCount: batch.claims.length,
  };
}

// Export to JSON format (for API-based clearinghouses)
export function exportClaimAsJSON(claim: EDI837ClaimData): EDIExportResult {
  const validation = validateClaimForEDI(claim);
  if (!validation.isValid) {
    return {
      success: false,
      claimCount: 0,
      errors: validation.errors.map(e => `${e.field}: ${e.message}`),
    };
  }

  const content = JSON.stringify(claim, null, 2);
  const filename = `837P_${claim.claim.claimId}_${formatDate(new Date())}.json`;

  return {
    success: true,
    content,
    filename,
    claimCount: 1,
  };
}
