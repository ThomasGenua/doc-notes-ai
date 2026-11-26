/**
 * Outbound fax, behind an adapter.
 *
 * Referrals in Ontario still travel by fax, and the pilot's clinics have fax
 * accounts, not HL7 endpoints. The adapter shape exists so the wire can be a
 * contracted provider (SRFax is the shape implemented — a Canadian-hosted
 * HTTPS API commonly used by clinics) without the routes knowing which.
 *
 * Fail-closed is the whole design: with FAX_PROVIDER unset there is no
 * adapter, the job row stays 'queued', and the caller gets a 503 that says
 * so. The lab interface set this precedent — an unsent thing must never be
 * recorded as sent because a person clicked Send.
 *
 * PHIPA note, enforced in routes.ts rather than here: the fax body is PHI
 * leaving the system, so the disclosure is written to the audit log BEFORE
 * the provider is called, and a failure to write it refuses the send.
 */

export interface FaxSendRequest {
  recipientName: string;
  /** Digits only, 10 or 11 with leading 1. */
  recipientFax: string;
  subject: string;
  /** Plain text; the adapter renders or wraps it as the provider requires. */
  contentText: string;
  senderName: string;
}

export interface FaxSendResult {
  ok: boolean;
  /** Provider's job identifier when accepted. */
  providerJobId?: string;
  /** Human-readable failure when not. */
  error?: string;
}

/**
 * One received fax, in the provider-agnostic shape the inbound webhook and the
 * poller share. `documentUrl` is fetched server-side; it is never rendered or
 * logged. The envelope is this deployment's contract, not a documented SRFax
 * webhook: no real provider has been qualified against it yet.
 */
export interface InboundFax {
  providerMessageId: string;
  fromFax: string;
  toFax: string;
  pages: number;
  receivedAt: string;
  documentUrl: string;
}

export interface FaxProvider {
  readonly name: string;
  send(request: FaxSendRequest): Promise<FaxSendResult>;
  /**
   * Undelivered/undownloaded inbound faxes for the poller. Optional because a
   * provider that only pushes webhooks cannot be listed. Absence is reported as
   * "not configured", never as "nothing arrived".
   */
  listInbound?: () => Promise<InboundFax[]>;
}

export interface SrfaxConfig {
  apiUrl: string;
  accountId: string;
  password: string;
  senderEmail: string;
  senderFax: string;
  /**
   * Operator-supplied relay that exposes the documented generic inbound list.
   * SRFax has no listing implemented here because its real response fields are
   * not present in this repository to verify; the relay is the honest seam.
   */
  inboundFeedUrl?: string;
}

/**
 * SRFax's Queue_Fax action: form-encoded POST, base64 text attachment,
 * Result/ResultError JSON envelope. Everything specific to them stays inside
 * this function.
 */
export function srfaxProvider(cfg: SrfaxConfig): FaxProvider {
  const provider: FaxProvider = {
    name: 'srfax',
    async send(request: FaxSendRequest): Promise<FaxSendResult> {
      const form = new URLSearchParams({
        action: 'Queue_Fax',
        access_id: cfg.accountId,
        access_pwd: cfg.password,
        sCallerID: cfg.senderFax,
        sSenderEmail: cfg.senderEmail,
        sFaxType: 'SINGLE',
        sToFaxNumber: request.recipientFax,
        sCoverPage: 'Standard',
        sCPToName: request.recipientName,
        sCPFromName: request.senderName,
        sCPSubject: request.subject,
        sFileName_1: 'document.txt',
        sFileContent_1: Buffer.from(request.contentText, 'utf8').toString('base64'),
      });

      let response: Response;
      try {
        response = await fetch(cfg.apiUrl, {
          method: 'POST',
          // Without this a hung provider leaves the fax_jobs row in 'sending'
          // forever; a timeout lands in the catch below like any other failure.
          signal: AbortSignal.timeout(60_000),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
      } catch {
        return { ok: false, error: 'Fax provider unreachable' };
      }

      if (!response.ok) {
        return { ok: false, error: `Fax provider refused the request (${response.status})` };
      }

      const parsed = (await response.json().catch(() => null)) as {
        Status?: string;
        Result?: unknown;
      } | null;
      if (!parsed || parsed.Status !== 'Success') {
        // The provider's Result carries their error text on failure. It names
        // the fax number at worst, never the document, so it is safe to keep.
        const detail = typeof parsed?.Result === 'string' ? parsed.Result : 'rejected';
        return { ok: false, error: `Fax provider error: ${detail}` };
      }
      return { ok: true, providerJobId: String(parsed.Result ?? '') };
    },
  };

  if (cfg.inboundFeedUrl) {
    const feedUrl = cfg.inboundFeedUrl;
    provider.listInbound = async (): Promise<InboundFax[]> => {
      let response: Response;
      try {
        response = await fetch(feedUrl, {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
          headers: {
            Accept: 'application/json',
            // The relay is operator-run; the same account credentials already
            // used for Queue_Fax authenticate this pull. Never logged.
            Authorization: `Basic ${Buffer.from(`${cfg.accountId}:${cfg.password}`, 'utf8').toString('base64')}`,
          },
        });
      } catch {
        throw new Error('Fax inbound feed unreachable');
      }
      if (!response.ok) throw new Error(`Fax inbound feed refused the request (${response.status})`);
      const parsed = (await response.json().catch(() => null)) as { items?: unknown } | null;
      if (!parsed || !Array.isArray(parsed.items)) throw new Error('Fax inbound feed returned an unexpected shape');
      if (parsed.items.length > 100) throw new Error('Fax inbound feed returned too many items');
      return parsed.items as InboundFax[];
    };
  }

  return provider;
}

export interface FaxEnv {
  FAX_PROVIDER?: string | undefined;
  FAX_API_URL?: string | undefined;
  FAX_ACCOUNT_ID?: string | undefined;
  FAX_PASSWORD?: string | undefined;
  FAX_SENDER_EMAIL?: string | undefined;
  FAX_SENDER_FAX?: string | undefined;
  FAX_INBOUND_FEED_URL?: string | undefined;
}

/**
 * The configured provider, or null — and null must stay meaningful: routes
 * treat it as "queue the job and say 503", never as permission to pretend.
 */
export function providerFromEnv(env: FaxEnv): FaxProvider | null {
  if (env.FAX_PROVIDER !== 'srfax') return null;
  const { FAX_API_URL, FAX_ACCOUNT_ID, FAX_PASSWORD, FAX_SENDER_EMAIL, FAX_SENDER_FAX } = env;
  if (!FAX_API_URL || !FAX_ACCOUNT_ID || !FAX_PASSWORD || !FAX_SENDER_EMAIL || !FAX_SENDER_FAX) {
    return null;
  }
  return srfaxProvider({
    apiUrl: FAX_API_URL,
    accountId: FAX_ACCOUNT_ID,
    password: FAX_PASSWORD,
    senderEmail: FAX_SENDER_EMAIL,
    senderFax: FAX_SENDER_FAX,
    ...(env.FAX_INBOUND_FEED_URL ? { inboundFeedUrl: env.FAX_INBOUND_FEED_URL } : {}),

  });
}

/** Strip formatting a human typed; keep only what a fax switch dials. */
export function normalizeFaxNumber(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith('1')) return digits;
  return null;
}
