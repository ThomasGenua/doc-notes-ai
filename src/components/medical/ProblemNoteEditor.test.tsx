// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { problemVisitSections } from '@/lib/problemVisit';
import { ProblemNoteEditor } from './ProblemNoteEditor';
afterEach(cleanup);
const sections = problemVisitSections(['Topic one', 'Topic two']);
const headings = sections.map(s => s.heading);
const note = sections.map((s, i) => `${s.heading}:\nOriginal ${i}.`).join('\n\n');
function Editor() {
  const [text, setText] = useState(note), [locks, setLocks] = useState<string[]>([]);
  return <><ProblemNoteEditor note={text} headings={headings} locks={locks} onChange={setText} disabled={false}
    onLock={(heading, lock) => setLocks(previous => lock ? [...previous, heading] : previous.filter(value => value !== heading))} />
    <output data-testid="raw-note">{text}</output></>;
}
describe('problem section editing', () => {
  it('locks one section without disabling other problems, and changes only the selected body', () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole('checkbox', { name: `Lock section: ${headings[1]}` }));
    expect((screen.getByLabelText(headings[1]) as HTMLTextAreaElement).disabled).toBe(true);
    const plan = screen.getByLabelText(headings[6]) as HTMLTextAreaElement;
    expect(plan.disabled).toBe(false);
    fireEvent.change(plan, { target: { value: 'Clinician correction.' } });
    expect(screen.getByTestId('raw-note').textContent).toContain(`${headings[6]}:\nClinician correction.`);
    expect(screen.getByTestId('raw-note').textContent).toContain(`${headings[1]}:\nOriginal 1.`);
  });
  it('refuses headings injected inside another section with a visible explanation', () => {
    render(<Editor />);
    fireEvent.change(screen.getByLabelText(headings[0]), { target: { value: `${headings[1]}:\nInjected` } });
    expect(screen.getByRole('alert').textContent).toContain('cannot contain another section heading');
    expect(screen.getByTestId('raw-note').textContent).toBe(note);
  });
  it('fails closed when headings are missing or repeated instead of guessing at locks', () => {
    render(<ProblemNoteEditor note={`${note}\n${headings[0]}:\nDuplicate`} headings={headings} locks={[]} onChange={() => undefined} onLock={() => undefined} disabled={false} />);
    expect(screen.getByRole('alert').textContent).toContain('missing or repeated');
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });
});
