// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/hooks/useLanguage';
import { UI_LANGUAGE_KEY } from '@/lib/uiLanguage';
import { DemoTour } from './DemoTour';

/**
 * The preview beside the landing page's headline.
 *
 * It used to show a ranked differential diagnosis with confidence percentages,
 * drug-interaction and pharmacogenomic alerts, and a telehealth visit, on a page
 * whose badges, FAQ and pilot card all say clinical AI is off and there is no
 * telehealth. What a clinician saw first contradicted what they read next.
 */

// Words that mean a feature the pilot does not have. Both languages: the French
// tour is separate text, and a claim can come back in either.
const NOT_IN_THE_PILOT =
  /differential|decision support|drug interaction|PGx|pharmacogen|HEDIS|care gap|telehealth|video|confidence|citation|diagnos|ICD|I20\.|SOC 2|HIPAA|GDPR|AES|TLS|différentiel|aide à la décision|interaction médicamenteuse|pharmacogén|lacune|télésanté|téléconsultation|vidéo|confiance|diagnostic|RGPD/i;

function motion(reduce: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function renderTour(language: 'en' | 'fr' = 'en') {
  window.localStorage.setItem(UI_LANGUAGE_KEY, language);
  return render(
    <LanguageProvider>
      <DemoTour />
    </LanguageProvider>,
  );
}

/** The step buttons, in order: the region's buttons minus the pause control and "Next". */
function stepButtons() {
  const region = screen.getByRole('region');
  const all = within(region).getAllByRole('button');
  return all.slice(1, all.length - 1);
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the tour', () => {
  it('moves on by itself, and stops when the visitor pauses it', () => {
    motion(false);
    renderTour();
    expect(screen.getByText(/Step 1 of 5/)).toBeTruthy();
    act(() => void vi.advanceTimersByTime(4300));
    expect(screen.getByText(/Step 2 of 5/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Pause tour' }));
    act(() => void vi.advanceTimersByTime(20_000));
    expect(screen.getByText(/Step 2 of 5/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play tour' })).toBeTruthy();
  });

  it('waits for the visitor when their system asks for less motion', () => {
    motion(true);
    renderTour();
    act(() => void vi.advanceTimersByTime(20_000));
    expect(screen.getByText(/Step 1 of 5/)).toBeTruthy();
    // It is not stuck: it is paused, and says how to play it.
    expect(screen.getByRole('button', { name: 'Play tour' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(screen.getByText(/Step 2 of 5/)).toBeTruthy();
  });

  it('stops advancing once the visitor takes over with Next', () => {
    motion(false);
    renderTour();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    act(() => void vi.advanceTimersByTime(20_000));
    expect(screen.getByText(/Step 2 of 5/)).toBeTruthy();
  });

  it('marks the current step for a screen reader', () => {
    motion(true);
    renderTour();
    const steps = stepButtons();
    expect(steps).toHaveLength(5);
    expect(steps[0].getAttribute('aria-current')).toBe('step');
    fireEvent.click(steps[3]);
    expect(steps[0].getAttribute('aria-current')).toBeNull();
    expect(steps[3].getAttribute('aria-current')).toBe('step');
  });

  it.each(['en', 'fr'] as const)('shows only what the pilot does, in %s', (language) => {
    motion(true);
    renderTour(language);
    const region = screen.getByRole('region');
    const seen: string[] = [];
    for (const step of stepButtons()) {
      fireEvent.click(step);
      seen.push(region.textContent ?? '');
    }
    expect(seen).toHaveLength(5);
    for (const text of seen) {
      expect(text).not.toMatch(NOT_IN_THE_PILOT);
    }
    // And it does show the pilot's own sequence.
    const all = seen.join(' ');
    expect(all).toMatch(language === 'fr' ? /Enregistrer la visite/ : /Record the visit/);
    expect(all).toMatch(language === 'fr' ? /L’approbation verrouille la note/ : /Approval locks the note/);
    expect(all).toMatch(language === 'fr' ? /Classement confirmé par le clinicien/ : /Filing confirmed by clinician/);
    expect(all).toMatch(language === 'fr' ? /non un accusé de réception du DME/ : /not an EMR receipt/);
    expect(all).not.toMatch(/with a tested restore|avec une restauration testée/);
  });

  it('is in French when the page is, all the way through', () => {
    motion(true);
    renderTour('fr');
    const region = screen.getByRole('region');
    expect(region.getAttribute('aria-label')).toBe('Visite guidée du produit');
    expect(screen.getByText(/Étape 1 sur 5/)).toBeTruthy();
    for (const step of stepButtons()) {
      fireEvent.click(step);
      // Drafted text is separate from the interface: the transcript quotes what was said in the room.
      expect(region.textContent).not.toMatch(/Record the visit|Review and approve|Today's clinic|Hand off|Safeguards|Checked in|Booked/);
    }
  });

  it('draws no diagnosis or code into the drafted note', () => {
    motion(true);
    renderTour();
    fireEvent.click(stepButtons()[1]);
    const region = screen.getByRole('region');
    // The draft holds only what was said in the room: a plan, a history. No assessment section.
    expect(region.textContent).toMatch(/S — Subjective/);
    expect(region.textContent).toMatch(/P — Plan/);
    expect(region.textContent).not.toMatch(/A — Assessment|R\/O|rule out/i);
  });
});
