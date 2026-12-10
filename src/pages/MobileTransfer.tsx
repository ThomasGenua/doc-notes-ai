import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { transferNativeAudio, type TransferPatient } from '@/lib/companion/nativeTransfer';

type Bridge = { postMessage: (s: string) => void };
function bridge() {
  return (window as Window & { ReactNativeWebView?: Bridge }).ReactNativeWebView;
}
export default function MobileTransfer() {
  const ui = useUiTranslation();
  const { user, loading } = useAuth();
  if (!bridge()) return <RecorderAccess />;
  if (loading) return <p role="status">{ui('Loading account…')}</p>;
  if (!user)
    return (
      <main className="p-6">
        <h1>{ui('Recording handoff')}</h1>
        <Link className="underline" to="/auth?next=mobile-transfer">
          {ui('Sign in to select a patient')}
        </Link>
      </main>
    );
  return <Transfer key={user.id} owner={user.id} />;
}
function RecorderAccess() {
  const ui = useUiTranslation();
  const links = [
    ['iPhone', import.meta.env.VITE_RECORDER_IOS_URL],
    ['Android', import.meta.env.VITE_RECORDER_ANDROID_URL],
  ];
  return (
    <main className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-2xl font-semibold">{ui('Standalone phone recorder')}</h1>
      <p>
        {ui(
          'Open the GPTDoc Recorder app supplied by your clinic. Confirm recording consent and start the visit on the phone. Recording continues offline and while the screen is locked.',
        )}
      </p>
      <p>
        {ui(
          'After the visit, choose Send to desktop review in the recorder, sign in and confirm the patient. Open unfinished recordings in the desktop scribe to review the audio.',
        )}
      </p>
      {links
        .filter(([, url]) => typeof url === 'string' && url.startsWith('https://'))
        .map(([name, url]) => (
          <a className="block underline" key={name} href={url} rel="noreferrer">
            {ui('Get the {platform} recorder', { platform: name })}
          </a>
        ))}
      <Link className="underline" to="/app">
        {ui('Return to workspace')}
      </Link>
    </main>
  );
}
function Transfer({ owner }: { owner: string }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('mobile-transfer:' + owner);
  const [family, setFamily] = useState(''),
    [dob, setDob] = useState(''),
    [items, setItems] = useState<TransferPatient[] | null>(null);
  const [patient, setPatient] = useState<TransferPatient | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const active = useRef<{
    nonce: string;
    patient: TransferPatient;
    parts: string[];
    id?: string;
    total?: number;
    processing?: boolean;
  } | null>(null);
  useEffect(() => {
    const receive = async (e: Event) => {
      const msg = (e as CustomEvent).detail;
      const a = active.current;
      if (!a || !msg || msg.nonce !== a.nonce || a.processing) return;
      const fail = (message: string) => {
        active.current = null;
        setBusy(false);
        setNotice(message);
      };
      if (msg.type === 'error') {
        fail(
          ui(
            'The recorder could not release this file for the selected chart. Check its original account and patient.',
          ),
        );
        return;
      }
      if (
        msg.type !== 'chunk' ||
        !Number.isInteger(msg.total) ||
        msg.total < 1 ||
        msg.total > 150 ||
        msg.index !== a.parts.length ||
        typeof msg.data !== 'string' ||
        msg.data.length > 196608 ||
        typeof msg.id !== 'string' ||
        (a.id && (a.id !== msg.id || a.total !== msg.total))
      ) {
        fail(ui('The transfer was interrupted. Reopen the recording and retry.'));
        return;
      }
      a.id = msg.id;
      a.total = msg.total;
      a.parts.push(msg.data);
      if (a.parts.length < msg.total) {
        bridge()?.postMessage(JSON.stringify({ type: 'next', nonce: a.nonce, index: a.parts.length }));
        return;
      }
      a.processing = true;
      try {
        await transferNativeAudio(msg.id, a.parts.join(''), a.patient, () => active.current === a);
        if (active.current !== a) return;
        bridge()?.postMessage(JSON.stringify({ type: 'verified', nonce: a.nonce, id: msg.id }));
        fail(ui('Transfer verified. Open unfinished recordings in the desktop scribe to review this visit.'));
      } catch (error) {
        if (active.current === a)
          fail(
            error instanceof Error
              ? error.message
              : ui('Transfer failed. The local recording is available to retry.'),
          );
      }
    };
    window.addEventListener('gptdoc-transfer', receive);
    return () => {
      active.current = null;
      window.removeEventListener('gptdoc-transfer', receive);
    };
  }, [ui]);
  function clear() {
    setPatient(null);
    setItems(null);
    setConfirmed(false);
    setNotice('');
  }
  return (
    <main className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-2xl font-semibold">{ui('Send recording for desktop review')}</h1>
      {!bridge() ? (
        <p>{ui('Open a saved visit in the GPTDoc phone recorder to start its handoff.')}</p>
      ) : (
        <fieldset disabled={busy || client.busy} className="space-y-3">
          <label className="block">
            {ui('Patient family name')}
            <input
              className="block w-full rounded border p-2"
              value={family}
              onChange={(e) => {
                setFamily(e.target.value);
                clear();
              }}
            />
          </label>
          <label className="block">
            {ui('Date of birth')}
            <input
              type="date"
              className="block rounded border p-2"
              value={dob}
              onChange={(e) => {
                setDob(e.target.value);
                clear();
              }}
            />
          </label>
          <Button
            disabled={!family.trim() || !dob}
            onClick={async () => {
              clear();
              const r = await client.run<{ items: TransferPatient[] }>('native-import/locate', {
                family,
                dob,
              });
              setItems(r?.items ?? null);
            }}
          >
            {ui('Find my patient')}
          </Button>
          {items?.length === 0 && <p>{ui('No matching active chart.')}</p>}
          {items?.map((p) => (
            <label className="block" key={p.id}>
              <input
                name="chart"
                type="radio"
                checked={patient?.id === p.id}
                onChange={() => {
                  setPatient(p);
                  setConfirmed(false);
                }}
              />{' '}
              {p.name} · {p.dob} · {p.id.slice(-6)}
            </label>
          ))}
          {patient && (
            <label className="block">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              {ui(
                'I verified this recording belongs to {patient} and the patient consented to recording and transfer.',
                { patient: patient.name },
              )}
            </label>
          )}
          <Button
            disabled={!patient || !confirmed}
            onClick={() => {
              if (!patient || active.current) return;
              const nonce = crypto.randomUUID();
              active.current = { nonce, patient, parts: [] };
              setBusy(true);
              setNotice(ui('Transferring audio…'));
              bridge()?.postMessage(JSON.stringify({ type: 'begin', nonce, owner, patientId: patient.id }));
            }}
          >
            {ui('Transfer this recording')}
          </Button>
        </fieldset>
      )}
      <p role="status">{notice}</p>
      {client.error && <p role="alert">{client.error}</p>}
    </main>
  );
}
