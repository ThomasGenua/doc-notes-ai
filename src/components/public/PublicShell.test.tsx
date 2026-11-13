// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicShell } from './PublicShell';

vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
vi.mock('@/components/ThemeToggle', () => ({ ThemeToggle: () => null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('starts each new public page at the top', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<MemoryRouter initialEntries={['/features']}><PublicShell>Example page</PublicShell></MemoryRouter>);
  expect(scroll).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
  scroll.mockClear();
  fireEvent.click(screen.getByRole('link', { name: 'Pricing' }));
  expect(scroll).toHaveBeenCalledOnce();
});

it('does not override an explicit section anchor', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<MemoryRouter initialEntries={['/faq#verification']}><PublicShell>Example section</PublicShell></MemoryRouter>);
  expect(scroll).not.toHaveBeenCalled();
});
