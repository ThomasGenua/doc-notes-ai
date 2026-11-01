import { unstable_batchedUpdates } from 'react-dom';
import { unsavedWork } from './unsavedWork';

/** One navigation decision and one render, never a half-selected note. */
export function openNoteSelection(commit: () => void): Promise<boolean> {
  return unsavedWork.request(() => unstable_batchedUpdates(commit));
}
