// HL7 v2 ACK (Acknowledgement) generation and message validation.
// ACK codes: AA (Application Accept), AE (Application Error), AR (Application Reject).

export type AckCode = "AA" | "AE" | "AR";

export interface HL7ValidationIssue {
  segment: string;
  field?: number;
  message: string;
  severity: "error" | "warning";
}

export interface HL7ValidationResult {
  ackCode: AckCode;
  issues: HL7ValidationIssue[];
  messageId: string;
  messageType: string;
  sendingFacility: string;
  receivingApp: string;
  receivingFacility: string;
}

/** Validate an HL7 v2 message and decide ACK disposition. */
export function validateHL7(raw: string): HL7ValidationResult {
  const issues: HL7ValidationIssue[] = [];
  const segments = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  let messageId = "";
  let messageType = "";
  let sendingFacility = "";
  let receivingApp = "EHR_SYS";
  let receivingFacility = "CLINIC";

  const msh = segments.find(s => s.startsWith("MSH"));
  if (!msh) {
    issues.push({ segment: "MSH", message: "Missing MSH header", severity: "error" });
    return {
      ackCode: "AR", issues, messageId: "", messageType: "",
      sendingFacility: "", receivingApp, receivingFacility,
    };
  }
  const fields = msh.split("|");
  sendingFacility = fields[3] || "";
  receivingApp = fields[4] || receivingApp;
  receivingFacility = fields[5] || receivingFacility;
  messageType = fields[8] || "";
  messageId = fields[9] || "";

  if (!messageId) issues.push({ segment: "MSH", field: 10, message: "Missing message control ID (MSH-10)", severity: "error" });
  if (!messageType) issues.push({ segment: "MSH", field: 9, message: "Missing message type (MSH-9)", severity: "error" });

  const pid = segments.find(s => s.startsWith("PID"));
  if (!pid) {
    issues.push({ segment: "PID", message: "Missing PID segment", severity: "error" });
  } else {
    const pidFields = pid.split("|");
    if (!pidFields[3]) issues.push({ segment: "PID", field: 3, message: "Missing patient identifier (PID-3)", severity: "error" });
    if (!pidFields[5]) issues.push({ segment: "PID", field: 5, message: "Missing patient name (PID-5)", severity: "warning" });
  }

  // For ORU^R01 expect OBR + OBX
  if (messageType.startsWith("ORU")) {
    if (!segments.some(s => s.startsWith("OBR"))) {
      issues.push({ segment: "OBR", message: "ORU message missing OBR segment", severity: "error" });
    }
    if (!segments.some(s => s.startsWith("OBX"))) {
      issues.push({ segment: "OBX", message: "ORU message has no OBX observations", severity: "warning" });
    }
  }

  const hasError = issues.some(i => i.severity === "error");
  const ackCode: AckCode = hasError ? "AE" : "AA";

  return { ackCode, issues, messageId, messageType, sendingFacility, receivingApp, receivingFacility };
}

/** Build an HL7 v2 ACK^A01 response message. */
export function buildAck(result: HL7ValidationResult): string {
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").substring(0, 14);
  const errText = result.issues
    .filter(i => i.severity === "error")
    .map(i => `${i.segment}${i.field ? "-" + i.field : ""}: ${i.message}`)
    .join("; ");
  const msh = [
    "MSH", "^~\\&",
    result.receivingApp,
    result.receivingFacility,
    "SENDER_APP",
    result.sendingFacility || "SENDER",
    ts, "",
    "ACK",
    `ACK${ts}`,
    "P", "2.5",
  ].join("|");
  const msa = ["MSA", result.ackCode, result.messageId || "UNKNOWN", errText || ""].join("|");
  const segments = [msh, msa];
  if (result.ackCode !== "AA" && result.issues.length > 0) {
    result.issues.forEach((iss, idx) => {
      segments.push(["ERR", `${iss.segment}^${iss.field || ""}`, "", iss.severity === "error" ? "E" : "W", "", "", iss.message].join("|"));
    });
  }
  return segments.join("\r\n");
}
