// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), upload: vi.fn() }));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: mocks.upload,
        createSignedUrl: async () => ({ data: { signedUrl: 'https://example.test/photo' }, error: null }),
      }),
    },
  },
}));

import { PatientPhotoUpload } from './PatientPhotoUpload';

beforeEach(() => {
  mocks.toast.mockReset();
  mocks.upload.mockReset();
  mocks.upload.mockResolvedValue({ data: { path: 'doc/new.jpg' }, error: null });
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

const choose = (file = new File(['x'], 'p.jpg', { type: 'image/jpeg' })) =>
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });

describe('the chart photo', () => {
  it('does not announce an upload as done: the chart has not been saved', async () => {
    const onPhotoChange = vi.fn();
    render(<PatientPhotoUpload patientId="p" currentPhotoUrl={null} savedPhotoUrl={null} patientName="Ada Okoye" onPhotoChange={onPhotoChange} />);
    choose();
    await waitFor(() => expect(onPhotoChange).toHaveBeenCalledWith('doc/new.jpg'));
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('says the change needs saving once the form holds a different photo than the chart', () => {
    const { rerender } = render(<PatientPhotoUpload patientId="p" currentPhotoUrl="doc/old.jpg" savedPhotoUrl="doc/old.jpg" patientName="Ada" onPhotoChange={() => {}} />);
    expect(screen.queryByText('Save the chart to keep this photo change.')).toBeNull();
    rerender(<PatientPhotoUpload patientId="p" currentPhotoUrl="doc/new.jpg" savedPhotoUrl="doc/old.jpg" patientName="Ada" onPhotoChange={() => {}} />);
    expect(screen.getByText('Save the chart to keep this photo change.')).toBeTruthy();
    // A removal is unsaved too.
    rerender(<PatientPhotoUpload patientId="p" currentPhotoUrl={null} savedPhotoUrl="doc/old.jpg" patientName="Ada" onPhotoChange={() => {}} />);
    expect(screen.getByText('Save the chart to keep this photo change.')).toBeTruthy();
  });

  it('does not toast a removal either', () => {
    const onPhotoChange = vi.fn();
    render(<PatientPhotoUpload patientId="p" currentPhotoUrl="doc/old.jpg" savedPhotoUrl="doc/old.jpg" patientName="Ada" onPhotoChange={onPhotoChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onPhotoChange).toHaveBeenCalledWith(null);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('still reports a failed upload', async () => {
    mocks.upload.mockResolvedValue({ data: null, error: new Error('nope') });
    render(<PatientPhotoUpload patientId="p" currentPhotoUrl={null} savedPhotoUrl={null} patientName="Ada" onPhotoChange={() => {}} />);
    choose();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Upload Failed', variant: 'destructive' })));
  });
});
