// Meeting demonstration only. Synthetic inputs, ephemeral keys, no network or database.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { digest } from '../src/clinical/connected/shared.js';
import { receiptAction, signedResult } from '../src/billing/partner-receipt.js';

const { values } = parseArgs({ options: { output: { type: 'string' } } });
const keys = generateKeyPairSync('ed25519');
const partner = {
  partner: 'hype-sandbox',
  issuerKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  claimProtocol: 'services-v2' as const,
};
const packet = {
  kind: 'claim',
  model: 'fee',
  protocol: partner.claimProtocol,
  partner: partner.partner,
  day: '2026-01-10',
  clinic: 'Synthetic clinic',
  account: 'demo-only',
  patient: { dob: '2000-01-01', healthNumber: '0000000000', versionCode: 'XX' },
  referring: '',
  services: [
    { code: 'X901A', units: 1, diagnosis: '000', amount: 5000 },
    { code: 'X902A', units: 1, diagnosis: '000', amount: 1200 },
  ],
  amount: 6200,
};
const requestId = randomUUID();
const requestHash = digest({ requestId, packet });
const request = { id: requestId, kind: packet.kind, request_hash: requestHash, packet };
console.log('Proposed HYPE Systems handoff · offline simulation · invented services and prices');
console.table(packet.services);

function sign(revision: number, corrected: boolean, patch = {}) {
  const services = packet.services.map(({ code, amount }, i) => {
    const rejected = !corrected && i === 1;
    return {
      position: i + 1,
      code,
      status: rejected ? 'rejected' : 'paid',
      paidCents: rejected ? 0 : amount,
      reason: rejected ? 'Synthetic correction needed' : '',
    };
  });
  return new SignJWT({
    requestId,
    requestHash,
    revision,
    reference: 'TEST-' + revision,
    stage: corrected ? 'paid' : 'adjusted',
    services,
    paidCents: corrected ? packet.amount : 5000,
    ...patch,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(partner.partner)
    .setAudience('gptdoc-visit-v2')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keys.privateKey);
}

// The same verification and revision checks used on signed imports. Only the
// storage is simulated. Each new balance replaces the previous one.
const history = new Map<number, string>();
let current = { revision: 0, stage: 'prepared', paidCents: 0 };
async function receive(signed: string) {
  const event = await signedResult(signed, request, partner);
  const hash = digest(event);
  const action = receiptAction(current, event, history.get(event.revision), hash);
  if (action === 'record') {
    history.set(event.revision, hash);
    current = event;
    console.log('Verified revision', event.revision, event.stage, 'CAD', (event.paidCents / 100).toFixed(2));
    console.table(event.services);
  }
  return action;
}

const original = await sign(1, false);
assert.equal(await receive(original), 'record');
const first = current.paidCents;
assert.equal(first, 5000);
assert.equal(await receive(original), 'replay');
await assert.rejects(receive(await sign(1, true)), { status: 409 });
await assert.rejects(receive(await sign(2, true, { requestHash: '0'.repeat(64) })), { status: 422 });
await assert.rejects(receive(await sign(2, true, { paidCents: 6100 })), { status: 422 });
assert.equal(history.size, 1);
assert.equal(current.paidCents, first);
const corrected = await sign(2, true);
assert.equal(await receive(corrected), 'record');
assert.equal(await receive(corrected), 'replay');
assert.equal(await receive(original), 'replay');
assert.equal(history.size, 2);
assert.equal(current.paidCents, packet.amount);
console.log(
  'Two revisions recorded. Replays kept the latest balance. Conflicting revision, wrong request hash and inconsistent total refused.',
);

if (values.output) {
  const dollars = (cents: number) => '$' + (cents / 100).toFixed(2);
  const html = `<!doctype html>
<html lang="en-CA"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>GPTDoc | Proposed Ontario pilot with HYPE Systems</title>
<style>
@page{size:letter;margin:0}*{box-sizing:border-box}
body{margin:0 auto;max-width:8.5in;font:15px/1.45 Arial,sans-serif;color:#16344a;padding:6%;border-top:10px solid #00796d}
header,footer,.numbers{display:flex;justify-content:space-between;align-items:center;gap:14px}
header,footer{color:#00796d;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase}
header strong{font-size:20px;text-transform:none;letter-spacing:-.6px;color:#16344a}
h1{font-size:35px;letter-spacing:-1px;line-height:1.1;margin:34px 0 12px}h2{margin:24px 0 8px;font-size:19px;letter-spacing:-.3px}
p{margin:6px 0 10px} .lead{font-size:17px;color:#3d586b}b{color:#00675d}
.numbers{background:#ecf6f4;border-left:4px solid #00796d;padding:15px 17px;font-size:13px}
.numbers b{font-size:25px;display:block}ol{margin:8px 0;padding-left:22px}li{margin-bottom:6px;padding-left:4px}
footer{border-top:1px solid #aec6c3;margin-top:26px;padding-top:12px;letter-spacing:.4px}
@media print{body{padding:.52in;print-color-adjust:exact;-webkit-print-color-adjust:exact}}
@media(max-width:520px){.numbers,header,footer{flex-wrap:wrap}}
</style>
<header><strong>GPTDoc</strong><span>Ontario pilot proposal &nbsp; / &nbsp; HYPE Systems</span></header>
<h1>One reviewed visit, one billing request</h1>
<p class="lead">Could a clinic send its approved billing details from GPTDoc to HYPE and see the result alongside the visit, without keying the same information twice?</p>
<h2>How the handoff could work</h2>
<p>The clinician selects the services, checks the chart and authorizes release. GPTDoc sends the approved billing fields and keeps the clinical excerpts in the chart. HYPE would return the status and payment for each service against the original request.</p>
<h2>Offline demonstration &nbsp;·&nbsp; Two invented services in CAD</h2>
<div class="numbers"><div>Requested<b>${dollars(packet.amount)}</b></div><div>First report<b>${dollars(first)}</b></div><div>Corrected total<b>${dollars(current.paidCents)}</b></div><div>Change<b>+${dollars(current.paidCents - first)}</b></div></div>
<p>The first report rejected one service. A correction paid it. Repeating either receipt left the total at ${dollars(current.paidCents)}. GPTDoc refused a conflicting revision, a different request hash and an inconsistent total.</p>
<h2>What a joint pilot would measure</h2>
<p>Compare each clinic’s usual workflow with the proposed handoff. Track minutes spent re-entering claims and reconciling payments, first reports with rejections, pending cases and payment changes. Count each visit once, including corrected visits.</p>
<h2>Decisions for the meeting</h2>
<ol>
<li><b>Technical</b> &nbsp; Who can confirm the sandbox, field mapping, acknowledgements and corrections? Start with invented cases and verify both systems agree.</li>
<li><b>Clinic</b> &nbsp; Which Ontario clinic could review the workflow? Agree on privacy review, support ownership and stop conditions before sharing patient information.</li>
<li><b>Commercial</b> &nbsp; Would a joint demo and reciprocal software referrals fit both customer bases? Track software subscriptions separately from patient billing.</li>
</ol>
<footer><span>Proposed workflow &nbsp;·&nbsp; Synthetic data only</span><span>HYPE validation pending</span></footer>
</html>`;
  await writeFile(values.output, html, { flag: 'wx', mode: 0o600 });
  console.log('Created the offline meeting handout.');
}
