import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { LearningClaim } from '@/lib/api/database.types';

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
export function CreditClaim({ entryId }: { entryId: string }) {
  const ui = useUiTranslation();
  const states: Record<LearningClaim['state'], string> = {
    requested: ui('Requested'),
    issued: ui('Issued'),
    revoked: ui('Revoked'),
  };
  const client = useWorkflowClient('cme:' + entryId);
  const [claim, setClaim] = useState<LearningClaim | null>(null);
  const [checked, setChecked] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [delivered, setDelivered] = useState(false);
  async function run(action: string, body: Record<string, unknown>) {
    const r = await client.run<{ claim: LearningClaim | null }>('credit-claims/' + action, body);
    if (r) {
      setClaim(r.claim);
      setChecked(true);
      setReceipt('');
    }
  }
  return (
    <details className="space-y-2 rounded border p-2">
      <summary>{ui('Accredited credit claim')}</summary>
      <Button variant="outline" disabled={client.busy} onClick={() => void run('status', { entryId })}>
        {ui('Check credit record')}
      </Button>
      {checked && !claim && (
        <>
          <p>
            {ui(
              'Prepare a request for the accredited program covering this activity. The packet includes your account reference, activity date, time and citation.',
            )}
          </p>
          <Button disabled={client.busy} onClick={() => void run('request', { entryId })}>
            {ui('Prepare claim for accreditor')}
          </Button>
        </>
      )}
      {claim && (
        <>
          <p role="status">
            {claim.packet.partner} · {claim.packet.program} · {states[claim.state]}
          </p>
          {claim.state === 'requested' && (
            <>
              <p>
                {ui(
                  'Send the downloaded request to your program through its submission channel. Import the signed receipt it returns.',
                )}
              </p>
              {claim.packet.directSubmission && (
                <Button
                  disabled={client.busy}
                  onClick={async () => {
                    const sent = await client.run<{ submitted: boolean }>('credit-claims/submit', {
                      id: claim.id,
                      confirmed: true,
                    });
                    setDelivered(!!sent?.submitted);
                  }}
                >
                  {ui('Submit activity to {partner}', { partner: claim.packet.partner })}
                </Button>
              )}
              {delivered && (
                <p role="status">
                  {ui('The program accepted the request. Check the credit record for its decision.')}
                </p>
              )}
              <Button
                variant="outline"
                onClick={() =>
                  download(
                    'credit-request-' + claim.id + '.json',
                    JSON.stringify(claim.packet, null, 2),
                    'application/json',
                  )
                }
              >
                {ui('Download claim request')}
              </Button>
            </>
          )}
          {claim.state === 'issued' && (
            <p>
              {claim.credits} {claim.packet.creditSystem} ·{' '}
              {ui('Certificate {number}', { number: claim.certificate ?? '' })}
              {claim.issuedOn && ' · ' + claim.issuedOn}
              {claim.certificateUrl && (
                <a className="block underline" href={claim.certificateUrl} target="_blank" rel="noreferrer">
                  {ui('Open certificate from accreditor')}
                </a>
              )}
            </p>
          )}
          {claim.signedReceipt && (
            <Button
              variant="outline"
              onClick={() =>
                download(
                  'credit-' + claim.state + '-' + claim.id + '.jwt',
                  claim.signedReceipt!,
                  'application/jwt',
                )
              }
            >
              {ui(claim.state === 'revoked' ? 'Download signed revocation' : 'Download signed certificate')}
            </Button>
          )}
          {claim.state !== 'revoked' && (
            <>
              <label className="block">
                {ui('Signed accreditor receipt')}
                <textarea
                  className="block w-full rounded border p-2"
                  maxLength={10000}
                  value={receipt}
                  onChange={(e) => setReceipt(e.target.value)}
                />
              </label>
              <Button
                disabled={client.busy || !receipt.trim()}
                onClick={() => void run('receipt', { id: claim.id, signedReceipt: receipt.trim() })}
              >
                {ui('Verify and import receipt')}
              </Button>
            </>
          )}
        </>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </details>
  );
}
