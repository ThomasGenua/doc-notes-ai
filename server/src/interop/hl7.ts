/**
 * HL7 v2 parser and ORM builder for the lab interface.
 *
 * The frontend already had a parser for pasted messages. Transport cannot live
 * there: marking an order "sent" because a person clicked Send is the same
 * class of lie as a referral "sent" because a person said they faxed it.
 * This module is the message shape; routes.ts is the wire.
 */

export interface HL7Message {
  msh: {
    sendingApp: string;
    sendingFacility: string;
    messageType: string;
    dateTime: string;
    messageId: string;
  };
  pid: {
    patientId: string;
    authority: string;
    identifierType: string;
    /** PID-3 component 1, usually a health number or MRN. */
    healthNumber: string;
    /** PID-5 components 1 and 2, kept separately so a name match is never guessed. */
    familyName: string;
    givenName: string;
    patientName: string;
    dateOfBirth: string;
    gender: string;
  };
  obr: {
    testName: string;
    testCode: string;
    orderDate: string;
    resultDate: string;
    /** OBR-16 (fallback ORC-12), family and given name. */
    orderingProvider: string;
    /** OBR-25 result status as sent (F, P, C, …). */
    resultStatus: string;
  };
  obx: {
    testName: string;
    value: string;
    unit: string;
    referenceRange: string;
    abnormalFlag: string;
    resultDate: string;
  }[];
}

export function parseHL7(raw: string): HL7Message | null {
  try {
    // HL7 v2's default segment terminator is a bare carriage return, which is
    // what buildMsaAck/buildOrm emit. Accept CR, LF and CRLF: splitting only on
    // newline made a real \r-delimited ORU look like one giant MSH segment.
    const segments = raw.split(/\r\n|\r|\n/).filter((s) => s.trim());
    const msg: HL7Message = {
      msh: { sendingApp: '', sendingFacility: '', messageType: '', dateTime: '', messageId: '' },
      pid: {
        patientId: '', authority:'', identifierType:'', healthNumber: '', familyName: '', givenName: '',
        patientName: '', dateOfBirth: '', gender: '',
      },
      obr: {
        testName: '', testCode: '', orderDate: '', resultDate: '',
        orderingProvider: '', resultStatus: '',
      },
      obx: [],
    };

    for (const seg of segments) {
      const fields = seg.split('|');
      const type = fields[0];

      if (type === 'MSH') {
        msg.msh.sendingApp = fields[2] || '';
        msg.msh.sendingFacility = fields[3] || '';
        msg.msh.messageType = fields[8] || '';
        msg.msh.dateTime = formatHL7Date(fields[6] || '');
        msg.msh.messageId = fields[9] || '';
      } else if (type === 'PID') {
        // PID-3 may repeat with '~'; the first repetition is the primary id.
        const idParts = ((fields[3] || '').split('~')[0] || '').split('^');
        msg.pid.healthNumber = idParts[0] || '';
        msg.pid.authority = idParts[3] || '';
        msg.pid.identifierType = idParts[4] || '';
        msg.pid.patientId = msg.pid.healthNumber;
        const nameParts = ((fields[5] || '').split('~')[0] || '').split('^');
        msg.pid.familyName = nameParts[0] || '';
        msg.pid.givenName = nameParts[1] || '';
        msg.pid.patientName = `${msg.pid.givenName} ${msg.pid.familyName}`.trim();
        msg.pid.dateOfBirth = formatHL7Date(fields[7] || '');
        msg.pid.gender = fields[8] || '';
      } else if (type === 'ORC') {
        if (!msg.obr.orderingProvider) {
          const parts = (fields[12] || '').split('^');
          msg.obr.orderingProvider = [parts[2], parts[1]].filter(Boolean).join(' ').trim() || parts[0] || '';
        }
      } else if (type === 'OBR') {
        const testParts = (fields[4] || '').split('^');
        msg.obr.testCode = testParts[0] || '';
        msg.obr.testName = testParts[1] || testParts[0] || '';
        msg.obr.orderDate = formatHL7Date(fields[7] || '');
        msg.obr.resultDate = formatHL7Date(fields[22] || fields[7] || '');
        const providerParts = (fields[16] || '').split('^');
        const provider = [providerParts[2], providerParts[1]].filter(Boolean).join(' ').trim() || providerParts[0] || '';
        if (provider) msg.obr.orderingProvider = provider;
        msg.obr.resultStatus = fields[25] || '';
      } else if (type === 'OBX') {
        const testParts = (fields[3] || '').split('^');
        msg.obx.push({
          testName: testParts[1] || testParts[0] || '',
          value: fields[5] || '',
          unit: fields[6] || '',
          referenceRange: fields[7] || '',
          abnormalFlag: fields[8] || '',
          resultDate: formatHL7Date(fields[14] || ''),
        });
      }
    }

    if (!msg.msh.messageId) return null;
    return msg;
  } catch {
    return null;
  }
}

/**
 * YYYYMMDD[…] to YYYY-MM-DD, or '' for anything that is not a real date.
 *
 * Used to be a blind slice: any eight characters became a "date", the route
 * then cast it with ::date, and Postgres answered 22007 — a 500, with the
 * driver's message (which quotes the value, and for PID-7 that is a date of
 * birth) in the logs. An empty string here means "no date", which the route
 * already handles.
 */
function formatHL7Date(d: string): string {
  if (!/^\d{8}/.test(d)) return '';
  const iso = `${d.substring(0, 4)}-${d.substring(4, 6)}-${d.substring(6, 8)}`;
  const t = Date.parse(iso);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : '';
}

function hl7Now(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

export function buildMsaAck(controlId: string, ackCode: 'AA' | 'AE' | 'AR', text = ''): string {
  const ts = hl7Now();
  const ackId = `ACK${controlId}`.slice(0, 20);
  return [
    `MSH|^~\\&|GPTDOC|CLINIC|LAB|LAB|${ts}||ACK^R01|${ackId}|P|2.5`,
    `MSA|${ackCode}|${controlId}|${text}`,
  ].join('\r');
}

export function buildOrm(order: {
  id: string;
  controlId: string;
  patientId: string;
  lastName: string;
  firstName: string;
  dateOfBirth?: string | null;
  gender?: string | null;
  testCode?: string | null;
  testName: string;
  priority: string;
}): string {
  const ts = hl7Now();
  const dob = (order.dateOfBirth || '').replace(/-/g, '');
  const sex = (order.gender || '').charAt(0).toUpperCase() || 'U';
  const priority = order.priority === 'stat' ? 'S' : order.priority === 'urgent' ? 'A' : 'R';
  const test = `${order.testCode || 'UNK'}^${order.testName}`;
  return [
    `MSH|^~\\&|GPTDOC|CLINIC|LAB|LAB|${ts}||ORM^O01|${order.controlId}|P|2.5`,
    `PID|||${order.patientId}^^^GPTDOC||${order.lastName}^${order.firstName}||${dob}|${sex}`,
    `ORC|NW|${order.id}||||||${ts}`,
    `OBR|1|${order.id}||${test}|||${ts}||||${priority}`,
  ].join('\r');
}
