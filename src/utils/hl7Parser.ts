export interface HL7Message {
  msh: { sendingApp: string; sendingFacility: string; messageType: string; dateTime: string; messageId: string };
  pid: { patientId: string; patientName: string; dateOfBirth: string; gender: string };
  obr: { testName: string; testCode: string; orderDate: string; resultDate: string };
  obx: { testName: string; value: string; unit: string; referenceRange: string; abnormalFlag: string; resultDate: string }[];
}

export function parseHL7(raw: string): HL7Message | null {
  try {
    const segments = raw.split(/\r?\n/).filter(s => s.trim());
    const msg: HL7Message = {
      msh: { sendingApp: "", sendingFacility: "", messageType: "", dateTime: "", messageId: "" },
      pid: { patientId: "", patientName: "", dateOfBirth: "", gender: "" },
      obr: { testName: "", testCode: "", orderDate: "", resultDate: "" },
      obx: [],
    };

    for (const seg of segments) {
      const fields = seg.split("|");
      const type = fields[0];

      if (type === "MSH") {
        msg.msh.sendingApp = fields[2] || "";
        msg.msh.sendingFacility = fields[3] || "";
        msg.msh.messageType = fields[8] || "";
        msg.msh.dateTime = formatHL7Date(fields[6] || "");
        msg.msh.messageId = fields[9] || "";
      } else if (type === "PID") {
        msg.pid.patientId = fields[3]?.split("^")[0] || "";
        const nameParts = (fields[5] || "").split("^");
        msg.pid.patientName = `${nameParts[1] || ""} ${nameParts[0] || ""}`.trim();
        msg.pid.dateOfBirth = formatHL7Date(fields[7] || "");
        msg.pid.gender = fields[8] || "";
      } else if (type === "OBR") {
        const testParts = (fields[4] || "").split("^");
        msg.obr.testCode = testParts[0] || "";
        msg.obr.testName = testParts[1] || testParts[0] || "";
        msg.obr.orderDate = formatHL7Date(fields[7] || "");
        msg.obr.resultDate = formatHL7Date(fields[22] || fields[7] || "");
      } else if (type === "OBX") {
        const testParts = (fields[3] || "").split("^");
        msg.obx.push({
          testName: testParts[1] || testParts[0] || "",
          value: fields[5] || "",
          unit: fields[6] || "",
          referenceRange: fields[7] || "",
          abnormalFlag: fields[8] || "",
          resultDate: formatHL7Date(fields[14] || ""),
        });
      }
    }

    return msg;
  } catch {
    return null;
  }
}

function formatHL7Date(d: string): string {
  if (d.length >= 8) {
    return `${d.substring(0, 4)}-${d.substring(4, 6)}-${d.substring(6, 8)}`;
  }
  return d;
}

/**
 * A multi-order result message, split per OBR group.
 *
 * OLIS deliveries and hospital feeds routinely carry several orders in one
 * ORU^R01 — a chemistry panel, a CBC and a TSH under one PID. The original
 * parser above keeps the single-OBR shape its screen was built on; this one
 * returns one HL7Message per OBR so an import can file every result instead
 * of silently keeping only the last order's header. Z-segments (OLIS uses
 * ZBR and friends) are skipped rather than fatal.
 */
export function parseHL7Batch(raw: string): HL7Message[] {
  try {
    const segments = raw.split(/\r?\n/).filter((s) => s.trim());
    const shared: Pick<HL7Message, 'msh' | 'pid'> = {
      msh: { sendingApp: '', sendingFacility: '', messageType: '', dateTime: '', messageId: '' },
      pid: { patientId: '', patientName: '', dateOfBirth: '', gender: '' },
    };
    const groups: HL7Message[] = [];
    let current: HL7Message | null = null;

    for (const seg of segments) {
      const fields = seg.split('|');
      const type = fields[0];

      if (type === 'MSH') {
        shared.msh.sendingApp = fields[2] || '';
        shared.msh.sendingFacility = fields[3] || '';
        shared.msh.messageType = fields[8] || '';
        shared.msh.dateTime = formatHL7Date(fields[6] || '');
        shared.msh.messageId = fields[9] || '';
      } else if (type === 'PID') {
        shared.pid.patientId = fields[3]?.split('^')[0] || '';
        const nameParts = (fields[5] || '').split('^');
        shared.pid.patientName = `${nameParts[1] || ''} ${nameParts[0] || ''}`.trim();
        shared.pid.dateOfBirth = formatHL7Date(fields[7] || '');
        shared.pid.gender = fields[8] || '';
      } else if (type === 'OBR') {
        const testParts = (fields[4] || '').split('^');
        current = {
          msh: shared.msh,
          pid: shared.pid,
          obr: {
            testCode: testParts[0] || '',
            testName: testParts[1] || testParts[0] || '',
            orderDate: formatHL7Date(fields[7] || ''),
            resultDate: formatHL7Date(fields[22] || fields[7] || ''),
          },
          obx: [],
        };
        groups.push(current);
      } else if (type === 'OBX' && current) {
        const testParts = (fields[3] || '').split('^');
        current.obx.push({
          testName: testParts[1] || testParts[0] || '',
          value: fields[5] || '',
          unit: fields[6] || '',
          referenceRange: fields[7] || '',
          abnormalFlag: fields[8] || '',
          resultDate: formatHL7Date(fields[14] || ''),
        });
      }
      // Anything else — NTE, ZBR, ORC — is tolerated and ignored.
    }

    if (!shared.msh.messageId) return [];
    return groups;
  } catch {
    return [];
  }
}

export interface HL7Document {
  msh: HL7Message['msh'];
  pid: HL7Message['pid'];
  /** TXA-2 document type, e.g. DS (discharge summary), CN (consult note). */
  documentType: string;
  documentDate: string;
  /** The report body, reassembled from OBX TX/FT segments. */
  text: string;
}

/**
 * A document message — the shape HRM (Health Report Manager) delivers
 * hospital reports in: MDM^T02 with the narrative spread across OBX text
 * segments. Returns null when the message is not a document, so callers can
 * try results first and fall back.
 */
export function parseHL7Document(raw: string): HL7Document | null {
  try {
    const segments = raw.split(/\r?\n/).filter((s) => s.trim());
    const doc: HL7Document = {
      msh: { sendingApp: '', sendingFacility: '', messageType: '', dateTime: '', messageId: '' },
      pid: { patientId: '', patientName: '', dateOfBirth: '', gender: '' },
      documentType: '',
      documentDate: '',
      text: '',
    };
    const textLines: string[] = [];

    for (const seg of segments) {
      const fields = seg.split('|');
      const type = fields[0];

      if (type === 'MSH') {
        doc.msh.sendingApp = fields[2] || '';
        doc.msh.sendingFacility = fields[3] || '';
        doc.msh.messageType = fields[8] || '';
        doc.msh.dateTime = formatHL7Date(fields[6] || '');
        doc.msh.messageId = fields[9] || '';
      } else if (type === 'PID') {
        doc.pid.patientId = fields[3]?.split('^')[0] || '';
        const nameParts = (fields[5] || '').split('^');
        doc.pid.patientName = `${nameParts[1] || ''} ${nameParts[0] || ''}`.trim();
        doc.pid.dateOfBirth = formatHL7Date(fields[7] || '');
        doc.pid.gender = fields[8] || '';
      } else if (type === 'TXA') {
        doc.documentType = (fields[2] || '').split('^')[0] || '';
        doc.documentDate = formatHL7Date(fields[4] || '');
      } else if (type === 'OBX') {
        const valueType = fields[2] || '';
        if (valueType === 'TX' || valueType === 'FT' || valueType === '') {
          // HL7 encodes line breaks inside FT as \.br\.
          textLines.push((fields[5] || '').replace(/\\\.br\\/g, '\n'));
        }
      }
    }

    if (!doc.msh.messageId || !doc.msh.messageType.startsWith('MDM')) return null;
    doc.text = textLines.join('\n').trim();
    return doc;
  } catch {
    return null;
  }
}

export const SAMPLE_HL7_OLIS_BATCH = `MSH|^~\\&|OLIS|ONTARIO_LABS|EHR_SYS|CLINIC|20260215120000||ORU^R01|OLIS-MSG-77|P|2.3.1
PID|||1234567890^^^ON||DOE^JANE||19781102|F
OBR|1||ORD-CHEM|80053^COMPREHENSIVE METABOLIC PANEL|||20260214
OBX|1|NM|2345-7^Glucose||101|mg/dL|74-106|N|||F
OBX|2|NM|2823-3^Potassium||5.4|mEq/L|3.5-5.1|H|||F
OBR|2||ORD-CBC|58410-2^CBC PANEL|||20260214
OBX|1|NM|6690-2^WBC||7.2|10*3/uL|4.0-11.0|N|||F
OBX|2|NM|718-7^Hemoglobin||118|g/L|123-157|L|||F
OBR|3||ORD-TSH|3016-3^TSH|||20260214
OBX|1|NM|3016-3^TSH||2.1|mIU/L|0.32-4.00|N|||F`;

export const SAMPLE_HL7_HRM_REPORT = `MSH|^~\\&|HRM|ONTARIOMD|EHR_SYS|CLINIC|20260216083000||MDM^T02|HRM-DOC-42|P|2.3.1
PID|||1234567890^^^ON||DOE^JANE||19781102|F
TXA|1|DS^Discharge Summary||20260215
OBX|1|TX|||DISCHARGE SUMMARY
OBX|2|TX|||Admitted 2026-02-10 with community-acquired pneumonia.
OBX|3|TX|||Treated with ceftriaxone then stepped down to oral amoxicillin-clavulanate.
OBX|4|TX|||Follow up with family physician within one week; repeat chest x-ray in 6 weeks.`;


export const SAMPLE_HL7 = `MSH|^~\\&|LAB_SYS|GENERAL_HOSPITAL|EHR_SYS|CLINIC|20260215120000||ORU^R01|MSG001|P|2.5
PID|||12345^^^HOSP||DOE^JOHN||19850315|M
OBR|1||ORD001|80053^COMPREHENSIVE METABOLIC PANEL|||20260214
OBX|1|NM|2345-7^Glucose||95|mg/dL|74-106|N|||F
OBX|2|NM|3094-0^BUN||18|mg/dL|6-20|N|||F
OBX|3|NM|2160-0^Creatinine||1.1|mg/dL|0.7-1.3|N|||F
OBX|4|NM|17861-6^Calcium||9.5|mg/dL|8.5-10.5|N|||F
OBX|5|NM|2951-2^Sodium||141|mEq/L|136-145|N|||F
OBX|6|NM|2823-3^Potassium||4.2|mEq/L|3.5-5.1|N|||F
OBX|7|NM|1742-6^ALT||32|U/L|7-56|N|||F
OBX|8|NM|1920-8^AST||28|U/L|10-40|N|||F`;
