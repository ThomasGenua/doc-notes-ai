// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { unsavedWork } from '@/lib/unsavedWork';
const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: api.post }));
vi.mock('@/lib/pilotMetrics',()=>({emitPilotMetric:vi.fn()}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'doctor-a'}})}));
vi.mock('./PdfPagePreview',()=>({PdfPagePreview:({onReady}:{onReady?:(ready:boolean)=>void})=>{useEffect(()=>{onReady?.(true);return()=>onReady?.(false);},[onReady]);return <p>Rendered synthetic preview</p>;}}));
import { ChartQuestionPanel } from './ChartQuestionPanel';
import { VisitIntakeReview } from './VisitIntakeReview';
import { ResultFollowthroughPanel } from './ResultFollowthroughPanel';
import { VisitIntakeForm } from '../portal/VisitIntakeForm';
import { MedicationComparisonPanel } from './MedicationComparisonPanel';
import { OriginalPdfForms } from './OriginalPdfForms';
const source = { id: 'doc-1', kind: 'document', label: 'Synthetic discharge summary', date: '2026-10-01' };
beforeEach(() => api.post.mockReset()); afterEach(()=>{unsavedWork.abandon();cleanup();});
describe('connected clinical workflow controls', () => {
  it('guards uploaded PDF mappings without silently attesting that a template is blank',async()=>{
    render(<OriginalPdfForms patientId="patient-a"/>);
    fireEvent.click(screen.getByText('Add a reusable blank PDF'));
    api.post.mockResolvedValueOnce({data:{fields:[{name:'answer',label:'Answer',answerKind:'judgment',type:'text',required:false}],pages:[]}});
    fireEvent.change(screen.getByLabelText('Blank PDF (maximum 3 MB, 20 pages)'),{target:{files:[new File(['synthetic'],'synthetic.pdf',{type:'application/pdf'})]}});
    await screen.findByLabelText('Template name');
    const leave=vi.fn();void unsavedWork.request(leave);
    await act(async()=>{await unsavedWork.decide('save');});
    expect(api.post).toHaveBeenCalledTimes(1);expect(leave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox',{name:/This is a blank, unsigned template/}));
    api.post.mockResolvedValueOnce({error:{message:'Save failed'}});
    await act(async()=>{await unsavedWork.decide('save');});
    expect(screen.getByLabelText('Template name')).toBeTruthy();expect(leave).not.toHaveBeenCalled();
    await act(async()=>{await unsavedWork.decide('discard');});
    expect(leave).toHaveBeenCalledOnce();expect(screen.queryByLabelText('Template name')).toBeNull();
  });
  it('does not disclose sources or invoke AI on opening the chart question panel', async () => {
    render(<ChartQuestionPanel patientId="patient-a" />); expect(api.post).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Find source-backed answer' }) as HTMLButtonElement).disabled).toBe(true);
    api.post.mockResolvedValueOnce({ error: { message: 'Source read failed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find sources' })); await screen.findByRole('alert');
    expect(screen.queryByText('No matching reviewed sources.')).toBeNull();
  });
  it('selects reviewed sources explicitly and renders verified quotations as plain text', async () => {
    api.post.mockResolvedValueOnce({ data: { items: [source], limited: false, scope: 'Selected records only' } });
    render(<ChartQuestionPanel patientId="patient-a" />); fireEvent.click(screen.getByRole('button', { name: 'Find sources' }));
    fireEvent.click(await screen.findByRole('checkbox')); fireEvent.change(screen.getByLabelText('Chart question'), { target: { value: 'What follow-up was requested?' } });
    api.post.mockResolvedValueOnce({ data: { excerpts: [{ sourceId: source.id, quote: '<script>not executed</script> review in six weeks', label: source.label, date: source.date, page: '2' }], conflicting: true, scope: 'Selected records only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find source-backed answer' }));
    await screen.findByText('<script>not executed</script> review in six weeks'); expect(screen.getByRole('alert').textContent).toContain('may disagree');
    expect(api.post).toHaveBeenLastCalledWith('/clinical/connected/chart/ask', { patientId: 'patient-a', question: 'What follow-up was requested?', sources: [{ id: 'doc-1', kind: 'document' }] });
  });
  it('requires individual intake selection and does not put patient reports in the transcript', async () => {
    const onSelect = vi.fn(); const row = { id: 'intake-1', appointment_id: 'visit-1', hash: 'hash', answers: { concerns: 'Patient report', timeline: '', medications: '', allergies: '', changes: '', questions: 'A question' }, language: 'fr', created_at: '2026-10-01', scheduled_at: '2026-10-08' };
    api.post.mockResolvedValueOnce({ data: { items: [row], limited: false } });
    render(<VisitIntakeReview patientId="patient-a" appointmentId="visit-1" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Load submitted intake' })); await screen.findByText('Patient report'); expect(onSelect).not.toHaveBeenCalled();
    const apply = screen.getByRole('button', { name: 'Include selected patient-reported fields in the next draft' }) as HTMLButtonElement; expect(apply.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Main concerns' }));
    api.post.mockResolvedValueOnce({ data: { selection: { id: row.id, appointmentId: row.appointment_id, hash: row.hash, fields: ['concerns'] } } });
    fireEvent.click(apply); await waitFor(() => expect(onSelect).toHaveBeenCalledWith({ id: row.id, appointmentId: row.appointment_id, hash: row.hash, fields: ['concerns'] }));
  });
  it('keeps failed patient intake input and reuses its submission identity', async () => {
    api.post.mockResolvedValueOnce({ data: { items: [{ id: 'visit-1', scheduled_at: '2026-10-08T14:00:00Z', appointment_type: 'Visit', intake_id: null }] } });
    render(<VisitIntakeForm patientId="patient-a" />); fireEvent.click(screen.getByRole('button', { name: 'Find my upcoming visits' }));
    fireEvent.change(await screen.findByLabelText('Appointment'), { target: { value: 'visit-1' } });
    fireEvent.change(screen.getByLabelText('Main concerns (required)'), { target: { value: 'Synthetic concern' } }); fireEvent.click(screen.getByRole('checkbox'));
    api.post.mockResolvedValue({ error: { message: 'Network failure' } }); fireEvent.click(screen.getByRole('button', { name: 'Submit patient report' })); await screen.findByRole('alert');
    const first = api.post.mock.calls.at(-1)![1]; expect((screen.getByLabelText('Main concerns (required)') as HTMLTextAreaElement).value).toBe('Synthetic concern');
    fireEvent.click(screen.getByRole('button', { name: 'Submit patient report' })); await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3)); expect(api.post.mock.calls.at(-1)![1].id).toBe(first.id);
  });
  it('does not offer completion before review and communication, or hide failed queue reads', async () => {
    api.post.mockResolvedValueOnce({ error: { message: 'Queue failed' } }); render(<ResultFollowthroughPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh result worklist' })); await screen.findByRole('alert'); expect(screen.queryByText('No tracked results on this page.')).toBeNull();
    const item = { id: 'result-1', patient_id: 'patient-a', title: 'Synthetic test', state: 'received', plan: '', communication: '', due_date: null, version: 1 };
    api.post.mockResolvedValueOnce({ data: { items: [item], nextCursor: null, scope: 'Tracked only' } }); fireEvent.click(screen.getByRole('button', { name: 'Refresh result worklist' }));
    api.post.mockResolvedValueOnce({ data: { item, source: { title: item.title, content: 'Recorded source', hash: 'hash' }, sourceCurrent: true, events: [] } }); fireEvent.click(await screen.findByRole('button', { name: 'Open workflow' }));
    await screen.findByText('Recorded source'); expect(screen.queryByRole('button', { name: 'Record completion' })).toBeNull(); expect((screen.getByRole('button', { name: 'Record clinician review' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('leaves medication proposals unchecked and clears confirmation after edits', async () => {
    api.post.mockResolvedValueOnce({ data: { items: [source], limited: false, scope: 'Reviewed sources' } }); render(<MedicationComparisonPanel patientId="patient-a" />);
    fireEvent.click(screen.getByRole('button', { name: 'Find sources' })); fireEvent.click(await screen.findByRole('checkbox'));
    api.post.mockResolvedValueOnce({ data: { current: ['Drug A'], source: { content: 'Stop Drug A after review.', label: source.label }, sourceHash: 'hash', chartHash: 'chart', changes: [{ action: 'stop', before: 'Drug A', after: null, quote: 'Stop Drug A after review.' }] } });
    fireEvent.click(screen.getByRole('button', { name: 'Suggest documented medication changes' })); await screen.findByText('Proposed change 1');
    expect((screen.getByRole('button', { name: /Apply 0 reviewed changes/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I verified this specific change and want to apply it.' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed the selected changes/ })); expect((screen.getByRole('button', { name: /Apply 1 reviewed changes/ }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Exact supporting passage from the reviewed document'), { target: { value: 'A changed supporting quote.' } }); expect((screen.getByRole('button', { name: /Apply 0 reviewed changes/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('requires field-by-field PDF review and clears approval when an answer changes', async () => {
    api.post.mockResolvedValueOnce({ data: { items: [{ id: 'template-1', name: 'Clinic original', fields: [{ name: 'answer', label: 'Clinician judgment', answerKind: 'judgment', type:'text', required: true }] }] } });
    render(<OriginalPdfForms patientId="patient-a" />);
    fireEvent.click(screen.getByRole('button', { name: 'Load saved PDF templates' }));
    fireEvent.change(await screen.findByLabelText('Saved template'), { target: { value: 'template-1' } });
    const exportButton = await screen.findByRole('button', { name: 'Export reviewed original-layout PDF' }) as HTMLButtonElement;
    const approval = screen.getByRole('checkbox', { name: /I reviewed every field/ }) as HTMLInputElement;
    expect(exportButton.disabled).toBe(true); expect(approval.disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Suggest factual answers from selected records' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Answer'), { target: { value: 'Clinician-entered answer' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this answer/ }));
    expect(approval.disabled).toBe(true);
    api.post.mockResolvedValueOnce({data:{pdfBase64:'synthetic',fileName:'preview.pdf'}});
    fireEvent.click(screen.getByRole('button',{name:'Preview layout in this app'}));
    await screen.findByText('Rendered synthetic preview');
    fireEvent.click(approval);
    expect(exportButton.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Answer'), { target: { value: 'Revised answer' } });
    expect(exportButton.disabled).toBe(true); expect(approval.checked).toBe(false);
    api.post.mockResolvedValueOnce({ error: { message: 'Preview unavailable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview layout in this app' })); await screen.findByRole('alert');
    expect((screen.getByLabelText('Answer') as HTMLTextAreaElement).value).toBe('Revised answer');
    expect(api.post.mock.calls.at(-1)![1].approved).toBe(false);
  });
  it('discards an old source reply after moving to a different patient', async () => {
    let resolve!: (value: unknown) => void;
    api.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const view = render(<ChartQuestionPanel key="patient-a" patientId="patient-a" />);
    fireEvent.click(screen.getByRole('button', { name: 'Find sources' }));
    view.rerender(<ChartQuestionPanel key="patient-b" patientId="patient-b" />);
    await act(async () => { resolve({ data: { items: [source], limited: false, scope: 'Old chart' } }); });
    expect(screen.queryByText(source.label)).toBeNull(); expect(screen.queryByText('Old chart')).toBeNull();
  });
  it('translates the patient intake questions and submission controls', () => {
    render(<VisitIntakeForm patientId="patient-a" />);
    fireEvent.change(screen.getByLabelText('Language of your answers'), { target: { value: 'fr' } });
    expect(screen.getByRole('button', { name: 'Afficher mes prochains rendez-vous' })).toBeTruthy();
  });
});
