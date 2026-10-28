// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VirtualVisitCard } from './VirtualVisitCard';

afterEach(cleanup);

/** Renders the card and returns the note body as each "Add to the note" leaves it. */
function renderCard(props: { visit?: 'video' | 'phone'; noteLanguage?: string | null; body?: string } = {}) {
  let body = props.body ?? 'S: cough for five days.\n\nP: rest and fluids.';
  const onAdd = vi.fn((update: (current: string) => string) => { body = update(body); });
  render(<VirtualVisitCard visit={props.visit ?? 'video'} noteLanguage={props.noteLanguage ?? null} onAdd={onAdd} />);
  return { onAdd, body: () => body };
}

function confirmCall(location = 'home, Ottawa, Ontario') {
  fireEvent.change(screen.getByLabelText('Where the patient is'), { target: { value: location } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'The patient consented to a virtual visit.' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'I confirmed the patient’s identity.' }));
}

describe('the virtual visit card', () => {
  it('writes nothing until the location, consent and identity are confirmed', () => {
    const { onAdd } = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Enter where the patient is/);
    fireEvent.change(screen.getByLabelText('Where the patient is'), { target: { value: 'home' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'The patient consented to a virtual visit.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    // Identity is not confirmed yet.
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('puts what was confirmed at the top of the note, and nothing that was not entered', () => {
    const note = renderCard();
    expect(screen.getByRole('radio', { name: 'Video' }).getAttribute('aria-checked')).toBe('true');
    confirmCall();
    fireEvent.change(screen.getByLabelText('Call started (optional)'), { target: { value: '10:02' } });
    fireEvent.change(screen.getByLabelText('Call ended (optional)'), { target: { value: '10:19' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    expect(note.body()).toBe([
      'Virtual visit (video).',
      'Patient location: home, Ottawa, Ontario.',
      'Consent to a virtual visit obtained. Patient identity confirmed.',
      'Call: 10:02–10:19.',
      '',
      'S: cough for five days.',
      '',
      'P: rest and fluids.',
    ].join('\n'));
    expect(screen.getByRole('status').textContent).toMatch(/Added to the top of the note/);
  });

  it('replaces its paragraph when added again, rather than stacking a second one', () => {
    const note = renderCard();
    confirmCall();
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    // The video call failed and the visit finished by phone.
    fireEvent.click(screen.getByRole('radio', { name: 'Phone' }));
    fireEvent.change(screen.getByLabelText('Others present (optional)'), { target: { value: 'daughter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    expect(note.body()).toBe([
      'Virtual visit (phone).',
      'Patient location: home, Ottawa, Ontario.',
      'Consent to a virtual visit obtained. Patient identity confirmed.',
      'Others present: daughter.',
      '',
      'S: cough for five days.',
      '',
      'P: rest and fluids.',
    ].join('\n'));
  });

  it('writes in the note’s language, whatever the interface is in', () => {
    const note = renderCard({ visit: 'phone', noteLanguage: 'fr-CA', body: '' });
    confirmCall('domicile, Gatineau');
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    expect(note.body().split('\n')).toEqual([
      'Consultation virtuelle (téléphone).',
      'Lieu où se trouve le patient : domicile, Gatineau.',
      'Consentement à la consultation virtuelle obtenu. Identité du patient confirmée.',
    ]);
  });
});
