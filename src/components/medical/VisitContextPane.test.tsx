// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const engine = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ GlobalWorkerOptions: {}, getDocument: engine.getDocument }));

// Any database or storage touch during a PDF import would show up here.
const db = vi.hoisted(() => ({ from: vi.fn(), upload: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: db.from, storage: { from: () => ({ upload: db.upload }) } },
}));

import { VisitContextPane } from './VisitContextPane';
import type { VisitContextData, VisitContextSource } from '@/lib/scribeWorkspace';
import { MAX_EXCERPT_CHARS } from '@/lib/visitContextPdf';

function fakePdf(pages: string[][]) {
  const document = {
    numPages: pages.length,
    destroy: vi.fn().mockResolvedValue(undefined),
    getPage: async (pageNumber: number) => ({
      getTextContent: async () => ({ items: (pages[pageNumber - 1] ?? []).map((str) => ({ str })) }),
    }),
  };
  engine.getDocument.mockReturnValue({ promise: Promise.resolve(document), destroy: vi.fn().mockResolvedValue(undefined) });
}

function pdfFile(name = 'cardiology-consult.pdf', type = 'application/pdf', bytes = new Uint8Array([1, 2, 3])) {
  const file = new File([bytes], name, { type });
  // jsdom's File has no arrayBuffer in every version; the pane only needs bytes.
  Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer.slice(0) });
  return file;
}

function Harness({ initial = [] }: { initial?: VisitContextSource[] }) {
  const [context, setContext] = useState<VisitContextData>({ scratchpad: '', sources: initial });
  return (
    <>
      <VisitContextPane
        patientId="patient-a"
        captureMode="ambient"
        onCaptureModeChange={() => {}}
        context={context}
        onContextChange={setContext}
      />
      <output data-testid="sources">{JSON.stringify(context.sources)}</output>
    </>
  );
}

const sources = () => JSON.parse(screen.getByTestId('sources').textContent ?? '[]') as VisitContextSource[];
const drop = (file: File) => fireEvent.drop(screen.getByTestId('visit-context-pdf-drop'), { dataTransfer: { files: [file] } });

beforeEach(() => {
  engine.getDocument.mockReset();
  db.from.mockReset();
  db.upload.mockReset();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('discards unsaved excerpts and late lab results when leaving and reopening a chart', async () => {
  let complete!: (response: unknown) => void;
  const pending = new Promise(resolve => { complete = resolve; });
  db.from.mockReturnValue({
    select: () => ({eq: () => ({order: () => ({limit: () => pending})})}),
  });
  const attach = vi.fn();
  const pane = (patientId:string) => <VisitContextPane patientId={patientId} captureMode="ambient"
    onCaptureModeChange={() => {}} context={{sources:[], scratchpad:''}} onContextChange={attach} />;
  const {rerender} = render(pane('A'));
  fireEvent.change(screen.getByLabelText('Context excerpt'), {target:{value:'Chart A'}});
  fireEvent.click(screen.getByRole('button', {name:'Attach recent chart labs'}));
  expect(db.from).toHaveBeenCalledWith('lab_results');
  rerender(pane('B'));
  expect(screen.queryByDisplayValue('Chart A')).toBeNull();
  rerender(pane('A'));
  await act(async () => { complete({data:[{test_name:'Late A',value:'100'}],error:null}); await pending; });
  expect(attach).not.toHaveBeenCalled();
});

describe('visit context PDF import', () => {
  it('adds one document source labelled with the file name', async () => {
    fakePdf([['Chest', 'clear.'], ['Impression:', 'no', 'acute', 'finding.']]);
    render(<Harness />);

    drop(pdfFile());

    await waitFor(() => expect(sources()).toHaveLength(1));
    const [source] = sources();
    expect(source.label).toBe('cardiology-consult.pdf');
    expect(source.kind).toBe('document');
    expect(source.excerpt).toBe('Chest clear.\n\nImpression: no acute finding.');
    expect(source.excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
  });

  it('attaches nothing from a scanned PDF and says why', async () => {
    fakePdf([[], []]);
    render(<Harness />);

    drop(pdfFile('scan.pdf'));

    await screen.findByText(/This PDF has no selectable text/);
    expect(sources()).toHaveLength(0);
  });

  it('refuses a non-PDF and an oversized file without adding either', async () => {
    fakePdf([['Chest clear.']]);
    render(<Harness />);

    drop(pdfFile('notes.txt', 'text/plain'));
    await screen.findByText(/Only PDF files can be added/);
    expect(sources()).toHaveLength(0);

    const oversized = pdfFile('huge.pdf');
    Object.defineProperty(oversized, 'size', { value: 25 * 1024 * 1024 + 1 });
    drop(oversized);
    await screen.findByText(/larger than 25 MB/);
    expect(sources()).toHaveLength(0);
    expect(engine.getDocument).not.toHaveBeenCalled();
  });

  it('reads the file in the browser only — no fetch, no database, no upload', async () => {
    fakePdf([['Chest clear, no acute finding on auscultation.']]);
    render(<Harness />);

    drop(pdfFile());

    await waitFor(() => expect(sources()).toHaveLength(1));
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(db.upload).not.toHaveBeenCalled();
  });

  it('attaches the latest signed visit and active chart summary on explicit click', async () => {
    db.from.mockImplementation((table: string) => {
      if (table === 'patient_notes') {
        return {
          select: () => ({
            eq: () => ({
              not: (field:string, operator:string, target:null) => {
                expect([field,operator,target]).toEqual(['signed_at','is',null]);
                return {
                order: () => ({
                  limit: async () => ({
                    data: [{ created_at: '2026-11-10T14:00:00Z', chief_complaint: 'Hypertension follow-up', notes: 'BP 134/82 mmHg. Continue ramipril 5 mg.', template_name: 'SOAP' }],
                    error: null,
                  }),
                }),
              };},
            }),
          }),
        };
      }
      if (table === 'patients') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { allergies: ['Penicillin'], current_medications: ['Ramipril 5 mg'] },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'patient_problems') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                is: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [{ problem_name: 'Essential hypertension' }],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Attach last signed visit' }));
    await waitFor(() => expect(sources()).toHaveLength(1));
    expect(sources()[0]).toMatchObject({
      label: 'Prior signed visit (2026-11-10)',
      kind: 'note',
    });
    expect(sources()[0].excerpt).toContain('Continue ramipril 5 mg.');

    fireEvent.click(screen.getByRole('button', { name: 'Attach active meds & problems' }));
    await waitFor(() => expect(sources()).toHaveLength(2));
    expect(sources()[1]).toMatchObject({
      label: 'Chart summary (meds, allergies & active problems)',
      kind: 'other',
    });
    expect(sources()[1].excerpt).toContain('Penicillin');
    expect(sources()[1].excerpt).toContain('Essential hypertension');
  });
});
