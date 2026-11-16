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
