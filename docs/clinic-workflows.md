# Clinic follow-through and field dictation

For the refill comparison, results callback note, highlighted-text evidence lookup, and scan/photo capture, see the [everyday clinician pilot guide](everyday-clinician-workflows.md).

## A signed promise without a task

In **End of Day → Untracked promises in signed notes**, choose the date the
note was signed (the clinic's time zone) and check the notes. Check additional
pages if offered. The feature searches the signed note text and treatment plan
for explicit English commitments by the clinician or clinic, e.g. “We will
call about the report.” It shows the original sentence and a link to the note.
It does not interpret every plan, conversation or language. Zero candidates
is not a clinical all-clear.

Choose a task already on that chart, create a follow-up assigned to yourself,
mark the item handled elsewhere, or dismiss it as not a clinic promise. Confirm
the decision. A matching noncancelled task from the same note version is
already tracked; a similar title alone is not proof. Cancelled tasks can
resurface. The signed note is unchanged. Nothing sends a message, makes a
referral, places an order, books a visit or files to an EMR.

## Staff-initiated calls from the clinic number

Manual calling and callback logging still work with **no phone integration**.
For a qualified clinic, open **Front desk → follow-up request → Callback
history → Call from clinic number**. Staff verify the displayed identity,
chart number, contact preference and permission. First the carrier rings a
staffed clinic handset. Staff press **1** to request the patient leg. Other
digits, expired or replayed requests, a changed chart number, a recorded refusal
for the current booking request, loss of eligibility or a consent directive prevent the connection. The technical history means
“requested”, not answered, booked, or discussed. Record the actual outcome and
next attempt separately. If initiation is uncertain, check the handset and
carrier log before retrying; there is a five-minute per-request cooldown.

### Operator setup (off by default)

1. Obtain clinic authorization for a carrier handling patient numbers, call
   audio/metadata, geography, retention, contractual safeguards and access
   controls. Do not assume Canadian-only routing. This is not an emergency
   service. Only ordinary +1 numbers without extensions are supported.
2. Provision a dedicated Twilio Voice account/subaccount for this clinic.
   Verify ownership of the outbound clinic caller ID with Twilio; provision a
   separate direct, staffed desk number (not an IVR, voicemail or forwarding
   loop). Caller-ID display ultimately depends on the receiving carrier. Set
   carrier spend alerts/limits and restrict account access.
3. Apply the server migrations. Set only server-side environment values:
   `CLINIC_DIAL_PRACTICE_ID` (one practice UUID), `CLINIC_DIAL_CALLER_ID`,
   `CLINIC_DIAL_DESK_NUMBER` (both E.164), `CLINIC_DIAL_PUBLIC_ORIGIN` (exact
   public HTTPS origin of this API, no path or trailing slash),
   `CLINIC_DIAL_ACCOUNT_SID` and `CLINIC_DIAL_AUTH_TOKEN` (secret). Set
   `CLINIC_DIAL_ENABLED=true` only after approval. An absent/invalid setting
   leaves manual calling in place. No browser setting can supply a phone number
   or turn this on. Rotate the carrier token through the deployment secret store.
4. The reverse proxy must forward POST
   `/telephony/clinic-dial/:attemptId/connect` with its form body and original
   `X-Twilio-Signature` untouched. No catch-all SPA rewrite, authentication
   challenge, cached response, or logged body on that path. Other routes retain
   their normal authentication. The server validates the canonical URL, signature,
   account, digits, active staff authorization, chart state, attempt SID and age.
5. With two **clinic-controlled test numbers, not a patient**, verify cancel,
   keypad timeout, correct caller ID, no recording, failed delivery and separate
   manual disposition. Review the carrier account's own logging/recording
   settings. GPTDoc requests no recording or transcription and never sends chart
   text to the carrier. Disable via `CLINIC_DIAL_ENABLED=false` and restart; old
   webhooks no longer connect. No production calls are part of automated tests.

Carrier specifications: [Calls API](https://www.twilio.com/docs/voice/api/call-resource),
[keypad confirmation](https://www.twilio.com/docs/voice/twiml/gather),
[signature validation](https://www.twilio.com/docs/usage/security#validating-requests).

## In-visit clinic protocol lookup

Open **Consultation tools → What does our clinic do here?**. Select your clinic
and ask a general question. Matching runs in the tab, not an external AI or
search provider. It ranks matching paragraphs from current, rights-confirmed
clinic playbooks; it does not generate policy. Expand the full original,
verify owner, jurisdiction, revision and review date, and check additional
pages where offered. The workbench library is where clinicians version,
approve and withdraw material. No clinic protocol or endorsement ships as a
default. Loss of membership, withdrawal, expiry or any newer version prevents
the server returning an older passage. The open preview is time-limited.

When applicable, select a question from the Ontario source catalogue and
review its population, exclusions, primary sources and current release. No
clinical sign-off means no reviewed answer. The clinician can mark whether
requirements differ for this session; this does not publish policy, infer
agreement or write a conclusion to a chart. Use normal escalation if the two
sources conflict.

## Desktop field dictation — synthetic qualification only

The development client has two verified native targets — an empty **Windows
Notepad** or **macOS TextEdit** field — and two opt-in, **unverified** targets
for **PS Suite** and **Accuro**. The EMR targets are never enabled by default:
each requires `GPTDOC_FIELD_DICTATION_DEV=1`, `fieldDictation.enabled=true` and
that exact target set to `true` in `desktop/config.json`, and their
process/bundle names remain placeholders until a human observes them on a real
install. Any other window, an unknown process, a populated field, a password
control or a window without a focused text input is refused with a typed reason;
nothing is typed, and the reviewed text stays on screen for manual copy. Outputs
are not filed into GPTDoc. This is not system-wide background listening.
Clinical use, EMR use in particular, and publicly distributed signed binaries
are not qualified.

On the target OS, install desktop dependencies and run
`npm --prefix desktop run build:field-helper` first (.NET Framework 4.x WPF
on Windows x64; Xcode Command Line Tools on Mac). Start the development client
with `GPTDOC_FIELD_DICTATION_DEV=1`; otherwise the feature is hidden. An
optional packaged dev build includes the locally built helper as a resource;
do not copy a helper from another OS. On macOS the operator must separately
authorize accessibility for the tested helper. Do not bypass Gatekeeper,
application control, signing or microphone permission checks.

1. Use a **synthetic patient** and record consent for the configured transcription
   service. Open the field-dictation panel in Consultations. Hold the button or
   Space to speak; release to stop (15-second cap), then edit and review the
   transcript. Field audio is not attached to the chart. No clipboard is used.
2. Confirm the words and select the destination. Within 45 seconds, focus an
   empty editor field and press Ctrl+Shift+F8 (Cmd+Shift+F8 on Mac). Check the
   nonactivating preview and destination; F9 with the same modifiers inserts
   once. F10 with those modifiers cancels. A clipped preview, lost focus, lock,
   unsupported field, blocked shortcut or timeout must not trigger a new write.
   If the result is unconfirmed, inspect the field before retrying.
3. Qualify actual OS/editor versions with synthetic text: change windows and
   fields, switch chart/account, lock the screen, deny accessibility/microphone,
   try a populated field and a browser password field, disconnect the
   transcription service, and double-confirm. Confirm there is no clipboard
   change, automatic save/submit, or entry in another destination. Record OS,
   editor and pass/fail only. A Windows/macOS clinical deployment, or adding an
   EMR destination, requires separate signing, physical-device and chart-identity
   qualification with the clinic.
