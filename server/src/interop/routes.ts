import { requireAccountCapability } from '../authz/accountCapabilities.js';
import type { Express, NextFunction, Request, Response } from 'express';
import { authenticate, requirePaidSubscription, limiter } from '../middleware.js';
import { adminPool, withActor, withoutActor } from '../db.js';
import type { PlatformRole } from '../authz/accountCapabilities.js';
import { config } from '../config.js';
import { buildMsaAck, buildOrm, parseHL7 } from './hl7.js';

/**
 * Real lab transport. Referral "sent" is still a human status; lab orders
 * are not. An order is sent only after an HTTP POST of an HL7 ORM succeeds,
 * and an inbound ORU is stored as lab_results with an MSA acknowledgement.
 */

function labPhysicianId(req: Request): string | null {
  const key = config.LAB_INTERFACE_KEY;
  if (!key) return null;
  const provided = req.headers['x-lab-interface-key'];
  if (provided !== key) return null;
  const physicianId = String(req.headers['x-physician-id'] ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(physicianId)) return null;
  return physicianId;
}

async function authenticateOrLabKey(req: Request, res: Response, next: NextFunction): Promise<void> {
  const id = labPhysicianId(req);
  if (!id) return authenticate(req, res, next);
  const { rows } = await adminPool.query<{ platform_role: PlatformRole }>(
    'SELECT platform_role FROM public.users WHERE id=$1 AND is_active', [id],
  );
  if (!rows[0]) { res.status(403).json({ error: 'Inactive or unknown account' }); return; }
  req.actor = { userId: id, email: 'lab-interface@local', platformRole: rows[0].platform_role };
  next();
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function interopRoutes(app: Express): void {
  app.post('/interop/hl7/oru', authenticateOrLabKey, requireAccountCapability('clinical'), limiter(30, 60_000), async (req, res) => {
    const raw = typeof req.body?.payload === 'string'
      ? req.body.payload
      : typeof req.body === 'string'
        ? req.body
        : '';
    const parsed = parseHL7(raw);
    if (!parsed) {
      return res.status(400).json({ error: 'Unparseable HL7 payload' });
    }

    const controlId = parsed.msh.messageId;
    const ackAe = buildMsaAck(controlId, 'AE', 'Unable to file result');

    const result = await withActor(req.actor, async (tx) => {
      const existing = await tx.query<{ id: string; ack: string | null }>(
        `SELECT id, ack FROM public.interop_messages
          WHERE physician_id = $1 AND kind = 'hl7_oru' AND control_id = $2`,
        [req.actor.userId, controlId],
      );
      if (existing.rows[0]) {
        return {
          status: 200 as const,
          body: { ack: existing.rows[0].ack, idempotent: true },
        };
      }

      let patientId: string | null = null;
      if (isUuid(parsed.pid.patientId)) {
        const { rows } = await tx.query<{ id: string }>(
          `SELECT id FROM public.patients
            WHERE id = $1 AND physician_id = $2 AND archived_at IS NULL`,
          [parsed.pid.patientId, req.actor.userId],
        );
        patientId = rows[0]?.id ?? null;
      }
      if (!patientId && parsed.pid.patientName && parsed.pid.dateOfBirth) {
        const parts = parsed.pid.patientName.trim().split(/\s+/);
        const first = parts[0] ?? '';
        const last = parts.slice(1).join(' ') || parts[0] || '';
        const { rows } = await tx.query<{ id: string }>(
          `SELECT id FROM public.patients
            WHERE physician_id = $1 AND archived_at IS NULL
              AND lower(first_name) = lower($2) AND lower(last_name) = lower($3)
              AND date_of_birth = $4::date
            LIMIT 1`,
          [req.actor.userId, first, last, parsed.pid.dateOfBirth],
        );
        patientId = rows[0]?.id ?? null;
      }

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

      const patientName = parsed.pid.patientName || 'Unknown';
      const resultDate = parsed.obr.resultDate || parsed.obx[0]?.resultDate || new Date().toISOString().slice(0, 10);
      for (const obx of parsed.obx) {
        const numeric = Number(obx.value);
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
            Number.isFinite(numeric) ? numeric : null,
            obx.unit || null,
            obx.referenceRange || null,
            ['H', 'L', 'HH', 'LL', 'A', 'AA'].includes((obx.abnormalFlag || '').toUpperCase()),
            resultDate,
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
  });

  app.post('/interop/lab-orders/:id/send', authenticate, requireAccountCapability('clinical'), requirePaidSubscription, limiter(30, 60_000), async (req, res) => {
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
