import {useEffect, useRef, useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {apiPostText} from '@/lib/api/client';
import {isHeldLabReceipt, previewManualLab, type LabReceipt, type ManualLabPreview} from '@/lib/manualLabIntake';
import {SAMPLE_HL7, SAMPLE_HL7_OLIS_BATCH, SAMPLE_HL7_HRM_REPORT} from '@/utils/hl7Parser';

const examples = [SAMPLE_HL7, SAMPLE_HL7_OLIS_BATCH, SAMPLE_HL7_HRM_REPORT];
const comparable = (raw: string) => raw.replace(/\r\n?/g,'\n').trim();
const sampleText = new Set(examples.map(comparable));

export function ManualLabIntake({owner, examplesEnabled = false, onQueued}: {owner: string; examplesEnabled?: boolean; onQueued?: () => void}) {
  const ui = useUiTranslation();
  const [raw, setRaw] = useState(''), [sample, setSample] = useState(false), [preview, setPreview] = useState<ManualLabPreview | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [receipt, setReceipt] = useState<(LabReceipt & {control: string}) | null>(null);
  const [history, setHistory] = useState<Array<{id:string; control:string}>>([]), [copyNotice, setCopyNotice] = useState('');
  const source = useRef(''), alive = useRef(true), pending = useRef<Promise<void> | null>(null);
  useEffect(() => {alive.current = true; return () => {alive.current = false;};}, []);
  function edit(text: string, example: boolean) {
    source.current = text; setRaw(text); setSample(example && !!text); setPreview(null); setError(''); setReceipt(null); setCopyNotice('');
  }
  useUnsavedWork('manual-held-lab:' + owner, {
    dirty: () => !sample && !!source.current.trim(),
    // Generic navigation must never submit a clinical report on someone's behalf.
    save: async () => {await pending.current; return !source.current.trim();},
    discard: async () => {await pending.current; if (alive.current) edit('', false);},
    abandon: () => {alive.current = false; source.current = '';},
  });
  function review() {
    const next = previewManualLab(raw);
    if (next.kind !== 'oversize' && sampleText.has(comparable(raw))) setSample(true);
    setPreview(next); setError(''); setReceipt(null);
  }
  function queue() {
    if (pending.current || !alive.current || sample || preview?.kind !== 'lab' || raw !== source.current) return;
    const control = preview.control, wire = source.current;
    setBusy(true); setError('');
    const send = async () => {
      try {
        const result = await apiPostText<unknown>('/interop/hl7/inbound', wire);
        if (!alive.current) return;
        if (result.error || !isHeldLabReceipt(result.data, control)) {
          setError(result.error?.message || ui('No matching server receipt was returned.')); return;
        }
        const accepted = result.data;
        edit('', false); setReceipt({...accepted, control});
        setHistory(old => [{id:accepted.intakeId, control},...old.filter(r => r.id !== accepted.intakeId)].slice(0,10));
        onQueued?.();
      } catch {if (alive.current) setError(ui('No matching server receipt was returned.'));}
      finally {if (alive.current) setBusy(false);}
    };
    pending.current = send().finally(() => {pending.current = null;});
  }
  async function copy(text: string) {
    try {await navigator.clipboard.writeText(text); if (alive.current) setCopyNotice(ui('Copied'));}
    catch {if (alive.current) setCopyNotice(ui('Copy failed. Select and copy the visible text manually.'));}
  }
  return <fieldset aria-label={ui('Manual lab intake')} aria-busy={busy} disabled={busy} className="grid gap-3 rounded border p-3">
    <legend>{ui('Manual lab intake')}</legend>
    <p>{ui('Preview stays in this browser. Sending places the original in the identity holding queue, not in a chart.')}</p>
    {examplesEnabled && <div className="flex flex-wrap gap-2">{(['Sample lab','OLIS batch example','HRM report example'] as const).map((label,i) =>
      <Button type="button" variant="outline" key={label} disabled={!!raw && !sample} onClick={() => edit(examples[i], true)}>{ui(label)}</Button>)}</div>}
    <label>{ui('HL7 message text')}<textarea className="block w-full rounded border p-2 font-mono text-xs" rows={5} autoComplete="off" spellCheck={false} value={raw} onChange={e => edit(e.target.value, sample)}/></label>
    <div className="flex flex-wrap gap-2"><Button type="button" disabled={!raw.trim()} onClick={review}>{ui('Preview lab message')}</Button>
      {raw && <Button type="button" variant="outline" onClick={() => edit('', false)}>{ui('Clear input')}</Button>}</div>
    {sample && <p>{ui('Example only. Clear the input before entering a real message.')}</p>}
    {preview && (preview.kind === 'lab' ? <>
      <p><span translate="no">{preview.facility} · {preview.control}</span></p>
      {preview.singlePatient ? <div translate="no">{preview.groups.map((g,i) => <div key={i}><p>{g.pid.patientName} · {g.pid.dateOfBirth} · {g.obr.testName}</p>
        <ul>{g.obx.map((o,j) => <li key={j}>{o.testName}: {o.value} {o.unit} ({o.referenceRange || '—'}) {o.abnormalFlag}</li>)}</ul></div>)}</div>
        : <p>{ui('No single patient segment. Do not assign these observations to a chart.')}</p>}
      {!!preview.issues.length && <ul lang="en">{preview.issues.map((issue,i) => <li key={i}>{issue.segment}: {issue.message}</li>)}</ul>}
      {!sample && <Button type="button" onClick={queue}>{ui('Send to identity holding queue')}</Button>}
    </> : preview.kind === 'document' ? <>
      <p>{ui('Document preview only. This screen does not file HRM reports.')}</p>
      {preview.document && <><pre translate="no" className="max-h-64 overflow-auto whitespace-pre-wrap">{preview.document.text}</pre>
        <Button type="button" variant="outline" onClick={() => void copy(preview.document!.text)}>{ui('Copy report text')}</Button></>}
    </> : <p role="alert">{ui(preview.kind === 'oversize' ? 'The message exceeds 1 MB. Do not truncate it.' :
      preview.kind === 'envelope' ? 'Enter one original message with a control ID. Do not combine deliveries.' : 'Only ORU R01 lab messages can be queued here.')}</p>)}
    {busy && <p role="status">{ui('Waiting for the holding queue receipt…')}</p>}
    {error && <p role="alert">{ui('Receipt not confirmed. Check the queue or retry the unchanged original.')} <span>{error}</span></p>}
    {receipt && <div><p role="status">{ui(receipt.idempotent ? 'Previously received. Check the existing intake for its current status.' :
      receipt.duplicate ? 'Possible duplicate held for review. No chart result was created.' : 'Received for identity review. No chart result was created.')}</p>
      <p>{ui('Incoming document sorting')} · <span translate="no">{receipt.control}</span></p>
      <details><summary>{ui('Server receipt')}</summary><pre translate="no" className="overflow-auto whitespace-pre-wrap">{receipt.ack.replace(/\r\n?/g,'\n')}</pre>
        <Button type="button" variant="outline" onClick={() => void copy(receipt.ack)}>{ui('Copy receipt')}</Button></details></div>}
    {copyNotice && <p role="status">{copyNotice}</p>}
    {!!history.length && <details><summary>{ui('Recent receipt references (this session)')}</summary><ol>{history.map(r=><li key={r.id} translate="no">{r.control} · {r.id}</li>)}</ol></details>}
  </fieldset>;
}
