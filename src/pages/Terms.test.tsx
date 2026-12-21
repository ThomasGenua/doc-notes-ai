// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import Terms from './Terms';

const state = vi.hoisted(() => ({ language: 'en' }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => state }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));

afterEach(() => { vi.useRealTimers(); cleanup(); });

// Somebody who agreed to the terms has to be able to tell whether they changed.
it.each([
  ['en', 'Last updated: December 3, 2026'],
  ['fr', 'Dernière mise à jour : 3 décembre 2026'],
])('gives the date the terms last changed, not the day they are read (%s)', (language, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-06-15T12:00:00Z'));
  state.language = language;
  render(<HelmetProvider><MemoryRouter><Terms /></MemoryRouter></HelmetProvider>);
  expect(screen.getByText(expected)).toBeTruthy();
});
