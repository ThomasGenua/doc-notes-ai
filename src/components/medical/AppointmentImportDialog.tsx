import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import { CLINIC_TIME_ZONE } from '@/lib/clinicTime';
import {
  IMPORT_COLUMNS, MAX_IMPORT_BYTES, parseAppointmentCsv, validateImportRow,
  type AppointmentImportResult, type AppointmentImportRow,
} from '@/lib/appointmentImport';

export function AppointmentImportButton({ onImported }: { onImported: () => void }) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" disabled={!user} onClick={() => setOpen(true)}>{ui('Import appointment CSV')}</Button>
    {open && user && <ImportDialog key={user.id} onClose={() => setOpen(false)} onImported={onImported} />}
  </>;
}

function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const ui = useUiTranslation();
  const [rows, setRows] = useState<AppointmentImportRow[]>([]);
  const [results, setResults] = useState<AppointmentImportResult[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Held already in the doctor's language: every caller passes a literal ui() string or errorMessage().
  const [message, setMessage] = useState<string | null>(null);
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);
  const notify = (text: string) => setMessage(text);
  const statusLabel = (status: AppointmentImportResult['status']) => {
    switch (status) {
      case 'ready': return ui('ready');
      case 'duplicate': return ui('duplicate');
      case 'error': return ui('error');
      case 'imported': return ui('imported');
    }
  };
  const errorMessage = (value: string) => {
    const record = /^Record (\d+): expected 7 columns\.$/.exec(value);
    if (record) return ui('Record {record}: expected 7 columns.', { record: record[1] });
    const malformed = /^Malformed CSV near record (\d+)\.$/.exec(value);
    if (malformed) return ui('Malformed CSV near record {record}.', { record: malformed[1] });
    if (value.startsWith('CSV header must be exactly:')) return ui('CSV header must match the documented format exactly.');
    return ui(value);
  };

  const loadFile = async (file: File | undefined) => {
    const request = ++sequence.current;
    setRows([]); setResults([]); setSelected([]); setConfirmed(false); setMessage(null);
    if (!file) return;
    setBusy(true);
    try {
      if (!/\.csv$/i.test(file.name)) throw new Error('Choose a .csv file. Images and OCR are not supported.');
      if (file.size > MAX_IMPORT_BYTES) throw new Error('CSV must be 256 KiB or smaller.');
      const bytes = await file.arrayBuffer();
      if (request !== sequence.current) return;
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new Error('CSV must be encoded as UTF-8.'); }
      const parsed = parseAppointmentCsv(text);
      setRows(parsed);
      const local = parsed.map(row => {
        const error = validateImportRow(row, CLINIC_TIME_ZONE);
        return error ? { row_number: row.row_number, status: 'error' as const, message: error } : null;
      }).filter((result): result is AppointmentImportResult & { status: 'error' } => result !== null);
      const valid = parsed.filter(row => !local.some(error => error.row_number === row.row_number));
      let remote: AppointmentImportResult[] = [];
      if (valid.length) {
        const { data, error } = await supabase.rpc<AppointmentImportResult[]>('review_appointment_import', {
          p_rows: JSON.stringify(valid), p_time_zone: CLINIC_TIME_ZONE, p_confirm: false,
        });
        if (error || !data) throw new Error(error?.message ?? 'Preview could not be loaded.');
        remote = data;
      }
      if (request !== sequence.current) return;
      setResults([...local, ...remote]);
      notify(ui('Preview only. Nothing has been saved. Select each reviewed appointment below.'));
    } catch (error) {
      if (request === sequence.current) notify(error instanceof Error ? errorMessage(error.message) : ui('CSV could not be read.'));
    } finally {
      if (request === sequence.current) setBusy(false);
    }
  };

  const save = async () => {
    if (busy || !confirmed || !selected.length) return;
    setBusy(true); setMessage(null);
    const request = ++sequence.current;
    const { data, error } = await supabase.rpc<AppointmentImportResult[]>('review_appointment_import', {
      p_rows: JSON.stringify(rows.filter(row => selected.includes(row.row_number)).map(row => ({
        ...row, reviewed_unlinked: row.patient_id === '',
      }))),
      p_time_zone: CLINIC_TIME_ZONE, p_confirm: true,
    });
    if (request !== sequence.current) return;
    setBusy(false); setConfirmed(false);
    if (error || !data) {
      notify(ui('Import was not confirmed. Retry the same file with unchanged external IDs after a connection failure. {detail}', { detail: error ? errorMessage(error.message) : ui('No response received') }));
      return;
    }
    setResults(previous => previous.map(result => data.find(next => next.row_number === result.row_number) ?? result));
    setSelected([]);
    if (data.some(result => result.status === 'error')) {
      notify(ui('No appointments were saved by this attempt. Review the row errors; the schedule may have changed.'));
    } else {
      notify(ui('{imported} appointments imported; {duplicates} duplicates skipped.', {
        imported: data.filter(result => result.status === 'imported').length,
        duplicates: data.filter(result => result.status === 'duplicate').length,
      }));
      onImported();
    }
  };

  return <Dialog open onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <DialogContent className="max-w-6xl max-h-[90vh] overflow-auto" onInteractOutside={event => { if (busy) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>{ui('Review appointment-book CSV')}</DialogTitle>
        <DialogDescription>{ui('Times use {timezone}. No patient is created or matched by name. Uploads stay in memory; nothing is saved until you confirm.', { timezone: CLINIC_TIME_ZONE })}</DialogDescription>
      </DialogHeader>
      <details className="text-sm space-y-2">
        <summary>{ui('Required CSV format and safety rules')}</summary>
        <p>{ui('UTF-8 CSV, at most 100 appointments and 256 KiB. Header (exact order):')}</p>
        <code className="break-all">{IMPORT_COLUMNS.join(',')}</code>
        <p>{ui('Use a stable external_id and the correct clinic UTC offset. Patient IDs must reference your active charts; names must match. Blank IDs require explicit unlinked review. Notes may be blank.')}</p>
        <p>{ui('Allowed durations:')} <code>15, 30, 45, 60, 90</code>. {ui('Allowed appointment types:')} <code>new-patient, follow-up, urgent, telehealth, annual-physical</code>.</p>
        <p>{ui('Timestamp example:')} <code>2026-11-04T09:00:00-05:00</code></p>
        <p>{ui('Duplicates are skipped. Overlaps are refused. Correct errors in the file or leave those rows unselected.')}</p>
        <p>{ui('Unlinked bookings cannot start a chart encounter until identity is resolved separately.')}</p>
      </details>
      <Label htmlFor="appointment-csv">{ui('Appointment CSV')}</Label>
      <Input id="appointment-csv" type="file" accept=".csv,text/csv" disabled={busy}
        onChange={event => { void loadFile(event.target.files?.[0]); event.target.value = ''; }} />
      {busy && <p role="status">{ui('Checking or saving appointments...')}</p>}
      {message && <p role={results.some(result => result.status === 'error') || !results.length ? 'alert' : 'status'}>{message}</p>}
      {rows.length > 0 && <div className="overflow-auto">
        <table className="w-full text-sm text-left">
          <caption className="sr-only">{ui('Appointment import review')}</caption>
          <thead><tr>{[ui('Review'), ui('Record / source ID'), ui('Patient / chart ID'), `${ui('Start')} (${CLINIC_TIME_ZONE})`, ui('Duration / type'), ui('Notes'), ui('Result')].map(title => <th key={title} className="p-2">{title}</th>)}</tr></thead>
          <tbody>{rows.map(row => {
            const result = results.find(item => item.row_number === row.row_number);
            return <tr key={row.row_number} className="border-t">
              <td className="p-2"><input type="checkbox" disabled={busy || result?.status !== 'ready'}
                aria-label={ui(row.patient_id ? 'Review record {record}' : 'Review record {record} and save unlinked without a chart', { record: row.row_number })}
                checked={selected.includes(row.row_number)} onChange={event => {
                  setSelected(previous => event.target.checked ? [...previous, row.row_number] : previous.filter(id => id !== row.row_number));
                  setConfirmed(false);
                }} /></td>
              <td className="p-2">{row.row_number}: {row.external_id}</td>
              <td className="p-2">{row.patient_name}<br />{row.patient_id || ui('UNLINKED - identity review required')}</td>
              <td className="p-2">{row.scheduled_at}</td>
              <td className="p-2">{ui('{minutes} min', { minutes: row.duration_minutes })} / {row.appointment_type}</td>
              <td className="p-2 whitespace-pre-wrap break-words max-w-xs">{row.notes}</td>
              <td className="p-2">{result ? `${statusLabel(result.status)}: ${errorMessage(result.message)}` : ui('Preview unavailable - cannot save')}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy || !selected.length}
        onChange={event => setConfirmed(event.target.checked)} />
        {ui('I am the reviewing clinician. I verified the selected patients, clinic times, durations and notes, and explicitly approve any selected unlinked bookings without creating or matching a patient.')}
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={onClose}>{ui('Close')}</Button>
        <Button disabled={busy || !confirmed || !selected.length} onClick={() => void save()}>{ui('Confirm import of {count} appointments', { count: selected.length })}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
