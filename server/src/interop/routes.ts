import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import { createHash } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { authenticate, requirePaidSubscription, limiter } from '../middleware.js';
import { withActor, withoutActor, type Actor } from '../db.js';
import { config } from '../config.js';
import { buildMsaAck, buildOrm, parseHL7 } from './hl7.js';
import {fileablePanel} from './fileable-panel.js';
import { Hl7InboundError, ingestHl7Inbound, lockHl7Delivery } from './hl7-inbound.js';
import {fhirConnection} from './fhir-r4.js';
import { emrReadiness, requireEmrAdapter } from './emr-adapter.js';

/** Result segments accepted in one ORU message; each becomes one insert. */
const MAX_OBX_PER_MESSAGE = 500;

/**
 * Real lab transport. Referral "sent" is still a human status; lab orders
 * are not. An order is sent only after an HTTP POST of an HL7 ORM succeeds,
 * and an inbound ORU is stored as lab_results with an MSA acknowledgement.
 */

function hashLabKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/**
 * Identity comes from WHICH key was presented, never from anything the
 * caller asserts. Before this, any holder of one deployment-wide shared
 * secret could file lab results under an arbitrary X-Physician-Id header,
 * checked only for UUID shape — a shared secret proved a caller belonged to
 * some integration, never whose chart it was for. This follows the same
 * shape refresh_tokens already uses: hash the presented secret, look up the
 * matching row, and the row names the identity.
 */
async function labKeyActor(req: Request): Promise<Actor | null> {
  const provided = req.headers['x-lab-interface-key'];
  if (typeof provided !== 'string' || !provided) return null;

  const keyHash = hashLabKey(provided);
  const { rows } = await withoutActor((tx) =>
    tx.query<{ physician_id: string }>(
      `SELECT physician_id FROM public.lab_integration_keys
        WHERE key_hash = $1 AND revoked_at IS NULL`,
      [keyHash],
    ),
  );
  const physicianId = rows[0]?.physician_id;
  if (!physicianId) return null;
  return { userId: physicianId, email: 'lab-interface@local' };
}

async function authenticateOrLabKey(req: Request, res: Response, next: NextFunction): Promise<void> {
  const labActor = await labKeyActor(req);
  if (labActor) {
    req.actor = labActor;
    next();
    return;
  }
  authenticate(req, res, next);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function interopRoutes(app: Express): void {
  app.get('/interop/emr/readiness', authenticate, limiter(30, 60000), async (req, res) => {
    const actor = req.actor.userId;
    const clinic = await withoutActor(
      async (tx) =>
        (
          await tx.query(
            "SELECT id,country FROM private.preferred_practice($1) WHERE member_role IN ('owner','admin','provider')",
            [actor],
          )
        ).rows[0],
    );
    const test = clinic?.country === 'CA' ? await fhirConnection(clinic.id, clinic.country, 'sandbox') : null;
    const clinical = clinic ? await fhirConnection(clinic.id, clinic.country) : null;
    const profile = test?.profile;
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      ...emrReadiness(),
      clinicalConnection: !!clinical,
      sandbox: profile
        ? {
            product: profile.product,
            mapped: !!test?.schedulePractitioners?.[actor],
            ...('vendorVersion' in profile
              ? { vendorVersion: profile.vendorVersion, hosting: profile.hosting }
              : {}),
          }
        : null,
    });
  });
  // Fail closed; accepting a URL or credentials here would invent an integration.
  app.post('/interop/emr/file', authenticate, (_req, _res) => requireEmrAdapter(null));
  /**
   * Inbound lab results enter the holding queue, not a chart.
   *
   * Authenticated by the same per-physician lab key as /interop/hl7/oru, so
   * the physician whose key received the message is the owner of the queue
   * item. Unlike the older ORU route, this one does not write lab_results and
   * does not match on name plus date alone: see interop/hl7-inbound.ts.
   */
  app.post('/interop/hl7/inbound', authenticateOrLabKey, limiter(60, 60_000), express.text({ type: ['application/hl7-v2', 'text/plain'], limit: '1mb' }), async (req, res) => {
    const raw = typeof req.body?.payload === 'string'
      ? req.body.payload
      : typeof req.body === 'string'
        ? req.body
        : '';
    if (!raw) return res.status(400).json({ error: 'HL7 payload is required.' });
    try {
      const result = await ingestHl7Inbound(req.actor, raw);
      return res.status(result.idempotent ? 200 : 202).json(result);
    } catch (error) {
      if (error instanceof Hl7InboundError) return res.status(error.status).json({ error: error.message });
      req.log?.error('interop: inbound HL7 ingestion failed');
      return res.status(500).json({ error: 'The laboratory message could not be held for review.' });
    }
  });
  app.post('/interop/hl7/oru', authenticateOrLabKey, limiter(30, 60_000), express.text({type:['application/hl7-v2','text/plain'],limit:'1mb'}), async (req, res) => {
    const raw:string = typeof req.body?.payload === 'string'
      ? req.body.payload
      : typeof req.body === 'string'
        ? req.body
        : '';
    const parsed = parseHL7(raw);
    if (!parsed) {
      return res.status(400).json({ error: 'Unparseable HL7 payload' });
    }

    const controlId = parsed.msh.messageId.trim();
    if(!controlId||controlId.length>128||raw.length>1_000_000||!/^ORU\^R01(?:$|\^)/.test(parsed.msh.messageType)) return res.status(400).json({error:'Invalid ORU envelope.'});
    const ackAe = buildMsaAck(controlId, 'AE', 'Unable to file result');

    try {
    const result = await withActor(req.actor, async (tx) => {
      await lockHl7Delivery(tx,req.actor.userId,controlId);
      const existing = await tx.query<{ id: string; ack: string | null; payload:string;status:string }>(
        `SELECT id, ack,payload,status FROM public.interop_messages
          WHERE physician_id = $1 AND kind = 'hl7_oru' AND control_id = $2`,
        [req.actor.userId, controlId],
      );
      if (existing.rows[0]) {
        if(existing.rows[0].payload!==raw)throw new Hl7InboundError(409,'Control ID already used for different content.');
        return {
          status: existing.rows[0].status==='failed'?409:200,
          body: { ack: existing.rows[0].ack, idempotent: true },
        };
      }

      // One message, one transaction: a feed that sends thousands of OBX
      // segments in a single 10 MB message would otherwise become thousands
      // of inserts under one lock at the rate limiter's 30/min.
      if (parsed.obx.length > MAX_OBX_PER_MESSAGE) {
        return {
          status: 400 as const,
          body: { error: `Too many result segments in one message (max ${MAX_OBX_PER_MESSAGE})` },
        };
      }

      const hold = async () => {const held=await ingestHl7Inbound(req.actor,raw,tx);return {status:held.idempotent?200:202,body:{...held,held:true}};};
      if(!fileablePanel(raw)||parsed.pid.authority!=='GPTDOC'||!isUuid(parsed.pid.patientId)||(await tx.query('SELECT 1 FROM public.inbound_hl7_messages WHERE physician_id=$1 AND control_id=$2',[req.actor.userId,controlId])).rowCount) return hold();
      type PatientRow = { id: string; first_name: string; last_name: string;date_of_birth:string|null };
      let patient: PatientRow | null = null;
      if (isUuid(parsed.pid.patientId)) {
        const { rows } = await tx.query<PatientRow>(
          `SELECT id, first_name, last_name,date_of_birth::text FROM public.patients
            WHERE id = $1 AND physician_id = $2 AND archived_at IS NULL FOR SHARE`,
          [parsed.pid.patientId, req.actor.userId],
        );
        patient = rows[0] ?? null;
      }
      // Only a local chart ID with corroborating demographics can use the legacy direct path.
      // Never choose a chart by names/DOB, even when today's search returns only one.
      const same=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase();
      if(patient && (!parsed.pid.givenName||!parsed.pid.familyName||!parsed.pid.dateOfBirth||
        !same(parsed.pid.givenName,patient.first_name)||!same(parsed.pid.familyName,patient.last_name)||
        parsed.pid.dateOfBirth!==patient.date_of_birth)) return hold();
      const patientId = patient?.id ?? null;

      if (!patientId) {
        const ack = buildMsaAck(controlId, 'AR', 'Patient not found');
        await tx.query(
          `INSERT INTO public.interop_messages (
             physician_id, direction, kind, control_id, payload, ack, status, error_message
           ) VALUES ($1, 'inbound', 'hl7_oru', $2, $3, $4, 'failed', 'patient not found')`,
          [req.actor.userId, controlId, raw, ack],
        );
        return { status: 409 as const, body: { ack, error: 'Patient not found' } };
      }

      // The name on the chart, not the one in the feed: the row was matched to
      // this patient, and the feed's spelling of the name is not the record's.
      const patientName = patient ? `${patient.first_name} ${patient.last_name}`.trim() : 'Unknown';
      if((await tx.query('SELECT 1 FROM public.consent_directives WHERE physician_id=$1 AND patient_id=$2 AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today())',[req.actor.userId,patientId])).rowCount)return hold();
      for (const obx of parsed.obx) {
        await tx.query(
          `INSERT INTO public.lab_results (
             physician_id, patient_id, patient_name, test_name, value, unit,
             reference_range, is_abnormal, test_date
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            req.actor.userId,
            patientId,
            patientName,
            obx.testName || parsed.obr.testName || 'Lab result',
            obx.value,
            obx.unit || null,
            obx.referenceRange || null,
            ['H', 'L', 'HH', 'LL', 'A', 'AA'].includes((obx.abnormalFlag || '').toUpperCase()),
            obx.resultDate||parsed.obr.resultDate,
          ],
        );
      }

      const ack = buildMsaAck(controlId, 'AA', 'Message accepted');
      await tx.query(
        `INSERT INTO public.interop_messages (
           physician_id, patient_id, direction, kind, control_id, payload, ack, status
         ) VALUES ($1, $2, 'inbound', 'hl7_oru', $3, $4, $5, 'received')`,
        [req.actor.userId, patientId, controlId, raw, ack],
      );
      return { status: 200 as const, body: { ack, patientId, idempotent: false } };
    });

    return res.status(result.status).json(result.body ?? { ack: ackAe });
    } catch(error) {
      if(error instanceof Hl7InboundError)return res.status(error.status).json({error:error.message});
      throw error;
    }
  });

  app.post('/interop/lab-orders/:id/send', authenticate, requirePaidSubscription, limiter(30, 60_000), async (req, res) => {
    await refuseLegacyEgress(req.actor, 'outbound lab integration');
    const orderId = typeof req.params.id === 'string' ? req.params.id : '';
    if (!isUuid(orderId)) {
      return res.status(400).json({ error: 'Malformed order id' });
    }

    const prepared = await withActor(req.actor, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        physician_id: string;
        patient_id: string | null;
        patient_name: string;
        test_name: string;
        test_code: string | null;
        priority: string | null;
        status: string | null;
        control_id: string | null;
      }>(
        `SELECT id, physician_id, patient_id, patient_name, test_name, test_code, priority, status, control_id
           FROM public.lab_orders WHERE id = $1 AND physician_id = $2`,
        [orderId, req.actor.userId],
      );
      const order = rows[0];
      if (!order) return { status: 404 as const, body: { error: 'Order not found' } };
      if (order.status === 'sent' || order.status === 'resulted') {
        return { status: 200 as const, body: { status: order.status, idempotent: true } };
      }
      if (!order.patient_id) {
        return { status: 400 as const, body: { error: 'Order has no patient' } };
      }

      const { rows: patients } = await tx.query<{
        first_name: string;
        last_name: string;
        date_of_birth: string | null;
        gender: string | null;
      }>(
        `SELECT first_name, last_name, date_of_birth::text, gender FROM public.patients WHERE id = $1`,
        [order.patient_id],
      );
      const patient = patients[0];
      if (!patient) return { status: 409 as const, body: { error: 'Patient not found' } };

      const controlId = order.control_id || `ORM${order.id.replace(/-/g, '').slice(0, 16)}`;
      const payload = buildOrm({
        id: order.id,
        controlId,
        patientId: order.patient_id,
        lastName: patient.last_name,
        firstName: patient.first_name,
        dateOfBirth: patient.date_of_birth,
        gender: patient.gender,
        testCode: order.test_code,
        testName: order.test_name,
        priority: order.priority || 'routine',
      });

      await tx.query(
        `INSERT INTO public.interop_messages (
           physician_id, patient_id, lab_order_id, direction, kind, control_id, payload, status
         ) VALUES ($1, $2, $3, 'outbound', 'hl7_orm', $4, $5, 'queued')
         ON CONFLICT (physician_id, kind, control_id) DO UPDATE SET payload = EXCLUDED.payload`,
        [req.actor.userId, order.patient_id, order.id, controlId, payload],
      );
      await tx.query(`UPDATE public.lab_orders SET control_id = $2 WHERE id = $1`, [order.id, controlId]);

      return {
        status: 200 as const,
        body: { controlId, payload, patientId: order.patient_id },
      };
    });

    if (prepared.status !== 200 || !prepared.body || !('payload' in prepared.body)) {
      return res.status(prepared.status).json(prepared.body);
    }

    const destination = (config.LAB_INTERFACE_URL || '').trim();
    if (!destination) {
      return res.status(503).json({
        error: 'Lab interface is not configured — the order is queued, not sent',
        controlId: prepared.body.controlId,
        queued: true,
      });
    }

    let ack: string | null = null;
    try {
      const response = await fetch(destination, {
        method: 'POST',
        signal: AbortSignal.timeout(60_000),
        headers: {
          'Content-Type': 'application/hl7-v2',
          ...(config.LAB_INTERFACE_KEY ? { 'X-Lab-Interface-Key': config.LAB_INTERFACE_KEY } : {}),
        },
        body: prepared.body.payload,
      });
      ack = await response.text();
      if (!response.ok) {
        await withoutActor((tx) =>
          tx.query(
            `UPDATE public.interop_messages
                SET status = 'failed', error_message = $2, ack = $3
              WHERE physician_id = $1 AND kind = 'hl7_orm' AND control_id = $4`,
            [req.actor.userId, `HTTP ${response.status}`, ack, prepared.body.controlId],
          ),
        );
        return res.status(502).json({ error: 'Lab interface refused the order', queued: true });
      }
    } catch {
      await withoutActor((tx) =>
        tx.query(
          `UPDATE public.interop_messages
              SET status = 'failed', error_message = 'transport error'
            WHERE physician_id = $1 AND kind = 'hl7_orm' AND control_id = $2`,
          [req.actor.userId, prepared.body.controlId],
        ),
      );
      return res.status(502).json({ error: 'Lab interface unreachable', queued: true });
    }

    await withActor(req.actor, async (tx) => {
      await tx.query(
        `UPDATE public.interop_messages
            SET status = 'sent', ack = $2
          WHERE physician_id = $1 AND kind = 'hl7_orm' AND control_id = $3`,
        [req.actor.userId, ack, prepared.body.controlId],
      );
      await tx.query(
        `UPDATE public.lab_orders
            SET status = 'sent', transmitted_at = now()
          WHERE id = $1 AND physician_id = $2`,
        [orderId, req.actor.userId],
      );
    });

    return res.json({ status: 'sent', controlId: prepared.body.controlId, ack });
  });
}
