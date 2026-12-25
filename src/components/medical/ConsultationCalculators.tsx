import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { clinicTodayDate } from '@/lib/followUpDates';
import {
  calculateConsultation,
  CALCULATOR_CATEGORY_LABELS,
  CHECKLIST_CRITERIA,
  consultationEquations,
  DOMAIN_SCORES,
  emptyConsultInputs,
  extractCalculatorSuggestions,
  type Calculation,
  type CalculatorCategory,
  type CalculatorPrefillSuggestion,
  type ConsultEquation,
  type ConsultInputs,
  type SteroidAgent,
} from '@/lib/consultationCalculators';

const CATEGORY_ORDER: readonly ('all' | CalculatorCategory)[] = [
  'all',
  'anthropometrics_renal',
  'cardiovascular',
  'thromboembolism_respiratory',
  'mental_health',
  'hepatic_electrolytes',
  'acute_critical',
  'dosing_conversions',
];

const input = 'block w-full rounded border bg-background p-2';
const STEROID_AGENTS: readonly SteroidAgent[] = [
  'prednisone',
  'prednisolone',
  'methylprednisolone',
  'dexamethasone',
  'hydrocortisone',
];

type Props = {
  onInsert: ((text: string) => void) | null;
  note: string;
  standalone?: boolean;
  initialKind?: ConsultEquation;
};

export function ConsultationCalculators({ onInsert, note, standalone = false, initialKind = 'bmi' }: Props) {
  const ui = useUiTranslation();
  const [searchTerm, setSearchTerm] = useState('');
  const [category, setCategory] = useState<'all' | CalculatorCategory>('all');
  const [kind, setKind] = useState<ConsultEquation>(initialKind);
  const [v, setV] = useState<ConsultInputs>(emptyConsultInputs);
  const [result, setResult] = useState<Calculation | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [copiedResult, setCopiedResult] = useState(false);
  const [prefilled, setPrefilled] = useState<CalculatorPrefillSuggestion[]>([]);
  const [prefillConfirmed, setPrefillConfirmed] = useState(true);

  const normalizedSearch = searchTerm.trim().toLowerCase();
  const visibleEquations = (Object.keys(consultationEquations) as ConsultEquation[]).filter((key) => {
    const eq = consultationEquations[key];
    if (category !== 'all' && eq.category !== category) return false;
    if (!normalizedSearch) return true;
    return `${key} ${eq.label} ${eq.source} ${CALCULATOR_CATEGORY_LABELS[eq.category]}`
      .toLowerCase()
      .includes(normalizedSearch);
  });
  const spec = consultationEquations[kind];

  function reset() {
    setResult(null);
    setReviewed(false);
    setInvalid(false);
    setCopiedResult(false);
  }

  function change(patch: Partial<ConsultInputs>) {
    setV((previous) => ({ ...previous, ...patch }));
    reset();
  }

  function field(
    name:
      | 'height'
      | 'weight'
      | 'creatinine'
      | 'age'
      | 'sbp'
      | 'dbp'
      | 'totalChol'
      | 'hdlChol'
      | 'triglycerides'
      | 'sodium'
      | 'chloride'
      | 'bicarbonate'
      | 'glucose'
      | 'urea'
      | 'measuredOsm'
      | 'measuredPaco2'
      | 'ast'
      | 'alt'
      | 'platelets'
      | 'a1c'
      | 'qtMs'
      | 'hrBpm'
      | 'urineSodium'
      | 'urineCreatinineMmol'
      | 'tbsaPct'
      | 'patientPt'
      | 'controlPt'
      | 'reticPct'
      | 'hematocritPct'
      | 'calcium'
      | 'albumin'
      | 'bilirubin'
      | 'inr'
      | 'steroidDoseMg',
    label: string,
  ) {
    return (
      <label>
        {label}
        <input
          className={input}
          inputMode="decimal"
          autoComplete="off"
          maxLength={10}
          value={v[name]}
          onChange={(e) => change({ [name]: e.target.value })}
        />
      </label>
    );
  }

  function suggestFromDraft() {
    const found = extractCalculatorSuggestions(note);
    if (!found.length) {
      setPrefilled([]);
      setPrefillConfirmed(true);
      return;
    }
    const patch: Partial<ConsultInputs> = {};
    for (const item of found) {
      patch[item.field] = item.value;
    }
    if (!v.date) patch.date = clinicTodayDate();
    setV((previous) => ({ ...previous, ...patch }));
    setPrefilled(found);
    setPrefillConfirmed(false);
    reset();
  }

  const inserted = !!result && note.includes(result.note);
  const Container = standalone ? 'section' : 'details';
  const checklist = CHECKLIST_CRITERIA[kind];
  const domains = DOMAIN_SCORES[kind];
  const needsPrefillCheck = prefilled.length > 0 && !prefillConfirmed;

  return (
    <Container className="space-y-3 rounded border p-3">
      {!standalone && (
        <>
          <summary className="cursor-pointer font-semibold">{ui('Consultation calculators')}</summary>
          <input
            type="search"
            className={input}
            value={searchTerm}
            onChange={(e) => {
              const nextTerm = e.target.value;
              setSearchTerm(nextTerm);
              const q = nextTerm.trim().toLowerCase();
              const matched = (Object.keys(consultationEquations) as ConsultEquation[]).filter((key) => {
                const eq = consultationEquations[key];
                if (category !== 'all' && eq.category !== category) return false;
                if (!q) return true;
                return `${key} ${eq.label} ${eq.source} ${CALCULATOR_CATEGORY_LABELS[eq.category]}`
                  .toLowerCase()
                  .includes(q);
              });
              if (matched.length && !matched.includes(kind)) {
                setKind(matched[0]!);
                setV(emptyConsultInputs());
                setPrefilled([]);
                setPrefillConfirmed(true);
                reset();
              }
            }}
            placeholder={ui('Search 38 calculators (e.g. eGFR, QTc, A1c, FIB-4, Wells, STOP-BANG)…')}
            aria-label={ui('Search calculators')}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={ui('Calculator category')}>
            {CATEGORY_ORDER.map((cat) => (
              <Button
                key={cat}
                type="button"
                size="sm"
                variant={category === cat ? 'default' : 'outline'}
                aria-pressed={category === cat}
                onClick={() => {
                  setCategory(cat);
                  const nextList = (Object.keys(consultationEquations) as ConsultEquation[]).filter(
                    (key) => cat === 'all' || consultationEquations[key].category === cat,
                  );
                  if (nextList.length && !nextList.includes(kind)) {
                    setKind(nextList[0]!);
                    setV(emptyConsultInputs());
                    setPrefilled([]);
                    setPrefillConfirmed(true);
                    reset();
                  }
                }}
              >
                {ui(CALCULATOR_CATEGORY_LABELS[cat])}
              </Button>
            ))}
          </div>
          <label className="block">
            {ui('Calculator')}
            <select
              className={input}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as ConsultEquation);
                setV(emptyConsultInputs());
                setPrefilled([]);
                setPrefillConfirmed(true);
                reset();
              }}
            >
              {visibleEquations.map((key) => (
                <option key={key} value={key}>
                  {ui(consultationEquations[key].label)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      <p className="text-sm">
        {ui(spec.caution)}{' '}
        <a className="underline" href={spec.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          {ui(spec.source)}
        </a>
      </p>

      {!standalone && note.trim().length > 0 && (
        <div className="space-y-2 rounded border bg-muted/30 p-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{ui('Optional helper: scan the current note draft for documented vitals or labs.')}</span>
            <Button type="button" size="sm" variant="outline" onClick={suggestFromDraft}>
              {ui('Suggest values from draft')}
            </Button>
          </div>
          {prefilled.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-1.5">
                {prefilled.map((s) => (
                  <Badge key={s.field} variant="secondary" translate="no">
                    {s.matchedText}
                  </Badge>
                ))}
              </div>
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={prefillConfirmed}
                  onChange={(e) => { setPrefillConfirmed(e.target.checked); reset(); }}
                />
                {ui('I verified every suggested value and unit against the patient record.')}
              </label>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {(kind === 'bmi' || kind === 'bsa') && (
          <>
            <label>
              {ui('Measurement units')}
              <select className={input} value={v.system} onChange={(e) => change({ system: e.target.value as ConsultInputs['system'], height: '', weight: '' })}>
                <option value="metric">{ui('cm and kg')}</option>
                <option value="imperial">{ui('in and lb')}</option>
              </select>
            </label>
            {field('height', ui(v.system === 'metric' ? 'Height (cm)' : 'Height (in)'))}
            {field('weight', ui(v.system === 'metric' ? 'Weight (kg)' : 'Weight (lb)'))}
          </>
        )}

        {(kind === 'egfr' || kind === 'crcl') && (
          <>
            {field('age', ui('Age (years)'))}
            <label>
              {ui('Sex used by this equation')}
              <select className={input} value={v.sex} onChange={(e) => change({ sex: e.target.value as ConsultInputs['sex'] })}>
                <option value="">{ui('Choose explicitly')}</option>
                <option value="female">{ui('Female')}</option>
                <option value="male">{ui('Male')}</option>
              </select>
            </label>
            <label>
              {ui('Creatinine unit')}
              <select className={input} value={v.crUnit} onChange={(e) => change({ crUnit: e.target.value as ConsultInputs['crUnit'], creatinine: '' })}>
                <option value="µmol/L">{ui('µmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('creatinine', ui('Serum creatinine ({unit})', { unit: v.crUnit }))}
            {kind === 'crcl' && (
              <>
                <label>
                  {ui('Weight unit')}
                  <select className={input} value={v.system} onChange={(e) => change({ system: e.target.value as ConsultInputs['system'], weight: '' })}>
                    <option value="metric">{ui('kg')}</option>
                    <option value="imperial">{ui('lb')}</option>
                  </select>
                </label>
                {field('weight', ui(v.system === 'metric' ? 'Weight (kg)' : 'Weight (lb)'))}
              </>
            )}
            {kind === 'egfr' && (
              <label className="sm:col-span-2">
                <input type="checkbox" checked={v.stable} onChange={(e) => change({ stable: e.target.checked })} />{' '}
                {ui('I checked that this adult equation and stable-creatinine assumption apply.')}
              </label>
            )}
          </>
        )}

        {kind === 'map' && (
          <>
            {field('sbp', ui('Systolic BP (mmHg)'))}
            {field('dbp', ui('Diastolic BP (mmHg)'))}
          </>
        )}

        {kind === 'framingham' && (
          <>
            {field('age', ui('Age (30–74 years)'))}
            <label>
              {ui('Sex used by this equation')}
              <select className={input} value={v.sex} onChange={(e) => change({ sex: e.target.value as ConsultInputs['sex'] })}>
                <option value="">{ui('Choose explicitly')}</option>
                <option value="female">{ui('Female')}</option>
                <option value="male">{ui('Male')}</option>
              </select>
            </label>
            {field('totalChol', ui('Total cholesterol (mmol/L)'))}
            {field('hdlChol', ui('HDL cholesterol (mmol/L)'))}
            {field('sbp', ui('Systolic BP (mmHg)'))}
            <div className="space-y-1 text-sm">
              <label className="block"><input type="checkbox" checked={v.bpTreated} onChange={(e) => change({ bpTreated: e.target.checked })} /> {ui('On blood-pressure medication')}</label>
              <label className="block"><input type="checkbox" checked={v.smoker} onChange={(e) => change({ smoker: e.target.checked })} /> {ui('Current smoker')}</label>
              <label className="block"><input type="checkbox" checked={v.diabetes} onChange={(e) => change({ diabetes: e.target.checked })} /> {ui('Diabetes')}</label>
            </div>
          </>
        )}

        {kind === 'meld_na' && (
          <>
            <label>
              {ui('Bilirubin unit')}
              <select className={input} value={v.biliUnit} onChange={(e) => change({ biliUnit: e.target.value as ConsultInputs['biliUnit'], bilirubin: '' })}>
                <option value="µmol/L">{ui('µmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('bilirubin', ui('Total bilirubin'))}
            {field('inr', ui('INR'))}
            <label>
              {ui('Creatinine unit')}
              <select className={input} value={v.crUnit} onChange={(e) => change({ crUnit: e.target.value as ConsultInputs['crUnit'], creatinine: '' })}>
                <option value="µmol/L">{ui('µmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('creatinine', ui('Serum creatinine ({unit})', { unit: v.crUnit }))}
            {field('sodium', ui('Serum sodium (mmol/L)'))}
            <label className="sm:col-span-2">
              <input type="checkbox" checked={v.dialysis} onChange={(e) => change({ dialysis: e.target.checked })} />{' '}
              {ui('Dialysis at least twice in the past week')}
            </label>
          </>
        )}

        {kind === 'corrected_ca' && (
          <>
            <label>
              {ui('Calcium unit')}
              <select className={input} value={v.caUnit} onChange={(e) => change({ caUnit: e.target.value as ConsultInputs['caUnit'], calcium: '' })}>
                <option value="mmol/L">{ui('mmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('calcium', ui('Total serum calcium'))}
            <label>
              {ui('Albumin unit')}
              <select className={input} value={v.albUnit} onChange={(e) => change({ albUnit: e.target.value as ConsultInputs['albUnit'], albumin: '' })}>
                <option value="g/L">{ui('g/L')}</option>
                <option value="g/dL">{ui('g/dL')}</option>
              </select>
            </label>
            {field('albumin', ui('Serum albumin'))}
          </>
        )}

        {kind === 'anion_gap' && (
          <>
            {field('sodium', ui('Serum sodium (mmol/L)'))}
            {field('chloride', ui('Serum chloride (mmol/L)'))}
            {field('bicarbonate', ui('Serum bicarbonate (mmol/L)'))}
            {field('albumin', ui('Serum albumin (g/L, optional)'))}
          </>
        )}

        {kind === 'steroid_equiv' && (
          <>
            <label>
              {ui('Current corticosteroid')}
              <select className={input} value={v.fromSteroid} onChange={(e) => change({ fromSteroid: e.target.value as SteroidAgent })}>
                {STEROID_AGENTS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            {field('steroidDoseMg', ui('Dose (mg)'))}
            <label>
              {ui('Target corticosteroid')}
              <select className={input} value={v.toSteroid} onChange={(e) => change({ toSteroid: e.target.value as SteroidAgent })}>
                {STEROID_AGENTS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
          </>
        )}

        {kind === 'fib4' && (
          <>
            {field('age', ui('Age (years)'))}
            {field('ast', ui('AST (U/L)'))}
            {field('alt', ui('ALT (U/L)'))}
            {field('platelets', ui('Platelets (×10⁹/L)'))}
          </>
        )}

        {kind === 'osmolality' && (
          <>
            {field('sodium', ui('Serum sodium (mmol/L)'))}
            {field('glucose', ui('Serum glucose (mmol/L)'))}
            {field('urea', ui('Serum urea (mmol/L)'))}
            {field('measuredOsm', ui('Measured osmolality (mOsm/kg, optional)'))}
          </>
        )}

        {kind === 'corrected_na' && (
          <>
            {field('sodium', ui('Serum sodium (mmol/L)'))}
            <label>
              {ui('Glucose unit')}
              <select className={input} value={v.glucUnit} onChange={(e) => change({ glucUnit: e.target.value as ConsultInputs['glucUnit'], glucose: '' })}>
                <option value="mmol/L">{ui('mmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('glucose', ui('Serum glucose ({unit})', { unit: v.glucUnit }))}
          </>
        )}

        {kind === 'winters' && (
          <>
            {field('bicarbonate', ui('Serum bicarbonate (mmol/L)'))}
            {field('measuredPaco2', ui('Measured PaCO₂ (mmHg, optional)'))}
          </>
        )}

        {kind === 'ldl_friedewald' && (
          <>
            {field('totalChol', ui('Total cholesterol (mmol/L)'))}
            {field('hdlChol', ui('HDL cholesterol (mmol/L)'))}
            {field('triglycerides', ui('Triglycerides (mmol/L)'))}
          </>
        )}

        {kind === 'a1c_eag' && field('a1c', ui('HbA1c (%)'))}

        {kind === 'free_water_deficit' && (
          <>
            <label>
              {ui('Weight unit')}
              <select className={input} value={v.system} onChange={(e) => change({ system: e.target.value as ConsultInputs['system'], weight: '' })}>
                <option value="metric">{ui('kg')}</option>
                <option value="imperial">{ui('lb')}</option>
              </select>
            </label>
            {field('weight', ui(v.system === 'metric' ? 'Weight (kg)' : 'Weight (lb)'))}
            <label>
              {ui('Total body water factor')}
              <select className={input} value={v.tbwFactor} onChange={(e) => change({ tbwFactor: e.target.value as ConsultInputs['tbwFactor'] })}>
                <option value="">{ui('Choose explicitly')}</option>
                <option value="0.6">{ui('0.6 (adult male)')}</option>
                <option value="0.5">{ui('0.5 (adult female or older male)')}</option>
                <option value="0.45">{ui('0.45 (older female)')}</option>
              </select>
            </label>
            {field('sodium', ui('Serum sodium (mmol/L)'))}
          </>
        )}

        {kind === 'qtc' && (
          <>
            {field('qtMs', ui('Measured QT interval (ms)'))}
            {field('hrBpm', ui('Heart rate (bpm)'))}
          </>
        )}

        {kind === 'fena' && (
          <>
            {field('sodium', ui('Serum sodium (mmol/L)'))}
            {field('urineSodium', ui('Urine sodium (mmol/L)'))}
            <label>
              {ui('Creatinine unit')}
              <select className={input} value={v.crUnit} onChange={(e) => change({ crUnit: e.target.value as ConsultInputs['crUnit'], creatinine: '' })}>
                <option value="µmol/L">{ui('µmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('creatinine', ui('Serum creatinine ({unit})', { unit: v.crUnit }))}
            {field('urineCreatinineMmol', ui('Urine creatinine (mmol/L)'))}
          </>
        )}

        {kind === 'parkland' && (
          <>
            <label>
              {ui('Weight unit')}
              <select className={input} value={v.system} onChange={(e) => change({ system: e.target.value as ConsultInputs['system'], weight: '' })}>
                <option value="metric">{ui('kg')}</option>
                <option value="imperial">{ui('lb')}</option>
              </select>
            </label>
            {field('weight', ui(v.system === 'metric' ? 'Weight (kg)' : 'Weight (lb)'))}
            {field('tbsaPct', ui('Total body surface area burned (% TBSA)'))}
          </>
        )}

        {kind === 'maddrey' && (
          <>
            {field('patientPt', ui('Patient PT (seconds)'))}
            {field('controlPt', ui('Laboratory control PT (seconds)'))}
            <label>
              {ui('Bilirubin unit')}
              <select className={input} value={v.biliUnit} onChange={(e) => change({ biliUnit: e.target.value as ConsultInputs['biliUnit'], bilirubin: '' })}>
                <option value="µmol/L">{ui('µmol/L')}</option>
                <option value="mg/dL">{ui('mg/dL')}</option>
              </select>
            </label>
            {field('bilirubin', ui('Total bilirubin'))}
          </>
        )}

        {kind === 'rpi' && (
          <>
            {field('reticPct', ui('Reticulocyte count (%)'))}
            {field('hematocritPct', ui('Hematocrit (%)'))}
          </>
        )}

        {kind === 'centor' && field('age', ui('Age (3–120 years)'))}

        {checklist && (
          <div className="sm:col-span-2 space-y-1.5">
            {checklist.map((c) => (
              <label key={c.id} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(v.checks[c.id])}
                  onChange={(e) => change({ checks: { ...v.checks, [c.id]: e.target.checked } })}
                />
                <span translate="no">{c.label}</span>
              </label>
            ))}
          </div>
        )}

        {domains && (
          <div className="sm:col-span-2 grid gap-2 sm:grid-cols-2">
            {domains.map((d) => (
              <label key={d.id} className="text-sm">
                <span translate="no">{d.label}</span>
                <select
                  className={input}
                  value={v.scores[d.id] ?? ''}
                  onChange={(e) => {
                    const next = e.target.value === '' ? undefined : Number(e.target.value);
                    const scores = { ...v.scores };
                    if (next === undefined) delete scores[d.id];
                    else scores[d.id] = next;
                    change({ scores });
                  }}
                >
                  <option value="">{ui('Choose explicitly')}</option>
                  {d.options.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}

        <label>
          {ui('Date of measurements')}
          <input type="date" className={input} max={clinicTodayDate()} value={v.date} onChange={(e) => change({ date: e.target.value })} />
        </label>
      </div>

      <Button
        type="button"
        variant="outline"
        disabled={needsPrefillCheck}
        onClick={() => {
          const computed = calculateConsultation(kind, v, clinicTodayDate());
          setResult(computed);
          setReviewed(false);
          setInvalid(!computed);
        }}
      >
        {ui('Calculate')}
      </Button>

      {invalid && (
        <p role="alert">
          {ui(
            kind === 'egfr'
              ? 'Check every field, measurement date and applicability. Supported entry bounds: age 18–120; creatinine greater than zero and at most 40 mg/dL (3536 µmol/L).'
              : kind === 'bmi' || kind === 'bsa'
                ? 'Check the measurement date and units. Supported adult entries: height 50–275 cm and weight 10–650 kg, or equivalent.'
                : 'Check every required field, physiological range and the measurement date before calculating.',
          )}
        </p>
      )}

      {result && (
        <div className="space-y-2 rounded bg-muted p-3">
          <p role="status">
            <strong>{result.value}</strong>
          </p>
          {result.alert && (
            <p role="alert" className="text-sm font-medium text-destructive" translate="no">
              {result.alert}
            </p>
          )}
          <p>
            {ui(standalone ? 'Calculation:' : 'Note preview:')} <span lang="en" translate="no">{result.note}</span>
          </p>
          {standalone && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.note);
                  setCopiedResult(true);
                  setTimeout(() => setCopiedResult(false), 2000);
                } catch {
                  // Clipboard unavailable; clinician can select text directly.
                }
              }}
            >
              {ui(copiedResult ? 'Copied' : 'Copy calculation')}
            </Button>
          )}
          {!standalone && (
            <>
              <label className="block">
                <input type="checkbox" checked={reviewed} disabled={inserted} onChange={(e) => setReviewed(e.target.checked)} />{' '}
                {ui('I reviewed the inputs, units and result.')}
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={!onInsert || !reviewed || inserted}
                onClick={() => {
                  if (onInsert && reviewed && !inserted && calculateConsultation(kind, v, clinicTodayDate())?.note === result.note) {
                    onInsert(result.note);
                  }
                }}
              >
                {ui(inserted ? 'Already in draft' : 'Insert result into editable draft')}
              </Button>
              {!onInsert && (
                <p>{ui('Calculation is available now. Insertion needs a writable, unlocked draft outside active recording. For problem-based drafts, insert from the unsigned note editor.')}</p>
              )}
            </>
          )}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {ui('Nothing is read from the chart, sent to an external service, or added to the note automatically.')}
      </p>
    </Container>
  );
}
