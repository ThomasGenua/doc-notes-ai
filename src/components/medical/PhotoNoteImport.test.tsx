// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PhotoNoteImport } from './PhotoNoteImport';
import * as images from '@/lib/noteImages';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke } } }));

const first = new File(['synthetic'], 'first.png', { type: 'image/png' });
const second = new File(['synthetic'], 'second.heic', { type: 'image/heic' });
const open = (onDraft = vi.fn()) => {
  render(<PhotoNoteImport patientId="synthetic-chart" onDraft={onDraft} />);
  fireEvent.click(screen.getByRole('button', { name: 'From a photo or file' }));
  return onDraft;
};
const upload = (...files: File[]) => fireEvent.change(screen.getByLabelText('Upload pages'), { target: { files } });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

beforeEach(() => {
  invoke.mockReset();
  vi.spyOn(images, 'prepareNotePage').mockImplementation(async file => ({
    url: 'data:image/jpeg;base64,' + btoa(file.name), bytes: 128,
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('photo and file import', () => {
  it('offers the rear camera, previews and removes pages in order, and invalidates a read when the pages change', async () => {
    open();
    expect(screen.getByLabelText('Take photo').getAttribute('capture')).toBe('environment');
    expect(screen.getByLabelText('Take photo').getAttribute('accept')).toBe('image/*');
    upload(...Array<File>(6).fill(first));
    expect(screen.getByRole('alert').textContent).toMatch(/up to five/);
    upload(first, second);
    await screen.findByRole('button', { name: 'View page 2' });
    expect(invoke).not.toHaveBeenCalled();
    expect(button('Read pages').disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I confirm permission/));
    invoke.mockResolvedValueOnce({ data: { content: 'Written source' }, error: null });
    fireEvent.click(button('Read pages'));
    await screen.findByRole('textbox');
    expect(invoke.mock.calls[0][1].body.pages).toEqual([first, second].map(file => ({
      mimeType: 'image/jpeg', data: btoa(file.name),
    })));
    fireEvent.click(button('View page 2'));
    expect(screen.getByAltText('Written note, page 2').getAttribute('src')).toContain(btoa(second.name));
    fireEvent.click(button('Remove page 1'));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(button('View page 1').querySelector('img')?.src).toContain(btoa(second.name));
    expect(screen.queryByRole('button', { name: 'View page 2' })).toBeNull();
  });

  it('keeps existing pages on decode and size errors', async () => {
    open();
    upload(first);
    await screen.findByRole('button', { name: 'View page 1' });
    vi.mocked(images.prepareNotePage).mockRejectedValueOnce(new Error(images.UNREADABLE_PAGE));
    upload(second);
    expect((await screen.findByRole('alert')).textContent).toBe(images.UNREADABLE_PAGE);
    vi.mocked(images.prepareNotePage).mockResolvedValueOnce({ bytes: images.MAX_NOTE_IMAGE_BYTES, url: 'data:image/jpeg;base64,/9j/' });
    upload(second);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/total more than/));
    expect(screen.queryByRole('button', { name: 'View page 2' })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps the source editable on provider failure and only structures the checked, edited transcription', async () => {
    const onDraft = open();
    upload(first);
    await screen.findByRole('button', { name: 'View page 1' });
    fireEvent.click(screen.getByLabelText(/I confirm permission/));
    invoke.mockResolvedValueOnce({ error: { message: 'AI service is not configured' } });
    fireEvent.click(button('Read pages'));
    expect((await screen.findByRole('alert')).textContent).toBe('AI service is not configured');
    expect(screen.queryByRole('textbox')).toBeNull();
    invoke.mockResolvedValueOnce({ data: { content: 'Initial [illegible]' } });
    fireEvent.click(button('Read pages'));
    const text = await screen.findByRole('textbox');
    const edited = 'Checked [?reading]';
    fireEvent.click(screen.getByLabelText(/I have checked/));
    fireEvent.change(text, { target: { value: edited } });
    expect(button('Structure note').disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I have checked/));
    invoke.mockResolvedValueOnce({ error: { message: 'AI service is not configured' } });
    fireEvent.click(button('Structure note'));
    expect((await screen.findByRole('alert')).textContent).toBe('AI service is not configured');
    expect(onDraft).not.toHaveBeenCalled();
    expect((text as HTMLTextAreaElement).value).toBe(edited);
    const draft = 'Subjective\n' + edited;
    invoke.mockResolvedValueOnce({ data: { content: draft, chiefComplaint: 'Reviewed concern' } });
    fireEvent.click(button('Structure note'));
    await waitFor(() => expect(onDraft).toHaveBeenCalledWith(draft, edited, 'Reviewed concern'));
    expect(invoke).toHaveBeenLastCalledWith('regenerate-soap-from-transcript', {
      body: { note: edited, patientId: 'synthetic-chart', source: 'image/upload', aiConsent: true },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ignores a late provider response after the import is closed', async () => {
    const onDraft = open();
    upload(first);
    await screen.findByRole('button', { name: 'View page 1' });
    fireEvent.click(screen.getByLabelText(/I confirm permission/));
    invoke.mockResolvedValueOnce({ data: { content: 'Synthetic text' } });
    fireEvent.click(button('Read pages'));
    fireEvent.click(await screen.findByLabelText(/I have checked/));
    let finish!: (value: unknown) => void;
    invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(button('Structure note'));
    fireEvent.click(button('Close'));
    await act(async () => { finish({ data: { content: 'Old draft' } }); });
    expect(onDraft).not.toHaveBeenCalled();
  });
});
