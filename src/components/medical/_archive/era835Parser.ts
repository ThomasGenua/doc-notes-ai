// X12 835 Electronic Remittance Advice Parser

export interface ERA835Payment {
  traceNumber: string;
  checkEftNumber: string;
  paymentDate: string;
  paymentAmount: number;
  payerName: string;
  payeeName: string;
  claims: ERA835Claim[];
}

export interface ERA835Claim {
  claimNumber: string;
  patientName: string;
  serviceDate: string;
  chargedAmount: number;
  paidAmount: number;
  patientResponsibility: number;
  adjustments: ERA835Adjustment[];
  serviceLine: ERA835ServiceLine[];
  status: 'paid' | 'denied' | 'partial';
  denialCode?: string;
  denialReason?: string;
}

export interface ERA835Adjustment {
  groupCode: string;
  reasonCode: string;
  amount: number;
  quantity?: number;
  description?: string;
}

export interface ERA835ServiceLine {
  procedureCode: string;
  chargedAmount: number;
  paidAmount: number;
  adjustments: ERA835Adjustment[];
}

// Common CARC (Claim Adjustment Reason Codes) descriptions
const CARC_DESCRIPTIONS: Record<string, string> = {
  '1': 'Deductible Amount',
  '2': 'Coinsurance Amount',
  '3': 'Co-payment Amount',
  '4': 'The procedure code is inconsistent with the modifier used',
  '5': 'The procedure code/bill type is inconsistent with the place of service',
  '16': 'Claim/service lacks information or has submission errors',
  '18': 'Exact duplicate claim/service',
  '22': 'This care may be covered by another payer per coordination of benefits',
  '23': 'The impact of prior payer(s) adjudication including payments and/or adjustments',
  '27': 'Expenses incurred after coverage terminated',
  '29': 'The time limit for filing has expired',
  '31': 'Patient cannot be identified as our insured',
  '32': 'Our records indicate that this dependent is not an eligible dependent',
  '33': 'Insured has no dependent coverage',
  '35': 'Lifetime benefit maximum has been reached',
  '39': 'Services denied at the time authorization/pre-certification was requested',
  '45': 'Charge exceeds fee schedule/maximum allowable',
  '50': 'These are non-covered services because this is not deemed a medical necessity',
  '96': 'Non-covered charge(s)',
  '97': 'The benefit for this service is included in the payment/allowance for another service/procedure',
  '109': 'Claim/service not covered by this payer/contractor',
  '119': 'Benefit maximum for this time period or occurrence has been reached',
  'A1': 'Claim/service denied. At least one Remark Code must be provided',
  'A6': 'Prior hospitalization or 30 day transfer requirement not met',
  'B1': 'Non-covered visits',
  'B4': 'Late filing penalty',
  'CO': 'Contractual Obligation',
  'OA': 'Other Adjustment',
  'PI': 'Payer Initiated Reduction',
  'PR': 'Patient Responsibility',
};

// Group Code descriptions
const GROUP_CODE_DESCRIPTIONS: Record<string, string> = {
  'CO': 'Contractual Obligation',
  'CR': 'Correction and Reversal',
  'OA': 'Other Adjustment',
  'PI': 'Payer Initiated Reduction',
  'PR': 'Patient Responsibility',
};

export function parseERA835(content: string): ERA835Payment | null {
  try {
    const file = content.trimStart();
    if (!file.startsWith('ISA') || file.length < 106) return null;
    const elementDelimiter = file[3], subElementDelimiter = file[104], segmentDelimiter = file[105];
    if (!file.trimEnd().endsWith(segmentDelimiter)) return null;
    if (new Set([elementDelimiter,subElementDelimiter,segmentDelimiter,file[82]]).size !== 4) return null;
    const segments = file.trimEnd().split(segmentDelimiter).map(s => s.trim()).filter(Boolean);
    const parts = segments.map(s => s.split(elementDelimiter));
    const [isa, gs, st] = parts;
    const [se, ge, iea] = parts.slice(-3);
    if (isa?.length !== 17 || gs?.[0] !== 'GS' || gs?.[1] !== 'HP' || gs[8] !== '005010X221A1' || st?.[0] !== 'ST' || st[1] !== '835'
      || se?.[0] !== 'SE' || se[2] !== st[2] || Number(se[1]) !== segments.length - 4
      || ge?.[0] !== 'GE' || ge[1] !== '1' || ge[2] !== gs[6]
      || iea?.[0] !== 'IEA' || iea[1] !== '1' || iea[2] !== isa[13]
      || parts.filter(p=>p[0]==='ST').length !== 1 || parts.filter(p=>p[0]==='BPR').length !== 1) return null;
    function amount(raw: string | undefined) {
      if (!raw || !/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw))) throw new Error('Invalid amount');
      return Number(raw);
    }

    const payment: ERA835Payment = {
      traceNumber: '',
      checkEftNumber: '',
      paymentDate: '',
      paymentAmount: 0,
      payerName: '',
      payeeName: '',
      claims: [],
    };

    let currentClaim: ERA835Claim | null = null;
    let currentServiceLine: ERA835ServiceLine | null = null;

    for (const segment of segments) {
      const elements = segment.split(elementDelimiter);
      const segmentId = elements[0]?.trim();

      switch (segmentId) {
        case 'BPR': // Financial Information
          payment.paymentAmount = amount(elements[2]);
          payment.paymentDate = formatDate(elements[16]);
          payment.checkEftNumber = elements[4] === 'CHK' ? 'Check' : 'EFT';
          break;

        case 'TRN': // Trace Number
          payment.traceNumber = elements[2] || '';
          break;

        case 'N1': { // Name segments
          const entityCode = elements[1];
          const name = elements[2] || '';
          if (entityCode === 'PR') {
            payment.payerName = name;
          } else if (entityCode === 'PE') {
            payment.payeeName = name;
          }
          break;
        }

        case 'CLP': { // Claim Payment Information
          // Save previous claim if exists
          if (currentClaim) {
            if (currentServiceLine) {
              currentClaim.serviceLine.push(currentServiceLine);
              currentServiceLine = null;
            }
            payment.claims.push(currentClaim);
          }

          const chargedAmount = amount(elements[3]);
          const paidAmount = amount(elements[4]);
          const patientResp = elements[5] ? amount(elements[5]) : 0;
          const claimStatus = elements[2] || '';
          
          currentClaim = {
            claimNumber: elements[1] || '',
            patientName: '',
            serviceDate: '',
            chargedAmount,
            paidAmount,
            patientResponsibility: patientResp,
            adjustments: [],
            serviceLine: [],
            status: getClaimStatus(claimStatus, paidAmount, chargedAmount),
          };
          break;
        }

        case 'NM1': // Individual/Organization Name
          if (currentClaim && elements[1] === 'QC') {
            // Patient name
            const lastName = elements[3] || '';
            const firstName = elements[4] || '';
            currentClaim.patientName = `${firstName} ${lastName}`.trim();
          }
          break;

        case 'DTM': // Date/Time Reference
          if (currentClaim && elements[1] === '232') {
            currentClaim.serviceDate = formatDate(elements[2]);
          }
          break;

        case 'CAS': // Claim Adjustment
          if (currentClaim) {
            const groupCode = elements[1] || '';
            // CAS segment can have multiple adjustments (up to 6)
            for (let i = 2; i < elements.length; i += 3) {
              const reasonCode = elements[i];
              const adjustmentAmount = amount(elements[i + 1]);
              if (!reasonCode) return null;
              if (reasonCode) {
                const adjustment: ERA835Adjustment = {
                  groupCode,
                  reasonCode,
                  amount: adjustmentAmount,
                  ...(elements[i+2] ? { quantity: amount(elements[i+2]) } : {}),
                  description: CARC_DESCRIPTIONS[reasonCode] || GROUP_CODE_DESCRIPTIONS[groupCode] || 'Adjustment',
                };
                
                if (currentServiceLine) {
                  currentServiceLine.adjustments.push(adjustment);
                } else {
                  currentClaim.adjustments.push(adjustment);
                }

                // Track denial codes
                if (groupCode === 'CO' && (reasonCode === '4' || reasonCode === '16' || reasonCode === '50' || reasonCode === '96' || reasonCode === '109')) {
                  currentClaim.denialCode = reasonCode;
                  currentClaim.denialReason = CARC_DESCRIPTIONS[reasonCode];
                }
              }
            }
          }
          break;

        case 'SVC': // Service Line
          if (currentClaim) {
            // Save previous service line
            if (currentServiceLine) {
              currentClaim.serviceLine.push(currentServiceLine);
            }

            // Parse procedure code from composite element
            const procedureComposite = elements[1]?.split(subElementDelimiter) || [];
            const procedureCode = procedureComposite[1] || procedureComposite[0] || '';
            
            currentServiceLine = {
              procedureCode,
              chargedAmount: amount(elements[2]),
              paidAmount: amount(elements[3]),
              adjustments: [],
            };
          }
          break;
      }
    }

    // Don't forget the last claim and service line
    if (currentClaim) {
      if (currentServiceLine) {
        currentClaim.serviceLine.push(currentServiceLine);
      }
      payment.claims.push(currentClaim);
    }

    return payment;
  } catch {
    return null;
  }
}

function formatDate(dateStr: string | undefined): string {
  if (!dateStr || dateStr.length < 8) return '';
  // CCYYMMDD format
  const year = dateStr.substring(0, 4);
  const month = dateStr.substring(4, 6);
  const day = dateStr.substring(6, 8);
  return `${year}-${month}-${day}`;
}

function getClaimStatus(statusCode: string, paidAmount: number, chargedAmount: number): 'paid' | 'denied' | 'partial' {
  // Status codes: 1=Processed as Primary, 2=Processed as Secondary, 3=Processed as Tertiary, 4=Denied, 19=Processed as Primary, forwarded to additional payer(s), 20=Processed as Secondary, forwarded to additional payer(s), 21=Processed as Tertiary, forwarded to additional payer(s), 22=Reversal of Previous Payment, 23=Not Our Claim, forwarded to Additional Payer(s), 25=Rejected Primary Claim

  if (statusCode === '4' || statusCode === '22' || statusCode === '25') {
    return 'denied';
  }
  
  if (paidAmount === 0) {
    return 'denied';
  }
  
  if (paidAmount < chargedAmount * 0.9) {
    return 'partial';
  }
  
  return 'paid';
}

export function generateSampleERA835(): string {
  // Generate a sample 835 file for testing
  const today = new Date();
  const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '');
  
  return `ISA*00*          *00*          *ZZ*PAYERID        *ZZ*PROVIDERID     *${dateStr.slice(2)}*1200*^*00501*000000001*0*P*:~
GS*HP*PAYERID*PROVIDERID*${dateStr}*1200*1*X*005010X221A1~
ST*835*0001~
BPR*I*1000.00*C*ACH*CTX*01*999999999*DA*123456789**01*999888777*DA*987654321*${dateStr}~
TRN*1*TRACE123456*1999999999~
REF*EV*ABC123~
DTM*405*${dateStr}~
N1*PR*SAMPLE INSURANCE COMPANY~
N3*123 INSURANCE WAY~
N4*INSURANCEVILLE*CA*90210~
N1*PE*SAMPLE MEDICAL PRACTICE*XX*1234567890~
N3*456 MEDICAL DRIVE~
N4*MEDTOWN*CA*90211~
LX*1~
CLP*CLM001*1*500.00*400.00*50.00*12*1234567890123*11*1~
NM1*QC*1*JOHNSON*EMILY****MI*MEM12345~
DTM*232*${dateStr}~
DTM*233*${dateStr}~
SVC*HC:99213*150.00*120.00**1~
DTM*472*${dateStr}~
CAS*PR*3*30.00~
SVC*HC:99214*200.00*160.00**1~
DTM*472*${dateStr}~
CAS*CO*45*20.00~
CAS*PR*1*20.00~
SVC*HC:85025*150.00*120.00**1~
DTM*472*${dateStr}~
CAS*CO*45*30.00~
CLP*CLM002*1*750.00*600.00*75.00*12*9876543210987*11*1~
NM1*QC*1*CHEN*MICHAEL****MI*MEM67890~
DTM*232*${dateStr}~
DTM*233*${dateStr}~
SVC*HC:99215*350.00*280.00**1~
DTM*472*${dateStr}~
CAS*CO*45*35.00~
CAS*PR*1*35.00~
SVC*HC:80053*200.00*160.00**1~
DTM*472*${dateStr}~
CAS*CO*45*40.00~
SVC*HC:81001*200.00*160.00**1~
DTM*472*${dateStr}~
CLP*CLM003*4*250.00*0.00*0.00*12*5555555555555*11*1~
NM1*QC*1*WILLIAMS*SARAH****MI*MEM11111~
DTM*232*${dateStr}~
DTM*233*${dateStr}~
SVC*HC:99213*250.00*0.00**1~
DTM*472*${dateStr}~
CAS*CO*50*250.00~
SE*47*0001~
GE*1*1~
IEA*1*000000001~`;
}
