import { useState } from 'react';
import { apiGet } from '@/lib/api/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';

type Sandbox={product:string;mapped:boolean;vendorVersion?:string;hosting?:string};
export function EmrIntegrationReadiness() {
  const ui = useUiTranslation();
  const [status, setStatus] = useState<string | null>(null);
  const [sandbox,setSandbox]=useState<Sandbox|null>(null);
  const [busy, setBusy] = useState(false);
  const [verified,setVerified]=useState(false);
  const [copied,setCopied]=useState(false);
  const check = async () => {
    setBusy(true);
    setVerified(false);
    setSandbox(null);
    const result = await apiGet<{
      live: boolean;
      configuredVendors: string[];
      clinicalConnection?: boolean;
      sandbox?: Sandbox | null;
    }>('/interop/emr/readiness');
    setBusy(false);
    if (!result.error && result.data) {
      setSandbox(result.data.sandbox ?? null);
      if (result.data.clinicalConnection) {
        setStatus(ui('Clinical FHIR connection configured. Verify filing access on the chart.'));
        return;
      }
    }
    setVerified(!result.error&&result.data?.live===false&&Array.isArray(result.data?.configuredVendors)&&result.data.configuredVendors.length===0);
    setStatus(result.error || result.data?.live !== false ? ui('Could not verify EMR connection status.') : ui('No live EMR connection is configured. Manual export is available; it does not file automatically.'));
  };
  return <div className="space-y-2 text-xs">
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void check()}>{ui('Check live EMR readiness')}</Button>
    {status && <><p role="status">{status}</p><p>{ui('To connect: identify the clinic’s EMR and province, obtain approved sandbox/API access, then qualify patient matching, privacy, reviewed filing and receipts. Do not enter credentials here.')}</p></>}
    {sandbox&&<section className="rounded border p-2">
     <strong>{ui('Configured sandbox')} · <span translate="no">{sandbox.product} {sandbox.vendorVersion} {sandbox.hosting}</span></strong>
     <p>{sandbox.mapped?ui('Clinician mapped'):ui('Clinician mapping required')} · {ui('Synthetic tests only. Vendor approval still required.')}</p>
    </section>}
    {verified&&<details className="space-y-2"><summary>{ui('PS Suite integration preparation')}</summary>
      <p>{ui('TELUS PS Suite is not TELUS CHR. Manual formatting is available; chart reading, automatic filing and vendor receipts are not connected.')}</p>
      <ol className="list-decimal pl-5 space-y-1">
        <li>{ui('Confirm the clinic product, version, province and hosting model.')}</li>
        <li>{ui('Obtain clinic authorization, TELUS partner requirements and an approved sandbox.')}</li>
        <li>{ui('Verify permitted chart access, patient matching, note filing, amendments and receipts.')}</li>
        <li>{ui('Test wrong-patient refusal, retries, unknown outcomes and revoked access before release.')}</li>
      </ol>
      <a href="https://support.cognisantmd.com/hc/en-us/sections/207205788-TELUS-PS-Suite-Integration-Set-Up" target="_blank" rel="noopener noreferrer" className="underline">{ui('PS Suite partner example — not approval for this app')}</a>
      <Button size="sm" variant="outline" onClick={async()=>{
        setCopied(false);
        try {await navigator.clipboard.writeText('Our clinic is evaluating a clinician-reviewed documentation app for TELUS PS Suite. Please confirm our exact PS Suite version and hosting model, the approved third-party integration/onboarding route, available sandbox documentation, supported patient/encounter lookup and note/addendum filing operations, receipt/reconciliation support, security review, fees and required agreements. We are not requesting production credentials by email. Live filing will remain disabled until approved and qualified.');setCopied(true);}catch{setStatus(ui('Could not copy. Please try again.'));}
      }}>{ui('Copy PS Suite onboarding questions')}</Button>
      {copied&&<p role="status">{ui('Questions copied. Nothing was sent to TELUS or your clinic.')}</p>}
    </details>}
  </div>;
}
