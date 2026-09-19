import { describe, expect, it } from 'vitest';
import { ActiveReviewClock, repeatedStyleSuggestions, summarizeReview } from './reviewBurden';
describe('review summaries', () => {
  it('reports changed sections without storing any text', () => {
    const summary = summarizeReview('Subjective:\nUnchanged\nPlan:\nOld', 'Subjective:\nUnchanged\nPlan:\nNew');
    expect(summary).toEqual({ editedSections: 8, formatChange: null, lengthChange: null });
    expect(summarizeReview('患者的记录', '患者的记录变更').editedSections).toBe(16);
  });
  it('requires repeated edits on three different notes', () => {
    const observation = { note_id: 'one', format_change: 'bullets', length_change: null };
    expect(repeatedStyleSuggestions([observation, observation, observation])).toEqual([]);
    expect(repeatedStyleSuggestions(['a','b','c'].map(note_id => ({ ...observation, note_id })))).toEqual([{ kind: 'bullets', count: 3 }]);
  });
  it('detects formatting changes conservatively', () => {
    const lines = ['First sentence with enough content for a format observation.', 'Second sentence with enough content for a format observation.', 'Third sentence with enough content for a format observation.'];
    expect(summarizeReview(lines.join('\n'), lines.map(s => '- ' + s).join('\n')).formatChange).toBe('bullets');
    expect(summarizeReview('- Short', 'Short').formatChange).toBeNull();
  });
  it('excludes idle, hidden and unfocused time', () => {
    const clock = new ActiveReviewClock();
    expect(clock.read(1000)).toBe(0);
    clock.activity(2000); clock.activity(3000);
    expect(clock.read(90_000)).toBe(31_000);
    clock.activity(100_000); clock.pause(102_000);
    expect(clock.read(200_000)).toBe(33_000);
    clock.activity(201_000);
    expect(clock.read(202_000)).toBe(34_000);
  });
});
