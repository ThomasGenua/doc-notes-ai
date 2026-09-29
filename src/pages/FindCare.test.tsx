// @vitest-environment jsdom
import { useState } from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { LanguageProvider } from '@/hooks/useLanguage';
import FindCare from './FindCare';
import { SymptomChecker } from '@/components/findcare/SymptomChecker';
import { DoctorSearch } from '@/components/findcare/DoctorSearch';

/**
 * The public page is a directory. It must not offer the symptom checker.
 *
 * The checker component is still tested here because the route and the
 * component remain in the tree, switched off. If a later assessment turns
 * it back on, an emergency result still has to render as an alert rather
 * than a condition list, and the specialty handoff still must not search
 * on its own.
 */

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom does not implement PointerEvent capture, which Radix's Select
  // reaches for; the tests here never open a Select, so a stub is enough.
  Element.prototype.hasPointerCapture = vi.fn();
});

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderFindCare() {
  return render(
    <HelmetProvider>
      <LanguageProvider>
        <MemoryRouter>
          <FindCare />
        </MemoryRouter>
      </LanguageProvider>
    </HelmetProvider>,
  );
}

function renderChecker() {
  return render(
    <HelmetProvider>
      <LanguageProvider>
        <MemoryRouter>
          <SymptomChecker onSpecialtyFound={() => {}} />
        </MemoryRouter>
      </LanguageProvider>
    </HelmetProvider>,
  );
}

function HandoffHarness() {
  const [specialty, setSpecialty] = useState('');
  return (
    <>
      <SymptomChecker onSpecialtyFound={setSpecialty} />
      <DoctorSearch prefilledSpecialty={specialty} />
    </>
  );
}

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('the public directory page', () => {
  it('is present before anyone interacts with the page, and does not check symptoms', () => {
    renderFindCare();
    expect(screen.getByTestId('emergency-banner').textContent).toMatch(/911/);
    expect(screen.queryByTestId('symptom-checker')).toBeNull();
    expect(screen.queryByRole('button', { name: /Check my symptoms/i })).toBeNull();
    expect(screen.getByRole('heading', { name: /Find a doctor near you/i })).toBeTruthy();
  });
});

describe('checking symptoms', () => {
  it('renders a routine result as possible conditions, not an emergency alert', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          emergency: false,
          urgency: 'routine',
          possibleConditions: [
            {
              name: 'Common cold',
              likelihood: 'high',
              whyThisMightFit: 'Matches a mild sore throat and runny nose.',
              whatToWatchFor: 'Fever over 39°C or symptoms lasting more than 10 days.',
            },
          ],
          recommendedSpecialty: 'family doctor',
          adviceText: 'Rest and fluids; see a family doctor if it does not improve.',
          redFlags: [],
          source: 'ai',
        }),
      ),
    );

    renderChecker();
    fireEvent.change(screen.getByPlaceholderText(/Describe your symptoms/i), {
      target: { value: 'sore throat and runny nose' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Check my symptoms/i }));

    await waitFor(() => expect(screen.getByTestId('symptom-result')).toBeTruthy());
    expect(screen.queryByTestId('symptom-result-emergency')).toBeNull();
    expect(screen.getByText('Common cold')).toBeTruthy();
  });

  it('renders an emergency response as an emergency alert, not a condition list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          emergency: true,
          urgency: 'emergency',
          possibleConditions: [],
          recommendedSpecialty: 'Emergency department',
          adviceText: 'Call 911 or go to the nearest emergency department immediately.',
          redFlags: ['Call 911 or go to the nearest emergency department immediately.'],
          source: 'keyword_safety_check',
        }),
      ),
    );

    renderChecker();
    fireEvent.change(screen.getByPlaceholderText(/Describe your symptoms/i), {
      target: { value: 'crushing chest pain and cannot breathe' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Check my symptoms/i }));

    await waitFor(() => expect(screen.getByTestId('symptom-result-emergency')).toBeTruthy());
    // The condition-list rendering path must not also appear alongside it —
    // an emergency result is the one case where showing both would bury the
    // instruction that matters under a list of maybes.
    expect(screen.queryByTestId('symptom-result')).toBeNull();
    expect(screen.getByTestId('symptom-result-emergency').textContent).toMatch(/911/);
  });

  it('surfaces a service error without pretending the check succeeded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Too many requests.' }), { status: 429 })),
    );

    renderChecker();
    fireEvent.change(screen.getByPlaceholderText(/Describe your symptoms/i), {
      target: { value: 'a headache' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Check my symptoms/i }));

    await waitFor(() => expect(screen.getByText('Too many requests.')).toBeTruthy());
    expect(screen.queryByTestId('symptom-result')).toBeNull();
    expect(screen.queryByTestId('symptom-result-emergency')).toBeNull();
  });
});

describe('finding a doctor', () => {
  it('does not enable Search with no filter entered', () => {
    renderFindCare();
    expect((screen.getByRole('button', { name: /^Search$/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Search disabled for a one-letter city and says how much to enter', () => {
    renderFindCare();
    fireEvent.change(screen.getByLabelText(/^City$/i), { target: { value: 'a' } });
    expect((screen.getByRole('button', { name: /^Search$/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/at least 3 letters/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^City$/i), { target: { value: 'Ott' } });
    expect((screen.getByRole('button', { name: /^Search$/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('the symptom result hand-off fills the specialty field without searching', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/public/symptom-checker')) {
        return jsonResponse({
          emergency: false,
          urgency: 'routine',
          possibleConditions: [],
          recommendedSpecialty: 'dermatologist',
          adviceText: 'See a dermatologist when convenient.',
          redFlags: [],
          source: 'ai',
        });
      }
      throw new Error(`unexpected fetch to ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <HelmetProvider>
        <LanguageProvider>
          <MemoryRouter>
            <HandoffHarness />
          </MemoryRouter>
        </LanguageProvider>
      </HelmetProvider>,
    );
    fireEvent.change(screen.getByPlaceholderText(/Describe your symptoms/i), {
      target: { value: 'an itchy rash' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Check my symptoms/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Find a dermatologist near you/i })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Find a dermatologist near you/i }));

    const specialtyInputs = screen.getAllByDisplayValue('dermatologist');
    expect(specialtyInputs.length).toBeGreaterThan(0);
    // The hand-off must never itself call the search endpoint — only the
    // person clicking Search does that.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders results and a "no results" fallback honestly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ doctors: [] })),
    );

    renderFindCare();
    fireEvent.change(screen.getByLabelText(/^City$/i), { target: { value: 'Ottawa' } });
    fireEvent.click(screen.getByRole('button', { name: /^Search$/i }));

    await waitFor(() => expect(screen.getByTestId('doctor-results')).toBeTruthy());
    expect(screen.getByText(/only includes physicians who opted in/i)).toBeTruthy();
  });
});
