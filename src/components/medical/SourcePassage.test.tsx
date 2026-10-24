// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SourcePassage } from './SourcePassage';
import { locateQuote, type ReviewSource } from '@/lib/sourceLocator';
afterEach(cleanup);
const quote = 'Patient reports a persistent cough for three days.';
const transcript: ReviewSource = { id: 'transcript', kind: 'transcript', label: 'Encounter transcript', text: quote };
describe('source passage audio eligibility', () => {
  it('offers the current exact transcript passage to the recording-bound renderer', () => {
    const audio = vi.fn(() => <button>Listen</button>);
    render(<SourcePassage match={locateQuote(quote, [transcript])} sources={[transcript]} quote={quote} occurrence={0} onOccurrenceChange={vi.fn()} renderAudioLink={audio} />);
    expect(audio).toHaveBeenCalledWith(quote, quote);
    expect(screen.getByRole('button', { name: 'Listen' })).toBeTruthy();
  });
  it.each(['chart', 'supplement'] as const)('does not offer recording shortcuts for %s sources', kind => {
    const audio = vi.fn(); const source = { ...transcript, kind };
    render(<SourcePassage match={locateQuote(quote, [source])} sources={[source]} quote={quote} occurrence={0} onOccurrenceChange={vi.fn()} renderAudioLink={audio} />);
    expect(audio).not.toHaveBeenCalled();
  });
  it('withholds shortcuts for duplicate occurrences', () => {
    const audio = vi.fn(); const source = { ...transcript, text: quote + '\n' + quote };
    render(<SourcePassage match={locateQuote(quote, [source])} sources={[source]} quote={quote} occurrence={0} onOccurrenceChange={vi.fn()} renderAudioLink={audio} />);
    expect(audio).not.toHaveBeenCalled();
  });
});
