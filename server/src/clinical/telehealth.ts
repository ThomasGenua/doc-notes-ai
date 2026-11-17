import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { config } from '../config.js';
import { clinicianRoomToken, ROOM_NAME, type JitsiTokenConfig } from './jitsi-token.js';

function jitsiTokenConfig(): JitsiTokenConfig | null {
  if (!config.JITSI_DOMAIN || !config.JITSI_JWT_APP_ID || !config.JITSI_JWT_APP_SECRET) return null;
  return {
    domain: config.JITSI_DOMAIN,
    appId: config.JITSI_JWT_APP_ID,
    appSecret: config.JITSI_JWT_APP_SECRET,
    ttlSeconds: config.JITSI_JWT_TTL_SECONDS,
  };
}

/**
 * Records that a telehealth encounter transmitted PHI to a video bridge.
 *
 * Every other place this application sends patient data to a third party
 * records a disclosure first — the AI gateway, the transcription service, the
 * pre-chart brief. A video visit sends the patient's face and voice, live, to a
 * bridge operated by someone else, and it recorded nothing at all. That is the
 * largest disclosure this product makes and it was the only one missing from
 * the trail.
 *
 * `log_phi_disclosure` is the same function the AI paths call. It pins the
 * physician to auth.uid() for a session caller, so a clinician can only write
 * into their own stream.
 *
 * WHY THIS IS NOT AN INTERLOCK
 *
 * transcribe.ts refuses to transmit when the disclosure cannot be recorded,
 * because that code performs the transmission and refusing actually prevents
 * it. Here it would not. The room link is shared with the patient out of band
 * and the patient may already be in the room; the clinician's iframe is not
 * what causes the disclosure. Refusing to start would keep the clinician out of
 * their own patient's consultation while the patient sits in it — stopping the
 * clinical encounter without stopping the data flow.
 *
 * So the caller is told loudly and the visit proceeds. The endpoint reports
 * failure honestly rather than swallowing it.
 */
export function telehealthRoutes(app: Express): void {
  /**
   * A room token for the configured private Jitsi (jitsi-token.ts). 404 when
   * none is configured, so the client can tell "this deployment has no token
   * auth" from a failure, and refuses rather than falling back to a bridge
   * that would let anyone in.
   */
  app.post('/clinical/telehealth-room', authenticate, requirePaidSubscription, async (req, res) => {
    const jitsi = jitsiTokenConfig();
    if (!jitsi) return res.status(404).json({ error: 'No private video bridge is configured on the server' });

    const { room } = (req.body ?? {}) as { room?: unknown };
    if (typeof room !== 'string' || !ROOM_NAME.test(room)) {
      return res.status(400).json({ error: 'room must be a generated room name' });
    }

    const { token, expiresAt } = await clinicianRoomToken(jitsi, room, {
      userId: req.actor.userId,
      email: req.actor.email,
    });
    return res.status(200).json({ domain: jitsi.domain, room, token, expiresAt });
  });

  app.post('/clinical/telehealth-disclosure', authenticate, requirePaidSubscription, async (req, res) => {
    const { patientId, room, bridge } = (req.body ?? {}) as {
      patientId?: string;
      room?: string;
      bridge?: string;
    };

    if (!patientId) return res.status(400).json({ error: 'patientId is required' });
    if (!bridge) return res.status(400).json({ error: 'bridge is required' });

    try {
      const result = await withActor(req.actor, async (tx) => {
        // The patient must be the caller's. log_phi_disclosure pins the
        // physician to auth.uid() but does not check the patient, so without
        // this a clinician could write another practice's patient id into
        // their own audit stream — a disclosure record naming someone they
        // have no relationship with, which is a worse artefact than none.
        const { rows } = await tx.query<{ id: string }>(
          `SELECT id FROM public.patients WHERE id = $1 AND physician_id = $2`,
          [patientId, req.actor.userId],
        );
        if (!rows[0]) return { ok: false as const };

        await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
          req.actor.userId,
          patientId,
          `telehealth:${bridge}`,
          JSON.stringify({
            bridge,
            // Recorded per visit rather than inferred later from configuration.
            // Whether a given consultation ran on uncontracted public
            // infrastructure is a fact about that encounter, and the
            // configuration will change while the encounter will not.
            public_bridge: bridge === 'meet.jit.si',
            // The room is the access control on a public bridge. Recorded so a
            // later question about which consultation was exposed has an
            // answer; it is in the physician's own audit stream, which is
            // already the most restricted place in the schema.
            room: typeof room === 'string' ? room : null,
            media: ['audio', 'video'],
          }),
        ]);

        return { ok: true as const };
      });

      if (!result.ok) return res.status(403).json({ error: 'Not your patient' });
      return res.status(201).json({ recorded: true });
    } catch (err) {
      req.log.error({ err }, 'telehealth disclosure could not be recorded');
      return res.status(500).json({ error: 'Disclosure could not be recorded' });
    }
  });
}
