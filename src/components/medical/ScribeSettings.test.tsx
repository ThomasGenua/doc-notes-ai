// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ScribeSettings } from './ScribeSettings';
afterEach(cleanup);
it('shows the actual per-problem shape while allowing language choices before generation', () => {
  render(<ScribeSettings templates={[]} templateId={null} encounterLanguage={null} noteLanguage={null} onChange={() => undefined} problemVisit />);
  expect((screen.getByLabelText('Note template') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByLabelText('Note template').textContent).toContain('Per-problem visit sections');
  expect((screen.getByLabelText('Spoken language') as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByLabelText('Write the note in') as HTMLButtonElement).disabled).toBe(false);
});
