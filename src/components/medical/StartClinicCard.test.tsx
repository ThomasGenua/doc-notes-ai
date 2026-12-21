// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';

const { createClinic } = vi.hoisted(() => ({ createClinic: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { billing: { createClinic } } }));
import { StartClinicCard } from './StartClinicCard';

const created = vi.fn();
const regionChanged = vi.fn();
const show = () => render(<LanguageProvider><StartClinicCard onCreated={created} /></LanguageProvider>);
const button = () => screen.getByRole('button', { name: 'Create clinic' }) as HTMLButtonElement;
const name = (value: string) => fireEvent.change(screen.getByLabelText('Clinic name'), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  window.addEventListener('workspace-region-changed', regionChanged);
});
afterEach(() => {
  window.removeEventListener('workspace-region-changed', regionChanged);
  cleanup();
});

it('makes the clinic from a name, and has the screen show it', async () => {
  createClinic.mockResolvedValue({ data: { id: 'p1', name: 'Birch Clinic' }, error: null });
  show();
  expect(button().disabled).toBe(true);
  name(' ');
  expect(button().disabled).toBe(true);
  name(' Birch Clinic ');
  fireEvent.click(button());
  await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
  expect(createClinic).toHaveBeenCalledWith('Birch Clinic');
  // The workspace's country is the clinic's now.
  expect(regionChanged).toHaveBeenCalledTimes(1);
});

it('shows the clinic made in another tab instead of an error', async () => {
  createClinic.mockResolvedValue({ data: null, error: { message: 'server words', code: 'already_in_clinic', status: 409 } });
  show();
  name('Birch Clinic');
  fireEvent.click(button());
  await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
});

it('keeps the name when it could not be made, and says so', async () => {
  createClinic.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
  show();
  name('Birch Clinic');
  fireEvent.click(button());
  expect((await screen.findByRole('alert')).textContent).toBe('The clinic was not created. Try again.');
  expect((screen.getByLabelText('Clinic name') as HTMLInputElement).value).toBe('Birch Clinic');
  expect(created).not.toHaveBeenCalled();
});
