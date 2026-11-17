import { useEffect, useMemo, useRef, useState } from 'react';
import { FlaskConical, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { useSenderProfile } from '@/hooks/useSenderProfile';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useToast } from '@/hooks/use-toast';
import { api } from '@/lib/api/client';
import { letterSnapshotSaver } from '@/lib/chartLetters';
import {
  LAB_COVERAGE_NOTES, ONTARIO_PAYMENT_LABELS, labCoverageNote, labRequisitionRule, type RequisitionPayment,
} from '@/lib/provinces';
import {
  REQUISITION_PROBLEMS, REQUISITION_WARNINGS, newRequisitionNumber, requisitionProblems, requisitionText, requisitionWarnings,
  type RequisitionInput, type RequisitionLanguage, type RequisitionOrder, type RequisitionPatient,
} from '@/lib/requisition';
import { LETTER_LANGUAGE_NAMES } from '@/lib/referralLetter';
import { LetterReleaseCard, type WrittenDocument } from './LetterReleaseCard';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The lab orders this requisition may cover, all for one chart. */
  orders: readonly RequisitionOrder[];
  /** Called once the saved copy exists and the orders point at it. */
  onSaved?: () => void;
}

const today = () => new Date().toLocaleDateString('en-CA');

/** The chart columns a requisition uses (health card columns are newer than the generated types). */
interface ChartRow {
  id: string; first_name: string; last_name: string; date_of_birth: string | null; gender: string | null;
  health_card_number?: string | null; health_card_province?: string | null; address: string | null; phone: string | null;
}

/**
 * Write a lab requisition from the chart and the orders, for the clinician to
 * read, correct and confirm before anything is saved, printed or faxed.
 * Nothing clinical is filled in: clinical information is only what is typed here.
 */
export function RequisitionDialog({ open, onOpenChange, orders, onSaved }: Props) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const { user } = useAuth();
  const { profile, error: profileError } = useSenderProfile();
  const patientId = orders[0]?.patientId ?? null;
  const [patient, setPatient] = useState<RequisitionPatient | null>(null);
  const [patientError, setPatientError] = useState<string | null>(null);
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const [language, setLanguage] = useState<RequisitionLanguage>('en');
  const [payment, setPayment] = useState<RequisitionPayment | null>(null);
  const [clinicalInformation, setClinicalInformation] = useState('');
  const [copyTo, setCopyTo] = useState('');
  const [written, setWritten] = useState<(WrittenDocument & { input: RequisitionInput }) | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const saveSnapshot = useRef(letterSnapshotSaver());
  const orderKey = orders.map((o) => o.id).join(',');
  const requisitionNumber = useMemo(
    () => orders.find((o) => o.requisitionNumber)?.requisitionNumber ?? newRequisitionNumber(),
    // A new number only for a different set of orders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderKey],
  );

  useEffect(() => {
    if (!open) return;
    setIncluded(Object.fromEntries(orders.map((o) => [o.id, true])));
    setPayment(null); setClinicalInformation(''); setCopyTo(''); setWritten(null); setReviewed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, orderKey]);

  useEffect(() => {
    if (!open || !user || !patientId) return;
    let live = true;
    setPatient(null); setPatientError(null);
    void (async () => {
      const { data: row, error } = await api.from('patients').select('*').eq('id', patientId).eq('physician_id', user.id).maybeSingle();
      if (!live) return;
      if (error || !row) { setPatientError(error?.message ?? ui('This chart could not be found.')); return; }
      const data = row as unknown as ChartRow;
      setPatient({
        id: data.id, firstName: data.first_name, lastName: data.last_name, dateOfBirth: data.date_of_birth,
        gender: data.gender, healthCardNumber: data.health_card_number, healthCardProvince: data.health_card_province,
        address: data.address, phone: data.phone,
      });
    })();
    return () => { live = false; };
  }, [open, user, patientId, ui]);

  const country = profile?.country || 'CA';
  const province = profile?.province || null;
  const rule = labRequisitionRule(country, province);
  const chosen = orders.filter((o) => included[o.id]);
  const input: RequisitionInput | null = patient && profile ? {
    language, date: today(), requisitionNumber, country, province, patient,
    clinician: { fullName: profile.fullName, licenceNumber: profile.licenceNumber, college: profile.college },
    orders: chosen, payment, clinicalInformation, copyTo,
  } : null;
  const problems = input ? requisitionProblems(input) : [];
  const warnings = input ? requisitionWarnings(input) : [];

  const write = () => {
    if (!input || problems.length) return;
    setWritten({ text: requisitionText(input), patientId: input.patient.id, patientName: `${input.patient.firstName} ${input.patient.lastName}`, input });
    setReviewed(false);
  };

  const persistChartCopy = async (): Promise<{ id: string }> => {
    if (!written) throw new Error(ui('Write the requisition first.'));
    const ids = written.input.orders.map((o) => o.id);
    const row = await saveSnapshot.current({
      patientId: written.patientId, kind: 'lab_requisition',
      title: `${language === 'fr' ? 'Demande d’analyses' : 'Lab requisition'} ${requisitionNumber}`,
      text: written.text, fileName: `requisition-${requisitionNumber}.txt`, recipient: '',
      documentLanguage: language, fields: { requisitionNumber, orderIds: ids, payment: written.input.payment },
    });
    const { error } = await api.from('lab_orders')
      .update({ requisition_letter_id: row.id, requisition_number: requisitionNumber })
      .in('id', ids).eq('physician_id', user!.id);
    if (error) {
      toast({ title: ui('Requisition saved to the chart, but the orders could not be marked'), description: error.message, variant: 'destructive' });
    } else {
      onSaved?.();
    }
    return { id: row.id };
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FlaskConical className="h-5 w-5 text-primary" />{ui('Lab requisition')}</DialogTitle>
          <DialogDescription>
            {ui('Written from the chart and the orders as entered. Nothing clinical is filled in for you. Read it and correct it before it leaves.')}
          </DialogDescription>
        </DialogHeader>

        {!patientId && <p role="alert" className="text-sm text-destructive">{ui('This order is not linked to a chart, so a requisition cannot be written from it.')}</p>}
        {(patientError || profileError) && <p role="alert" className="text-sm text-destructive">{patientError ?? profileError}</p>}
        {patientId && !input && !patientError && !profileError && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{ui('Loading…')}</p>}

        {input && (
          <div className="space-y-4">
            <p className="text-sm">
              <span className="font-medium">{patient!.lastName}, {patient!.firstName}</span>
              {' · '}{ui('Requisition no.')} {requisitionNumber}
            </p>
            <p className="text-xs text-muted-foreground">
              {rule.formName
                ? ui('Labs in your province expect {form}. Use this as the order summary to attach or copy onto that form.', { form: rule.formName })
                : ui('Check which requisition form your lab accepts. This lists the patient, the tests and you.')}
            </p>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{ui('Tests')}</legend>
              {orders.map((o) => {
                const note = labCoverageNote(country, province, o.testName);
                return (
                  <div key={o.id} className="space-y-1">
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={!!included[o.id]} disabled={!!written}
                        onCheckedChange={(v) => setIncluded((s) => ({ ...s, [o.id]: v === true }))} />
                      {o.testName}{o.priority && o.priority !== 'routine' ? ` — ${o.priority.toUpperCase()}` : ''}
                    </label>
                    {note && <p className="ml-6 text-xs text-warning">{ui(LAB_COVERAGE_NOTES[note])}</p>}
                  </div>
                );
              })}
            </fieldset>

            {rule.paymentChoice && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{ui('Payment')}</legend>
                <RadioGroup value={payment ?? ''} onValueChange={(v) => setPayment(v as RequisitionPayment)} className="flex flex-wrap gap-4" disabled={!!written}>
                  {rule.payments.map((p) => (
                    <div key={p} className="flex items-center gap-2">
                      <RadioGroupItem value={p} id={`requisition-payment-${p}`} />
                      <Label htmlFor={`requisition-payment-${p}`} className="font-normal">{ui(ONTARIO_PAYMENT_LABELS[p])}</Label>
                    </div>
                  ))}
                </RadioGroup>
                <p className="text-xs text-muted-foreground">{ui('You decide this. Nothing is marked for you.')}</p>
              </fieldset>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="requisition-language">{ui('Requisition language')}</Label>
                <RadioGroup id="requisition-language" value={language} onValueChange={(v) => setLanguage(v as RequisitionLanguage)} className="flex gap-4" disabled={!!written}>
                  <div className="flex items-center gap-2"><RadioGroupItem value="en" id="requisition-en" /><Label htmlFor="requisition-en" className="font-normal">{LETTER_LANGUAGE_NAMES.en}</Label></div>
                  <div className="flex items-center gap-2"><RadioGroupItem value="fr" id="requisition-fr" /><Label htmlFor="requisition-fr" className="font-normal">{LETTER_LANGUAGE_NAMES.fr}</Label></div>
                </RadioGroup>
              </div>
              <div className="space-y-2">
                <Label htmlFor="requisition-copy-to">{ui('Copy to (optional)')}</Label>
                <Input id="requisition-copy-to" value={copyTo} disabled={!!written} onChange={(e) => setCopyTo(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="requisition-clinical">{ui('Clinical information (optional)')}</Label>
              <Textarea id="requisition-clinical" rows={3} value={clinicalInformation} disabled={!!written}
                onChange={(e) => setClinicalInformation(e.target.value)} />
              <p className="text-xs text-muted-foreground">{ui('Only what you type here goes on the requisition. Nothing is copied from notes.')}</p>
            </div>

            {problems.length > 0 && (
              <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
                {problems.map((p) => <li key={p}>{ui(REQUISITION_PROBLEMS[p])}</li>)}
              </ul>
            )}
            {warnings.length > 0 && (
              <ul className="list-disc pl-5 text-sm text-warning">
                {warnings.map((w) => <li key={w}>{ui(REQUISITION_WARNINGS[w])}</li>)}
              </ul>
            )}

            <div className="flex flex-wrap gap-2">
              {!written
                ? <Button onClick={write} disabled={problems.length > 0}>{ui('Write requisition')}</Button>
                : <Button variant="outline" onClick={() => { setWritten(null); setReviewed(false); }}>{ui('Change details')}</Button>}
            </div>

            {written && (
              <>
                <LetterReleaseCard
                  document={written}
                  onTextChange={(text) => { setWritten((prev) => (prev ? { ...prev, text } : prev)); setReviewed(false); }}
                  auditKind="lab_requisition"
                  auditDetail={{ tests: written.input.orders.length }}
                  subjectLine={`${ui('Lab requisition')} ${requisitionNumber}`}
                  fileName={`requisition-${requisitionNumber}.txt`}
                  printTitle={ui('Lab requisition')}
                  faxSubject={`${ui('Lab requisition')} ${requisitionNumber}`}
                  faxRecipient=""
                  faxKind="other"
                  emptyTitle=""
                  emptyHint=""
                  persistChartCopy={persistChartCopy}
                  chartCopyKey={JSON.stringify([written.patientId, written.text, language, requisitionNumber, written.input.orders.map((o) => o.id)])}
                  releaseHold={reviewed ? null : ui('Confirm you have read this requisition before saving, printing or faxing it.')}
                />
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox checked={reviewed} onCheckedChange={(v) => setReviewed(v === true)} className="mt-0.5" />
                  {ui('I have read this requisition. The patient, tests and payment are correct.')}
                </label>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
