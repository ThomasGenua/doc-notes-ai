import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Express, Response } from 'express';
import { z } from 'zod';
import { adminPool } from '../db.js';
import { config } from '../config.js';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { recordPlatformAudit, safeAuditDetail } from '../platform/audit.js';
import { exchangeLiveOAuth, getLivePatient, getLiveProvider, getLiveSchedule, getTestPatient, getTestProvider, getTestSchedule, initiateLiveOAuth, requiresOscarReauthorization, searchLivePatients, searchTestPatients, type OscarCredentialSet } from './adapter.js';
import { createAppointmentSelection, readAppointmentSelection } from './appointment-selection.js';
import { initialOscarCapabilities, type OscarCapabilityState } from './capabilities.js';
import { decryptOscarCredential, encryptOscarCredential, hashOscarReference } from './credentials.js';
import { OscarProtocolError } from './oauth1.js';
import { oscarOAuthUrl } from './url.js';

const uuid = z.string().uuid();
const callbackInput = z.object({
  state: z.string().min(20).max(500),
  oauthToken: z.string().min(1).max(1000),
  oauthVerifier: z.string().min(1).max(1000),
});
const consultationInput = z.union([
  z.object({
    appointmentSelectionToken: z.string().min(40).max(4_000),
    noteId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    demographicReference: z.string().trim().min(1).max(200),
    patientLabel: z.string().trim().min(1).max(240).optional(),
    appointmentReference: z.null().optional(),
    noteId: z.string().uuid().nullable().optional(),
  }),
]);
const connectionTestInput = z.object({
  /** Test-adapter only. Never accepted for a live integration. */
  simulate: z.enum(['authentication_failure', 'authorization_failure', 'timeout', 'unavailable']).optional(),
});
/**
 * What a human decided about an ambiguous write, and what they checked.
 * `sent` means the note is in the chart once; `duplicate` means an earlier
 * attempt already put it there; `not_sent` means it is not in the chart; and
 * `abandoned` means the operator stopped tracking this write on purpose.
 * The note is the operator's evidence, never the clinical note body.
 */
const reconciliationInput = z.object({
  resolution: z.enum(['sent', 'not_sent', 'duplicate', 'abandoned']),
  note: z.string().trim().min(1).max(500),
});

interface IntegrationAccess {
  id: string;
  practice_id: string;
  display_name: string;
  base_url: string;
  time_zone: string;
  mode: 'live' | 'test';
  adapter_profile: 'unverified' | 'oscar_rest_v1' | 'mock_test';
  status: string;
  capabilities: Record<string, string>;
  last_connection_test_at: Date | null;
  last_connection_test_status: 'passed' | 'failed' | null;
  last_connection_test_error_category: string | null;
  client_key_ciphertext: string | null;
  client_secret_ciphertext: string | null;
  connection_id: string | null;
  connection_status: string | null;
  provider_reference: string | null;
  provider_display_name: string | null;
  access_token_ciphertext: string | null;
  access_token_secret_ciphertext: string | null;
}

export function oscarRoutes(app: Express): void {
  app.get('/oscar/integrations', authenticate, requirePaidSubscription, async (req, res) => {
    const { rows } = await adminPool.query(
      `SELECT i.id,i.practice_id,p.name AS organization_name,i.display_name,i.base_url,i.time_zone,
              i.mode,i.adapter_profile,i.status,i.api_version,i.capabilities,i.last_success_at,i.last_failure_at,
              i.last_failure_category,i.last_connection_test_at,i.last_connection_test_status,
              i.last_connection_test_error_category,
              c.status AS connection_status,c.provider_display_name,c.connected_at,c.last_success_at AS provider_last_success_at
         FROM public.oscar_integrations i
         JOIN public.practices p ON p.id=i.practice_id
         JOIN public.practice_members pm ON pm.practice_id=i.practice_id AND pm.user_id=$1 AND pm.is_active
         JOIN public.users u ON u.id=$1 AND u.is_active
         LEFT JOIN public.oscar_provider_connections c ON c.integration_id=i.id AND c.user_id=$1
        WHERE i.status <> 'disconnected'
        ORDER BY p.name,i.display_name`,
      [req.actor.userId],
    );
    const integrations = rows.map((row) => ({
      ...row,
      capabilities: row.mode === 'live' && !config.OSCAR_LIVE_MODE_ENABLED
        ? initialOscarCapabilities('live')
        : row.capabilities,
    }));
    res.json({ integrations, liveModeEnabled: config.OSCAR_LIVE_MODE_ENABLED });
  });

  app.post('/oscar/integrations/:id/oauth/initiate', authenticate, requirePaidSubscription, async (req, res) => {
    const integrationId = uuid.parse(req.params.id);
    const integration = await authorizedIntegration(req.actor.userId, integrationId);
    if (!integration) { res.status(404).json({ error: 'OSCAR integration not found' }); return; }
    if (denyDisabledLiveMode(integration.mode, res)) return;
    if (integration.mode === 'test' && !config.OSCAR_TEST_MODE_ENABLED) {
      res.status(403).json({ error: 'The Mock/Test OSCAR adapter is disabled' }); return;
    }

    const state = randomBytes(32).toString('base64url');
    const transactionId = randomUUID();
    let requestToken: string;
    let requestTokenSecret: string;
    const callbackUrl = callbackUrlWithState(state);

    try {
      if (integration.mode === 'test') {
        requestToken = `test-${randomBytes(24).toString('base64url')}`;
        requestTokenSecret = randomBytes(32).toString('base64url');
      } else {
        const client = integrationClientCredentials(integration);
        const initiated = await initiateLiveOAuth({
          baseUrl: integration.base_url,
          consumerKey: client.consumerKey,
          consumerSecret: client.consumerSecret,
          callbackUrl,
        });
        requestToken = initiated.token;
        requestTokenSecret = initiated.tokenSecret;
      }

      // One-time request-token secrets have no operational value after expiry.
      // Opportunistic cleanup keeps them from becoming an indefinite secret store
      // even when no separate maintenance worker is running.
      await adminPool.query(
        `DELETE FROM public.oscar_oauth_transactions WHERE expires_at < now()`,
      );
      await adminPool.query(
        `INSERT INTO public.oscar_oauth_transactions
           (id,integration_id,user_id,state_hash,request_token_hash,request_token_secret_ciphertext,expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')`,
        [transactionId, integration.id, req.actor.userId, digest(state), digest(requestToken), encryptOscarCredential(requestTokenSecret, `oauth:${transactionId}:request-secret`)],
      );
      await adminPool.query(
        `INSERT INTO public.oscar_provider_connections (integration_id,user_id,status)
         VALUES ($1,$2,'pending')
         ON CONFLICT (integration_id,user_id) DO UPDATE SET
           updated_at=now()`,
        [integration.id, req.actor.userId],
      );
      await syncEvent(integration.id, null, req.actor.userId, 'OSCAR_CONNECTION_STARTED', 'success');
      await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'OSCAR_CONNECTION_STARTED', targetType: 'oscar_integration', targetId: integration.id, practiceId: integration.practice_id, outcome: 'success', detail: { mode: integration.mode } });

      let authorizationUrl: URL;
      if (integration.mode === 'test') {
        authorizationUrl = new URL(callbackUrl);
        authorizationUrl.searchParams.set('state', state);
        authorizationUrl.searchParams.set('oauth_token', requestToken);
        authorizationUrl.searchParams.set('oauth_verifier', 'mock-test-verifier');
        authorizationUrl.searchParams.set('test', '1');
      } else {
        authorizationUrl = oscarOAuthUrl(integration.base_url, 'authorize');
        authorizationUrl.searchParams.set('oauth_token', requestToken);
      }
      res.json({ authorizationUrl: authorizationUrl.toString(), mode: integration.mode });
    } catch (error) {
      await markIntegrationFailure(integration.id, errorCategory(error));
      await syncEvent(integration.id, null, req.actor.userId, 'OSCAR_OAUTH_FAILED', 'failure', errorCategory(error));
      sendOscarError(res, error, 'We could not start the OSCAR Pro connection. Try again or contact your clinic administrator.');
    }
  });

  app.post('/oscar/oauth/callback', authenticate, requirePaidSubscription, async (req, res) => {
    const input = callbackInput.parse(req.body);
    const client = await adminPool.connect();
    let transaction: {
      id: string; integration_id: string; request_token_secret_ciphertext: string;
      practice_id: string; base_url: string; mode: 'live' | 'test';
      client_key_ciphertext: string | null; client_secret_ciphertext: string | null;
    } | undefined;
    try {
      await client.query('BEGIN');
      const result = await client.query<typeof transaction & object>(
        `SELECT t.id,t.integration_id,t.request_token_secret_ciphertext,
                i.practice_id,i.base_url,i.mode,i.client_key_ciphertext,i.client_secret_ciphertext
           FROM public.oscar_oauth_transactions t
           JOIN public.oscar_integrations i ON i.id=t.integration_id
           JOIN public.practice_members pm ON pm.practice_id=i.practice_id AND pm.user_id=t.user_id AND pm.is_active
          WHERE t.user_id=$1 AND t.state_hash=$2 AND t.request_token_hash=$3
            AND t.consumed_at IS NULL AND t.expires_at>now()
          FOR UPDATE OF t`,
        [req.actor.userId, digest(input.state), digest(input.oauthToken)],
      );
      transaction = result.rows[0] as typeof transaction;
      if (!transaction) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: 'This OSCAR authorization request is invalid or has expired', code: 'invalid_oauth_state' });
        return;
      }
      await client.query(
        `UPDATE public.oscar_oauth_transactions
            SET consumed_at=now(),request_token_secret_ciphertext='consumed'
          WHERE id=$1`,
        [transaction.id],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    if (denyDisabledLiveMode(transaction.mode, res)) return;

    try {
      const requestTokenSecret = decryptOscarCredential(transaction.request_token_secret_ciphertext, `oauth:${transaction.id}:request-secret`);
      let accessToken: string;
      let accessTokenSecret: string;
      let provider;
      if (transaction.mode === 'test') {
        if (!config.OSCAR_TEST_MODE_ENABLED || input.oauthVerifier !== 'mock-test-verifier') {
          throw new OscarProtocolError('Mock/Test OSCAR authorization was refused', 'authorization_failure', 403);
        }
        accessToken = `test-access-${randomBytes(18).toString('base64url')}`;
        accessTokenSecret = randomBytes(32).toString('base64url');
        provider = getTestProvider();
      } else {
        const consumer = integrationClientCredentials({
          id: transaction.integration_id,
          client_key_ciphertext: transaction.client_key_ciphertext,
          client_secret_ciphertext: transaction.client_secret_ciphertext,
        });
        const exchanged = await exchangeLiveOAuth({
          baseUrl: transaction.base_url, consumerKey: consumer.consumerKey,
          consumerSecret: consumer.consumerSecret, requestToken: input.oauthToken,
          requestTokenSecret, verifier: input.oauthVerifier,
        });
        accessToken = exchanged.token;
        accessTokenSecret = exchanged.tokenSecret;
        provider = await getLiveProvider({ baseUrl: transaction.base_url, ...consumer, accessToken, accessTokenSecret });
      }

      const connectionId = await providerConnectionId(transaction.integration_id, req.actor.userId);
      await adminPool.query(
        `UPDATE public.oscar_provider_connections
            SET status='connected',provider_reference=$3,provider_display_name=$4,
                access_token_ciphertext=$5,access_token_secret_ciphertext=$6,
                connected_at=now(),revoked_at=NULL,last_success_at=now(),last_failure_at=NULL,
                last_failure_category=NULL,updated_at=now()
          WHERE id=$1 AND user_id=$2`,
        [connectionId, req.actor.userId, provider.reference, provider.displayName,
          encryptOscarCredential(accessToken, `connection:${connectionId}:access-token`),
          encryptOscarCredential(accessTokenSecret, `connection:${connectionId}:access-secret`)],
      );
      await adminPool.query(
        `UPDATE public.oscar_integrations
            SET status='connected',last_success_at=now(),last_failure_at=NULL,
                last_failure_category=NULL,
                capabilities=capabilities || $2::jsonb,updated_at=now()
          WHERE id=$1`,
        [transaction.integration_id, JSON.stringify({
          oauth: transaction.mode === 'test' ? 'test_supported' : 'supported',
          provider: transaction.mode === 'test' ? 'test_supported' : 'supported',
        })],
      );
      await syncEvent(transaction.integration_id, connectionId, req.actor.userId, 'OSCAR_OAUTH_COMPLETED', 'success');
      await syncEvent(transaction.integration_id, connectionId, req.actor.userId, 'OSCAR_PROVIDER_VERIFIED', 'success');
      await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'OSCAR_OAUTH_COMPLETED', targetType: 'oscar_integration', targetId: transaction.integration_id, practiceId: transaction.practice_id, outcome: 'success', detail: { mode: transaction.mode } });
      res.json({ connected: true, provider: { displayName: provider.displayName }, mode: transaction.mode, integrationId: transaction.integration_id });
    } catch (error) {
      const category = errorCategory(error);
      // OAuth is a credential rotation. If this was a reconnect, leave the
      // last verified provider credentials usable until a replacement has
      // completed successfully. A failed/cancelled rotation must not turn a
      // healthy connection into an outage.
      await adminPool.query(
        `UPDATE public.oscar_provider_connections
            SET status=CASE WHEN status='connected' THEN 'connected' ELSE 'incomplete' END,
                last_failure_at=now(),last_failure_category=$3,updated_at=now()
          WHERE integration_id=$1 AND user_id=$2`,
        [transaction.integration_id, req.actor.userId, category],
      );
      await markOAuthFailure(transaction.integration_id, category);
      await syncEvent(transaction.integration_id, null, req.actor.userId, 'OSCAR_OAUTH_FAILED', 'failure', category);
      sendOscarError(res, error, 'We could not complete the OSCAR Pro connection. Start the connection again.');
    }
  });

  app.post('/oscar/integrations/:id/disconnect', authenticate, requirePaidSubscription, async (req, res) => {
    const integration = await authorizedIntegration(req.actor.userId, uuid.parse(req.params.id));
    if (!integration) { res.status(404).json({ error: 'OSCAR integration not found' }); return; }
    await adminPool.query(
      `UPDATE public.oscar_provider_connections SET status='revoked',access_token_ciphertext=NULL,
              access_token_secret_ciphertext=NULL,revoked_at=now(),updated_at=now()
        WHERE integration_id=$1 AND user_id=$2`,
      [integration.id, req.actor.userId],
    );
    await adminPool.query(
      `UPDATE public.oscar_integrations i
          SET status=CASE
                WHEN EXISTS (
                  SELECT 1 FROM public.oscar_provider_connections c
                   WHERE c.integration_id=i.id AND c.status='connected'
                ) THEN 'connected'
                ELSE 'ready'
              END,
              updated_at=now()
        WHERE i.id=$1 AND i.status<>'disconnected'`,
      [integration.id],
    );
    await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_CONNECTION_REVOKED', 'success');
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'OSCAR_CONNECTION_REVOKED', targetType: 'oscar_integration', targetId: integration.id, practiceId: integration.practice_id, outcome: 'success', detail: { scope: 'provider' } });
    res.status(204).end();
  });

  app.post('/oscar/integrations/:id/connection-test', authenticate, requirePaidSubscription, async (req, res) => {
    const integration = await authorizedIntegration(req.actor.userId, uuid.parse(req.params.id));
    if (!integration?.connection_id || integration.connection_status !== 'connected') {
      res.status(409).json({
        error: integration?.connection_status === 'requires_reauth'
          ? 'Your OSCAR connection needs attention. Reconnect OSCAR Pro to continue.'
          : 'Connect OSCAR Pro before testing this connection.',
        code: integration?.connection_status === 'requires_reauth' ? 'requires_reauth' : 'not_connected',
      });
      return;
    }
    if (denyDisabledLiveMode(integration.mode, res)) return;
    const input = connectionTestInput.parse(req.body ?? {});
    try {
      if (input.simulate) {
        if (integration.mode !== 'test' || !config.OSCAR_TEST_MODE_ENABLED) {
          res.status(400).json({ error: 'Failure simulation is available only for Mock/Test OSCAR' });
          return;
        }
        throw simulatedConnectionFailure(input.simulate);
      }
      const provider = integration.mode === 'test'
        ? getTestProvider()
        : await getLiveProvider(connectionCredentials(integration));
      if (provider.reference !== integration.provider_reference) {
        throw new OscarProtocolError(
          'OSCAR returned a different provider for this authorization. Reconnect before continuing.',
          'provider_mismatch',
          409,
        );
      }
      await connectionSuccess(integration);
      await adminPool.query(
        `UPDATE public.oscar_integrations
            SET last_connection_test_at=now(),last_connection_test_status='passed',
                last_connection_test_error_category=NULL,
                capabilities=capabilities || $2::jsonb,updated_at=now()
          WHERE id=$1`,
        [integration.id, JSON.stringify({
          oauth: capabilitySupported(integration.mode),
          provider: capabilitySupported(integration.mode),
        })],
      );
      await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_CONNECTION_TESTED', 'success');
      res.json({
        status: 'passed',
        provider: { displayName: provider.displayName },
        capabilities: {
          ...initialOscarCapabilities(integration.mode),
          ...integration.capabilities,
          oauth: capabilitySupported(integration.mode),
          provider: capabilitySupported(integration.mode),
        },
      });
    } catch (error) {
      const category = errorCategory(error);
      await connectionFailure(integration, category, req.actor.userId);
      await adminPool.query(
        `UPDATE public.oscar_integrations
            SET last_connection_test_at=now(),last_connection_test_status='failed',
                last_connection_test_error_category=$2,updated_at=now()
          WHERE id=$1`,
        [integration.id, category],
      );
      await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_CONNECTION_TEST_FAILED', 'failure', category);
      sendOscarError(res, error, 'We could not verify the OSCAR Pro connection. Try again or reconnect.');
    }
  });

  app.get('/oscar/integrations/:id/schedule', authenticate, requirePaidSubscription, async (req, res) => {
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    if (!isCalendarDate(date)) { res.status(400).json({ error: 'Use a valid date in YYYY-MM-DD format' }); return; }
    const integration = await connectedIntegration(req.actor.userId, uuid.parse(req.params.id));
    if (!integration) { res.status(404).json({ error: 'Connected OSCAR integration not found' }); return; }
    if (denyDisabledLiveMode(integration.mode, res)) return;
    try {
      const rawAppointments = integration.mode === 'test'
        ? getTestSchedule(date, integration.time_zone)
        : await getLiveSchedule(connectionCredentials(integration), date, integration.time_zone);
      const appointments = rawAppointments.map((appointment) => ({
        ...appointment,
        selectionToken: appointment.demographicReference && integration.connection_id
          ? createAppointmentSelection({
              integrationId: integration.id,
              providerConnectionId: integration.connection_id,
              userId: req.actor.userId,
              appointmentReference: appointment.reference,
              demographicReference: appointment.demographicReference,
              patientLabel: appointment.patientLabel,
              startsAt: appointment.startsAt,
            })
          : null,
      }));
      await connectionSuccess(integration);
      await setCapability(integration.id, 'schedule', capabilitySupported(integration.mode));
      await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_APPOINTMENT_RETRIEVED', 'success', undefined, { count: appointments.length });
      res.json({ appointments, mode: integration.mode });
    } catch (error) {
      await connectionFailure(integration, errorCategory(error), req.actor.userId);
      sendOscarError(res, error, 'We could not load the OSCAR Pro schedule. Try again shortly.');
    }
  });

  app.get('/oscar/integrations/:id/patients/search', authenticate, requirePaidSubscription, async (req, res) => {
    const integration = await connectedIntegration(req.actor.userId, uuid.parse(req.params.id));
    if (!integration) { res.status(404).json({ error: 'Connected OSCAR integration not found' }); return; }
    if (denyDisabledLiveMode(integration.mode, res)) return;
    const searchQuery = z.string().trim().min(2).max(120).parse(req.query.q);
    if (integration.mode === 'live') {
      try {
        const patients = await searchLivePatients(connectionCredentials(integration), searchQuery);
        await connectionSuccess(integration);
        await setCapability(integration.id, 'patient_search', 'supported');
        await syncEvent(
          integration.id,
          integration.connection_id,
          req.actor.userId,
          'OSCAR_PATIENT_LOOKUP',
          'success',
          undefined,
          { count: patients.length, mode: 'live' },
        );
        res.json({ patients, mode: 'live' });
      } catch (error) {
        await connectionFailure(integration, errorCategory(error), req.actor.userId);
        sendOscarError(res, error, 'We could not search OSCAR Pro patients.');
      }
      return;
    }
    const patients = searchTestPatients(searchQuery);
    await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_PATIENT_LOOKUP', 'success', undefined, { count: patients.length, mode: 'test' });
    res.json({ patients, mode: 'test' });
  });

  app.get('/oscar/integrations/:id/patients/:reference', authenticate, requirePaidSubscription, async (req, res) => {
    const integration = await connectedIntegration(req.actor.userId, uuid.parse(req.params.id));
    if (!integration) { res.status(404).json({ error: 'Connected OSCAR integration not found' }); return; }
    if (denyDisabledLiveMode(integration.mode, res)) return;
    const reference = z.string().min(1).max(200).parse(req.params.reference);
    try {
      const patient = integration.mode === 'test' ? getTestPatient(reference) : await getLivePatient(connectionCredentials(integration), reference);
      await connectionSuccess(integration);
      await setCapability(integration.id, 'patient_exact', capabilitySupported(integration.mode));
      await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_PATIENT_LOOKUP', 'success');
      res.json({ patient, mode: integration.mode });
    } catch (error) {
      await connectionFailure(integration, errorCategory(error), req.actor.userId);
      sendOscarError(res, error, 'We could not retrieve that patient from OSCAR Pro.');
    }
  });

  app.post('/oscar/integrations/:id/consultations', authenticate, requirePaidSubscription, async (req, res) => {
    const integration = await connectedIntegration(req.actor.userId, uuid.parse(req.params.id));
    if (!integration?.connection_id) { res.status(404).json({ error: 'Connected OSCAR integration not found' }); return; }
    if (denyDisabledLiveMode(integration.mode, res)) return;
    const input = consultationInput.parse(req.body);
    if (input.noteId && !(await ownsNote(req.actor.userId, input.noteId))) {
      res.status(404).json({ error: 'Note not found' }); return;
    }
    let demographicReference: string;
    let appointment: string | null;
    let patientLabel: string;
    try {
      if ('appointmentSelectionToken' in input) {
        const selected = readAppointmentSelection({
          token: input.appointmentSelectionToken,
          integrationId: integration.id,
          providerConnectionId: integration.connection_id,
          userId: req.actor.userId,
        });
        demographicReference = selected.demographicReference;
        appointment = selected.appointmentReference;
      } else {
        demographicReference = input.demographicReference;
        appointment = null;
      }
      // Never persist the browser's label as the patient identity. Resolve the
      // exact demographic through this provider authorization at consultation
      // start and retain only the minimal local display reference.
      const patient = integration.mode === 'test'
        ? getTestPatient(demographicReference)
        : await getLivePatient(connectionCredentials(integration), demographicReference);
      patientLabel = patient.displayName;
      await connectionSuccess(integration);
      await setCapability(integration.id, 'patient_exact', capabilitySupported(integration.mode));
      await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_PATIENT_LOOKUP', 'success');
    } catch (error) {
      if (error instanceof OscarProtocolError && error.category !== 'invalid_appointment_selection') {
        await connectionFailure(integration, errorCategory(error), req.actor.userId);
      }
      sendOscarError(res, error, 'We could not verify the selected OSCAR patient. Reload the schedule and try again.');
      return;
    }

    const id = randomUUID();
    const demographicHash = hashOscarReference(demographicReference, `integration:${integration.id}:demographic`);
    const appointmentHash = appointment
      ? hashOscarReference(appointment, `integration:${integration.id}:appointment`)
      : null;
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      if (appointmentHash) {
        // Serializes replays/concurrent clicks for one provider appointment so
        // no orphan local patient shell can be created before the unique link.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))`, [integration.id, appointmentHash]);
        const { rows: existing } = await client.query<{
          id: string; note_id: string | null; patient_id: string; created_at: Date;
          first_name: string; last_name: string;
        }>(
          `SELECT l.id,l.note_id,l.patient_id,l.created_at,p.first_name,p.last_name
             FROM public.oscar_consultation_links l
             JOIN public.patients p ON p.id=l.patient_id
            WHERE l.integration_id=$1 AND l.physician_id=$2 AND l.appointment_reference_hash=$3
            FOR UPDATE OF l`,
          [integration.id, req.actor.userId, appointmentHash],
        );
        if (existing[0]) {
          if (input.noteId && !existing[0].note_id) {
            const { rowCount } = await client.query(
              `SELECT 1 FROM public.patient_notes WHERE id=$1 AND physician_id=$2 AND patient_id=$3`,
              [input.noteId, req.actor.userId, existing[0].patient_id],
            );
            if (rowCount !== 1) {
              throw new OscarProtocolError('The note belongs to a different patient', 'note_patient_mismatch', 409);
            }
            await client.query(`UPDATE public.oscar_consultation_links SET note_id=$2,updated_at=now() WHERE id=$1`, [existing[0].id, input.noteId]);
            existing[0].note_id = input.noteId;
          }
          await client.query('COMMIT');
          res.json({
            consultation: {
              id: existing[0].id,
              note_id: existing[0].note_id,
              patient_id: existing[0].patient_id,
              created_at: existing[0].created_at,
            },
            localPatient: { id: existing[0].patient_id, firstName: existing[0].first_name, lastName: existing[0].last_name },
            duplicatePrevented: true,
          });
          return;
        }
      }

      const { rows: existingPatients } = await client.query<{ patient_id: string }>(
        `SELECT patient_id FROM public.oscar_consultation_links
          WHERE integration_id=$1 AND physician_id=$2 AND demographic_reference_hash=$3
          ORDER BY created_at DESC LIMIT 1`,
        [integration.id, req.actor.userId, demographicHash],
      );
      let patientId = existingPatients[0]?.patient_id;
      const name = splitPatientLabel(patientLabel);
      if (!patientId) {
        const { rows: created } = await client.query<{ id: string }>(
          `INSERT INTO public.patients (physician_id,first_name,last_name)
           VALUES ($1,$2,$3) RETURNING id`,
          [req.actor.userId, name.firstName, name.lastName],
        );
        patientId = created[0]!.id;
      }
      if (input.noteId) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM public.patient_notes WHERE id=$1 AND physician_id=$2 AND patient_id=$3`,
          [input.noteId, req.actor.userId, patientId],
        );
        if (rowCount !== 1) {
          throw new OscarProtocolError('The note belongs to a different patient', 'note_patient_mismatch', 409);
        }
      }
      const { rows } = await client.query(
        `INSERT INTO public.oscar_consultation_links
           (id,physician_id,practice_id,integration_id,provider_connection_id,patient_id,note_id,
            demographic_reference_ciphertext,demographic_reference_hash,
            appointment_reference_ciphertext,appointment_reference_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id,note_id,patient_id,created_at`,
        [id, req.actor.userId, integration.practice_id, integration.id, integration.connection_id, patientId, input.noteId ?? null,
          encryptOscarCredential(demographicReference, `consultation:${id}:demographic`),
          demographicHash,
          appointment ? encryptOscarCredential(appointment, `consultation:${id}:appointment`) : null,
          appointmentHash],
      );
      await client.query('COMMIT');
      await syncEvent(integration.id, integration.connection_id, req.actor.userId, 'OSCAR_CONSULTATION_STARTED', 'success');
      res.status(201).json({ consultation: rows[0], localPatient: { id: patientId, firstName: name.firstName, lastName: name.lastName }, duplicatePrevented: false });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  app.post('/oscar/consultations/:id/attach-note', authenticate, requirePaidSubscription, async (req, res) => {
    const consultationId = uuid.parse(req.params.id);
    const noteId = uuid.parse(z.object({ noteId: z.string() }).parse(req.body).noteId);
    const { rows } = await adminPool.query(
      `UPDATE public.oscar_consultation_links l SET note_id=$3,updated_at=now()
        FROM public.patient_notes n
       WHERE l.id=$1 AND l.physician_id=$2 AND n.id=$3 AND n.physician_id=$2
         AND n.patient_id=l.patient_id AND (l.note_id IS NULL OR l.note_id=n.id)
       RETURNING l.id,l.note_id`,
      [consultationId, req.actor.userId, noteId],
    );
    if (!rows[0]) { res.status(404).json({ error: 'Consultation or note not found' }); return; }
    res.json({ consultation: rows[0] });
  });

  app.get('/oscar/notes/:noteId/sync', authenticate, requirePaidSubscription, async (req, res) => {
    const noteId = uuid.parse(req.params.noteId);
    const { rows: linkRows } = await adminPool.query(
      `SELECT l.id AS consultation_id,i.display_name AS integration_name,i.mode
         FROM public.oscar_consultation_links l JOIN public.oscar_integrations i ON i.id=l.integration_id
         JOIN public.practice_members m ON m.practice_id=i.practice_id AND m.user_id=$2 AND m.is_active
        WHERE l.note_id=$1 AND l.physician_id=$2`,
      [noteId, req.actor.userId],
    );
    if (linkRows.length > 1) { res.status(409).json({error:'Multiple OSCAR consultations link this note. Review the appointment links before filing.'}); return; }
    if (!linkRows[0]) { res.json({ linked: false, sync: null }); return; }
    const { rows } = await adminPool.query(
      `SELECT id,consultation_link_id,status,attempt_count,last_attempt_at,sent_at,error_category,error_detail,
              resolution,reconciled_at,reconciliation_note
         FROM public.oscar_note_syncs WHERE note_id=$1 AND physician_id=$2`,
      [noteId, req.actor.userId],
    );
    if (rows[0] && rows[0].consultation_link_id !== linkRows[0].consultation_id) { res.status(409).json({error:'This note already has a filing record for a different appointment.'}); return; }
    res.json({ linked: true, consultationId: linkRows[0].consultation_id, integrationName: linkRows[0].integration_name, mode: linkRows[0].mode, sync: rows[0] ?? { status: 'NOT_SENT', attempt_count: 0 } });
  });

  /**
   * Ambiguous writes a person still has to look at in OSCAR: `UNKNOWN`, not yet
   * reconciled, oldest first. Scoped exactly like the rest of the OSCAR surface
   * — the caller must own the synchronization row and be an active member of the
   * integration's practice — so this cannot become a sideways view of another
   * clinician's chart. Identifiers and failure metadata only: no note body.
   */
  app.get('/oscar/syncs/unresolved', authenticate, requirePaidSubscription, async (req, res) => {
    const { rows } = await adminPool.query<{
      id: string; integration_id: string; integration_name: string; mode: 'live' | 'test';
      note_id: string; consultation_link_id: string; patient_id: string;
      first_name: string | null; last_name: string | null;
      attempt_count: number; error_category: string | null;
      last_attempt_at: Date | null; created_at: Date; updated_at: Date;
    }>(
      `SELECT s.id,s.integration_id,i.display_name AS integration_name,i.mode,
              s.note_id,s.consultation_link_id,l.patient_id,p.first_name,p.last_name,
              s.attempt_count,s.error_category,s.last_attempt_at,s.created_at,s.updated_at
         FROM public.oscar_note_syncs s
         JOIN public.oscar_integrations i ON i.id=s.integration_id
         JOIN public.practice_members pm ON pm.practice_id=i.practice_id AND pm.user_id=$1 AND pm.is_active
         JOIN public.users u ON u.id=$1 AND u.is_active
         JOIN public.oscar_consultation_links l ON l.id=s.consultation_link_id
         JOIN public.patients p ON p.id=l.patient_id
        WHERE s.physician_id=$1 AND s.status='UNKNOWN' AND s.reconciled_at IS NULL
        ORDER BY COALESCE(s.last_attempt_at,s.created_at) ASC`,
      [req.actor.userId],
    );
    res.json({
      syncs: rows.map((row) => ({
        id: row.id,
        integrationId: row.integration_id,
        integrationName: row.integration_name,
        mode: row.mode,
        noteId: row.note_id,
        consultationId: row.consultation_link_id,
        patientId: row.patient_id,
        patientLabel: [row.first_name, row.last_name].filter(Boolean).join(' '),
        attemptCount: row.attempt_count,
        errorCategory: row.error_category,
        lastAttemptAt: row.last_attempt_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      liveModeEnabled: config.OSCAR_LIVE_MODE_ENABLED,
    });
  });

  /**
   * Records what a human found in OSCAR for one ambiguous write.
   *
   * Deliberately narrow: it never contacts OSCAR, never changes `status`, and
   * never clears the retry guard. `not_sent` records that the note is not in the
   * chart; re-queueing that row is a separate, explicit action that does not
   * exist yet. This is bookkeeping on a decision a person made, not a retry.
   */
  app.post('/oscar/syncs/:id/reconcile', authenticate, requirePaidSubscription, async (req, res) => {
    const syncId = uuid.safeParse(req.params.id);
    if (!syncId.success) { res.status(404).json({ error: 'OSCAR synchronization not found' }); return; }
    const input = reconciliationInput.safeParse(req.body ?? {});
    if (!input.success) {
      res.status(400).json({
        error: 'Record what you found in OSCAR: choose a resolution and add a note of 1 to 500 characters.',
        code: 'invalid_reconciliation',
      });
      return;
    }

    const { rows } = await adminPool.query<{
      id: string; note_id: string; integration_id: string; practice_id: string;
      resolution: string; reconciled_at: Date; status: string;
    }>(
      `UPDATE public.oscar_note_syncs s
          SET reconciled_at=now(),reconciled_by=$2,reconciliation_note=$3,
              resolution=$4,updated_at=now()
         FROM public.oscar_integrations i
        WHERE s.id=$1 AND s.integration_id=i.id AND s.physician_id=$2
          AND s.status IN ('SENT','UNKNOWN') AND s.reconciled_at IS NULL
          AND EXISTS (
            SELECT 1 FROM public.practice_members pm
             WHERE pm.practice_id=i.practice_id AND pm.user_id=$2 AND pm.is_active
          )
        RETURNING s.id,s.note_id,s.integration_id,i.practice_id,s.resolution,s.reconciled_at,s.status`,
      [syncId.data, req.actor.userId, input.data.note, input.data.resolution],
    );
    const reconciled = rows[0];
    if (!reconciled) {
      const { rows: existing } = await adminPool.query<{ status: string; reconciled_at: Date | null }>(
        `SELECT s.status,s.reconciled_at
           FROM public.oscar_note_syncs s
           JOIN public.oscar_integrations i ON i.id=s.integration_id
           JOIN public.practice_members pm ON pm.practice_id=i.practice_id AND pm.user_id=$2 AND pm.is_active
          WHERE s.id=$1 AND s.physician_id=$2`,
        [syncId.data, req.actor.userId],
      );
      if (!existing[0]) { res.status(404).json({ error: 'OSCAR synchronization not found' }); return; }
      res.status(409).json({
        error: existing[0].reconciled_at
          ? 'This OSCAR synchronization was already reconciled.'
          : 'A destination check requires a sent or uncertain write.',
        code: existing[0].reconciled_at ? 'sync_already_reconciled' : 'sync_not_reconcilable',
      });
      return;
    }

    // The audit records the decision, not the operator's prose: the existing
    // helper strips note-shaped detail keys, and the note can never be mistaken
    // for clinical content in the audit trail either.
    await syncEvent(reconciled.integration_id, null, req.actor.userId, 'OSCAR_NOTE_SYNC_RECONCILED', 'success', undefined, { resolution: reconciled.resolution });
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType: 'OSCAR_NOTE_SYNC_RECONCILED',
      targetType: 'oscar_note_sync',
      targetId: reconciled.id,
      practiceId: reconciled.practice_id,
      outcome: 'success',
      detail: { resolution: reconciled.resolution },
    });
    res.json({
      sync: {
        id: reconciled.id,
        noteId: reconciled.note_id,
        integrationId: reconciled.integration_id,
        status: reconciled.status,
        resolution: reconciled.resolution,
        reconciledAt: reconciled.reconciled_at,
      },
    });
  });

  app.get('/oscar/syncs/:id/mock-receipt', authenticate, requirePaidSubscription, async (req, res) => {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) { res.status(404).json({error:'Test filing not found.'}); return; }
    const {rows} = await adminPool.query(
      `SELECT r.receipt_reference AS reference,r.received_at AS "receivedAt"
       FROM public.oscar_note_syncs s
       JOIN public.oscar_integrations i ON i.id=s.integration_id AND i.mode='test'
       JOIN public.practice_members m ON m.practice_id=i.practice_id AND m.user_id=$2 AND m.is_active
       JOIN public.oscar_consultation_links l ON l.id=s.consultation_link_id AND l.note_id=s.note_id
         AND l.integration_id=i.id AND l.physician_id=$2
       JOIN public.patient_notes n ON n.id=l.note_id AND n.patient_id=l.patient_id AND n.physician_id=$2
       LEFT JOIN private.oscar_mock_chart_receipts r ON r.integration_id=i.id
         AND r.patient_reference_hash=l.demographic_reference_hash AND r.content_hash=n.content_hash
         AND r.idempotency_key=s.idempotency_key
       WHERE s.id=$1 AND s.physician_id=$2`,[id.data,req.actor.userId],
    );
    if (!rows.length) { res.status(404).json({error:'Test filing not found.'}); return; }
    res.set('Cache-Control','no-store').json({receipt:rows[0].reference ? rows[0] : null});
  });

  app.post('/oscar/notes/:noteId/send', authenticate, requirePaidSubscription, async (req, res) => {
    const noteId = uuid.parse(req.params.noteId);
    const consultationId = z.object({ consultationId: z.string().uuid().optional() }).parse(req.body ?? {}).consultationId ?? null;
    const { rows } = await adminPool.query<IntegrationAccess & { link_id: string; demographic_reference_hash: string; note_status: string; signed_at: Date | null; content_hash: string | null }>(
      `SELECT i.id,i.practice_id,i.display_name,i.base_url,i.time_zone,i.mode,i.adapter_profile,i.status,
              i.client_key_ciphertext,i.client_secret_ciphertext,
              c.id AS connection_id,c.status AS connection_status,c.provider_reference,c.provider_display_name,
              c.access_token_ciphertext,c.access_token_secret_ciphertext,
              l.id AS link_id,l.demographic_reference_hash,n.status AS note_status,n.signed_at,n.content_hash
         FROM public.oscar_consultation_links l
         JOIN public.patient_notes n ON n.id=l.note_id AND n.patient_id=l.patient_id AND n.physician_id=$1
         JOIN public.oscar_integrations i ON i.id=l.integration_id
         JOIN public.practice_members m ON m.practice_id=i.practice_id AND m.user_id=$1 AND m.is_active
         JOIN public.oscar_provider_connections c ON c.id=l.provider_connection_id AND c.user_id=$1 AND c.status='connected'
        WHERE n.id=$2 AND l.physician_id=$1 AND ($3::uuid IS NULL OR l.id=$3)`,
      [req.actor.userId, noteId, consultationId],
    );
    if (rows.length > 1) { res.status(409).json({error:'Select one OSCAR appointment for this note.'}); return; }
    const record = rows[0];
    if (!record) { res.status(404).json({ error: 'OSCAR-linked note not found' }); return; }
    if (denyDisabledLiveMode(record.mode, res)) return;
    if (record.note_status !== 'approved' || !record.signed_at || !record.content_hash) {
      res.status(409).json({ error: 'Finalize and sign the note before sending it to OSCAR Pro', code: 'note_not_finalized' });
      return;
    }
    if (record.mode === 'live' && record.adapter_profile !== 'oscar_rest_v1') {
      res.status(409).json({
        error: 'A Superadmin must verify and select the OSCAR REST adapter profile before clinical write-back can be qualified.',
        code: 'adapter_profile_unverified',
      });
      return;
    }
    const idempotencyKey = digest(`${record.id}:${noteId}:${record.content_hash}`);
    const syncId = randomUUID();
    type SyncClaim = { id: string; consultation_link_id: string; status: string; idempotency_key: string };
    const { rows: syncRows } = await adminPool.query<SyncClaim>(
      `INSERT INTO public.oscar_note_syncs
         (id,consultation_link_id,note_id,integration_id,physician_id,idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT DO NOTHING
       RETURNING id,consultation_link_id,status,idempotency_key`,
      [syncId, record.link_id, noteId, record.id, req.actor.userId, idempotencyKey],
    );
    // Concurrent inserts can conflict on the link or idempotency key as well as the note.
    // Read the winner in a fresh statement so a just-committed row is visible.
    const sync = syncRows[0] ?? (await adminPool.query<SyncClaim>(
      `SELECT id,consultation_link_id,status,idempotency_key FROM public.oscar_note_syncs
        WHERE note_id=$1 AND integration_id=$2 AND physician_id=$3`,
      [noteId, record.id, req.actor.userId],
    )).rows[0];
    if (!sync || sync.consultation_link_id !== record.link_id) { res.status(409).json({error:'A different consultation already claimed this note.'}); return; }
    if (sync.idempotency_key !== idempotencyKey) {
      res.status(409).json({
        error: 'The finalized note changed after OSCAR synchronization was prepared. Review the record before trying again.',
        code: 'finalized_note_changed',
      });
      return;
    }
    if (sync.status === 'SENT') { res.json({ status: 'SENT', duplicatePrevented: true }); return; }
    if (sync.status === 'UNKNOWN') {
      res.status(409).json({
        error: 'OSCAR may already contain this note. Confirm the OSCAR record before retrying.',
        code: 'sync_outcome_unknown',
      });
      return;
    }
    await adminPool.query(
      `UPDATE public.oscar_note_syncs
          SET status='UNKNOWN',error_category='stale_send_outcome',
              error_detail='A previous send attempt did not record a confirmed outcome. Verify OSCAR before retrying.',
              updated_at=now()
        WHERE id=$1 AND status='SENDING' AND last_attempt_at < now()-interval '2 minutes'`,
      [sync.id],
    );
    const { rows: claimedRows } = await adminPool.query<{ id: string }>(
      `UPDATE public.oscar_note_syncs
          SET status='SENDING',attempt_count=attempt_count+1,last_attempt_at=now(),
              error_category=NULL,error_detail=NULL,updated_at=now()
        WHERE id=$1 AND status IN ('NOT_SENT','FAILED')
        RETURNING id`,
      [sync.id],
    );
    if (!claimedRows[0]) {
      const { rows: currentRows } = await adminPool.query<{ status: string }>(
        `SELECT status FROM public.oscar_note_syncs WHERE id=$1`,
        [sync.id],
      );
      if (currentRows[0]?.status === 'SENT') {
        res.json({ status: 'SENT', duplicatePrevented: true });
        return;
      }
      if (currentRows[0]?.status === 'UNKNOWN') {
        res.status(409).json({
          error: 'OSCAR may already contain this note. Confirm the OSCAR record before retrying.',
          code: 'sync_outcome_unknown',
        });
        return;
      }
      res.status(409).json({ error: 'This note is already being sent', code: 'sync_in_progress' });
      return;
    }
    await syncEvent(record.id, record.connection_id, req.actor.userId, 'OSCAR_NOTE_SEND_STARTED', 'success');

    if (record.mode !== 'test') {
      const errorDetail = 'Live note payload contract has not been verified for this OSCAR installation.';
      await adminPool.query(`UPDATE public.oscar_note_syncs SET status='FAILED',error_category='live_schema_unverified',error_detail=$2,updated_at=now() WHERE id=$1`, [sync.id, errorDetail]);
      await syncEvent(record.id, record.connection_id, req.actor.userId, 'OSCAR_NOTE_SEND_FAILED', 'failure', 'live_schema_unverified');
      res.status(501).json({ error: errorDetail, code: 'live_schema_unverified', status: 'FAILED' });
      return;
    }

    const externalReference = `mock-note-${digest(idempotencyKey).slice(0, 16)}`;
    // The mock destination commits before the sender acknowledges the delivery.
    // Inspecting the receipt later reads that destination, never the sender's status.
    const receipt = await adminPool.query(
      `INSERT INTO private.oscar_mock_chart_receipts AS r
         (integration_id,idempotency_key,patient_reference_hash,content_hash,receipt_reference)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT(integration_id,idempotency_key) DO UPDATE
       SET receipt_reference=r.receipt_reference
       WHERE r.patient_reference_hash=excluded.patient_reference_hash AND r.content_hash=excluded.content_hash
         AND r.receipt_reference=excluded.receipt_reference RETURNING receipt_reference`,
      [record.id,idempotencyKey,record.demographic_reference_hash,record.content_hash,externalReference],
    );
    if (!receipt.rowCount) {
      await adminPool.query(`UPDATE public.oscar_note_syncs SET status='UNKNOWN',error_category='receipt_mismatch',updated_at=now() WHERE id=$1`, [sync.id]);
      await syncEvent(record.id, record.connection_id, req.actor.userId, 'OSCAR_NOTE_SEND_FAILED', 'failure', 'receipt_mismatch');
      res.status(409).json({ error:'The mock destination receipt does not match this filing. Check the destination chart.', code:'sync_outcome_unknown' });
      return;
    }
    await adminPool.query(`UPDATE public.oscar_note_syncs SET status='SENT',sent_at=now(),external_note_reference=$2,updated_at=now() WHERE id=$1`, [sync.id, externalReference]);
    await syncEvent(record.id, record.connection_id, req.actor.userId, 'OSCAR_NOTE_SEND_SUCCEEDED', 'success', undefined, { mode: 'test' });
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'OSCAR_NOTE_SEND_SUCCEEDED', targetType: 'oscar_note_sync', targetId: sync.id, practiceId: record.practice_id, outcome: 'success', detail: { mode: 'test' } });
    res.json({ status: 'SENT', mode: 'test', duplicatePrevented: false });
  });
}

async function authorizedIntegration(userId: string, integrationId: string): Promise<IntegrationAccess | undefined> {
  const { rows } = await adminPool.query<IntegrationAccess>(
    `SELECT i.id,i.practice_id,i.display_name,i.base_url,i.time_zone,i.mode,i.adapter_profile,i.status,
            i.capabilities,i.last_connection_test_at,i.last_connection_test_status,
            i.last_connection_test_error_category,i.client_key_ciphertext,i.client_secret_ciphertext,
            c.id AS connection_id,c.status AS connection_status,c.provider_reference,c.provider_display_name,
            c.access_token_ciphertext,c.access_token_secret_ciphertext
       FROM public.oscar_integrations i
       JOIN public.practice_members pm ON pm.practice_id=i.practice_id AND pm.user_id=$1 AND pm.is_active
       JOIN public.users u ON u.id=$1 AND u.is_active
       LEFT JOIN public.oscar_provider_connections c ON c.integration_id=i.id AND c.user_id=$1
      WHERE i.id=$2 AND i.status<>'disconnected'
        AND EXISTS (SELECT 1 FROM public.practices p WHERE p.id=i.practice_id AND p.country<>'US')`,
    [userId, integrationId],
  );
  return rows[0];
}

async function connectedIntegration(userId: string, integrationId: string): Promise<IntegrationAccess | undefined> {
  const integration = await authorizedIntegration(userId, integrationId);
  return integration?.connection_status === 'connected' ? integration : undefined;
}

function integrationClientCredentials(integration: Pick<IntegrationAccess, 'id' | 'client_key_ciphertext' | 'client_secret_ciphertext'>): { consumerKey: string; consumerSecret: string } {
  if (!integration.client_key_ciphertext || !integration.client_secret_ciphertext) {
    throw new OscarProtocolError('This OSCAR installation is not configured with a registered client', 'client_not_configured', 503);
  }
  return {
    consumerKey: decryptOscarCredential(integration.client_key_ciphertext, `integration:${integration.id}:client-key`),
    consumerSecret: decryptOscarCredential(integration.client_secret_ciphertext, `integration:${integration.id}:client-secret`),
  };
}

function connectionCredentials(integration: IntegrationAccess): OscarCredentialSet {
  if (!integration.connection_id || !integration.access_token_ciphertext || !integration.access_token_secret_ciphertext) {
    throw new OscarProtocolError('The OSCAR provider authorization is incomplete', 'provider_unverified', 409);
  }
  return {
    baseUrl: integration.base_url,
    ...integrationClientCredentials(integration),
    accessToken: decryptOscarCredential(integration.access_token_ciphertext, `connection:${integration.connection_id}:access-token`),
    accessTokenSecret: decryptOscarCredential(integration.access_token_secret_ciphertext, `connection:${integration.connection_id}:access-secret`),
  };
}

async function providerConnectionId(integrationId: string, userId: string): Promise<string> {
  const id = randomUUID();
  const { rows } = await adminPool.query<{ id: string }>(
    `INSERT INTO public.oscar_provider_connections (id,integration_id,user_id,status)
     VALUES ($1,$2,$3,'pending') ON CONFLICT (integration_id,user_id) DO UPDATE SET updated_at=now()
     RETURNING id`, [id, integrationId, userId],
  );
  return rows[0]!.id;
}

async function ownsNote(userId: string, noteId: string): Promise<boolean> {
  const { rowCount } = await adminPool.query(`SELECT 1 FROM public.patient_notes WHERE id=$1 AND physician_id=$2`, [noteId, userId]);
  return rowCount === 1;
}



async function syncEvent(integrationId: string, connectionId: string | null, actorUserId: string, eventType: string, outcome: 'success' | 'failure', errorCategory?: string, detail: Record<string, unknown> = {}): Promise<void> {
  await adminPool.query(
    `INSERT INTO public.oscar_sync_events (integration_id,provider_connection_id,actor_user_id,event_type,outcome,error_category,detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [integrationId, connectionId, actorUserId, eventType, outcome, errorCategory ?? null, JSON.stringify(safeAuditDetail(detail))],
  );
}

async function connectionSuccess(integration: IntegrationAccess): Promise<void> {
  await adminPool.query(`UPDATE public.oscar_integrations SET status='connected',last_success_at=now(),updated_at=now() WHERE id=$1`, [integration.id]);
  if (integration.connection_id) await adminPool.query(`UPDATE public.oscar_provider_connections SET last_success_at=now(),last_failure_at=NULL,last_failure_category=NULL,updated_at=now() WHERE id=$1`, [integration.connection_id]);
}

async function connectionFailure(integration: IntegrationAccess, category: string, actorUserId: string): Promise<void> {
  const requiresReauthorization = requiresOscarReauthorization(new OscarProtocolError('', category));
  const installationFailure = new Set([
    'network_failure',
    'timeout',
    'rate_limited',
    'oscar_unavailable',
    'malformed_response',
    'request_rejected',
  ]).has(category);

  if (installationFailure) {
    await markIntegrationFailure(integration.id, category);
  } else {
    // A resource-level failure (for example a missing demographic) is useful
    // history, but it does not make the OSCAR installation unavailable.
    await adminPool.query(
      `UPDATE public.oscar_integrations
          SET last_failure_at=now(),last_failure_category=$2,updated_at=now()
        WHERE id=$1`,
      [integration.id, category],
    );
  }
  if (!integration.connection_id) return;
  if (requiresReauthorization) {
    await adminPool.query(
      `UPDATE public.oscar_provider_connections
          SET status='requires_reauth',access_token_ciphertext=NULL,
              access_token_secret_ciphertext=NULL,last_failure_at=now(),
              last_failure_category=$2,updated_at=now()
        WHERE id=$1`,
      [integration.connection_id, category],
    );
    // Capabilities belong to the installation/version. One provider's expired
    // authorization must not make OAuth or provider lookup appear unsupported
    // to every other doctor using the same organization integration.
    await adminPool.query(
      `UPDATE public.oscar_integrations i
          SET status=CASE
                WHEN EXISTS (
                  SELECT 1 FROM public.oscar_provider_connections c
                   WHERE c.integration_id=i.id AND c.status='connected'
                ) THEN 'connected'
                ELSE 'ready'
              END,
              updated_at=now()
        WHERE i.id=$1 AND i.status<>'disconnected'`,
      [integration.id],
    );
    await syncEvent(integration.id, integration.connection_id, actorUserId, 'REAUTH_REQUIRED', 'failure', category);
    await recordPlatformAudit({
      actorUserId,
      eventType: 'REAUTH_REQUIRED',
      targetType: 'oscar_integration',
      targetId: integration.id,
      practiceId: integration.practice_id,
      outcome: 'failure',
      detail: { category },
    });
    return;
  }
  await adminPool.query(
    `UPDATE public.oscar_provider_connections
        SET last_failure_at=now(),last_failure_category=$2,updated_at=now()
      WHERE id=$1`,
    [integration.connection_id, category],
  );
}

async function markIntegrationFailure(integrationId: string, category: string): Promise<void> {
  await adminPool.query(`UPDATE public.oscar_integrations SET status='degraded',last_failure_at=now(),last_failure_category=$2,updated_at=now() WHERE id=$1`, [integrationId, category]);
}

async function markOAuthFailure(integrationId: string, category: string): Promise<void> {
  const installationFailure = new Set([
    'network_failure',
    'timeout',
    'rate_limited',
    'oscar_unavailable',
    'malformed_response',
    'request_rejected',
    'client_not_configured',
  ]).has(category);

  await adminPool.query(
    `UPDATE public.oscar_integrations i
        SET status=CASE
              WHEN $2::boolean THEN 'degraded'
              WHEN EXISTS (
                SELECT 1 FROM public.oscar_provider_connections c
                 WHERE c.integration_id=i.id AND c.status='connected'
              ) THEN 'connected'
              ELSE 'ready'
            END,
            last_failure_at=now(),last_failure_category=$3,updated_at=now()
      WHERE i.id=$1 AND i.status<>'disconnected'`,
    [integrationId, installationFailure, category],
  );
}

function callbackUrlWithState(state: string): string {
  const url = new URL(config.OSCAR_CALLBACK_URL ?? `${(config.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '')}/oscar/callback`);
  url.searchParams.set('state', state);
  return url.toString();
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function setCapability(
  integrationId: string,
  capability: string,
  state: OscarCapabilityState,
): Promise<void> {
  await adminPool.query(
    `UPDATE public.oscar_integrations
        SET capabilities=jsonb_set(capabilities,ARRAY[$2],to_jsonb($3::text),true),updated_at=now()
      WHERE id=$1`,
    [integrationId, capability, state],
  );
}

function capabilitySupported(mode: 'live' | 'test'): OscarCapabilityState {
  return mode === 'test' ? 'test_supported' : 'supported';
}

function denyDisabledLiveMode(mode: 'live' | 'test', res: Response): boolean {
  if (mode !== 'live' || config.OSCAR_LIVE_MODE_ENABLED) return false;
  res.status(503).json({
    error: 'Live OSCAR is disabled until an authorized clinic installation completes vendor and sandbox qualification.',
    code: 'live_mode_disabled',
  });
  return true;
}

function simulatedConnectionFailure(
  scenario: 'authentication_failure' | 'authorization_failure' | 'timeout' | 'unavailable',
): OscarProtocolError {
  if (scenario === 'authentication_failure') {
    return new OscarProtocolError('Your OSCAR connection needs attention. Reconnect OSCAR Pro to continue.', scenario, 409);
  }
  if (scenario === 'authorization_failure') {
    return new OscarProtocolError('OSCAR refused this provider operation', scenario, 409);
  }
  if (scenario === 'timeout') return new OscarProtocolError('OSCAR did not respond in time', 'timeout', 504);
  return new OscarProtocolError('OSCAR Pro is temporarily unavailable', 'oscar_unavailable', 503);
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function splitPatientLabel(label: string): { firstName: string; lastName: string } {
  const parts = label.trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0]!, lastName: 'OSCAR patient' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts.at(-1)! };
}

function errorCategory(error: unknown): string {
  return error instanceof OscarProtocolError ? error.category : 'internal_failure';
}

function sendOscarError(res: Response, error: unknown, fallback: string): void {
  if (error instanceof OscarProtocolError) {
    res.status(error.status).json({ error: error.message, code: error.category });
    return;
  }
  res.status(502).json({ error: fallback, code: 'oscar_connection_failed' });
}
