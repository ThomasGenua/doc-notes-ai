import { encodeWav } from './audio';

/**
 * Splitting a stored encounter recording for re-transcription.
 *
 * The retained recording is the whole visit in one WAV, and the transcription
 * endpoint refuses request bodies over 24 MB — about thirteen minutes at 16 kHz
 * — so re-transcribing anything longer failed outright, on exactly the
 * recordings where a second opinion on the words is worth most. The scribe
 * already cuts a live recording into eight-minute pieces for the same reason;
 * a stored one is cut the same way and sent in order.
 */

/** Same length the scribe uses for a live recording. */
export const RETRANSCRIBE_PIECE_SECONDS = 8 * 60;

/** Under the server's 24 MB, for a recording that cannot be cut. */
const MAX_UNSPLIT_BYTES = 20 * 1024 * 1024;

/** A remainder shorter than this is joined to the piece before it. */
const MIN_TAIL_SECONDS = 2;

interface PcmWav {
  sampleRate: number;
  dataOffset: number;
  dataBytes: number;
}

/** Blob.arrayBuffer where the platform has it, a FileReader where it does not. */
function readBlob(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('The recording could not be read'));
    reader.readAsArrayBuffer(blob);
  });
}

/** The PCM region of a 16-bit mono WAV, or null for anything else. */
function readPcmWav(view: DataView): PcmWav | null {
  if (view.byteLength < 44) return null;
  const tag = (offset: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let sampleRate = 0;
  let pcm = false;
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && body + 16 <= view.byteLength) {
      const format = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const bits = view.getUint16(body + 14, true);
      sampleRate = view.getUint32(body + 4, true);
      pcm = format === 1 && channels === 1 && bits === 16;
    } else if (id === 'data') {
      // A header written before the length was known can claim more than there
      // is; what the buffer holds is what exists.
      const dataBytes = Math.min(size, view.byteLength - body);
      return pcm && sampleRate > 0 ? { sampleRate, dataOffset: body, dataBytes: dataBytes - (dataBytes % 2) } : null;
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/**
 * The recording as pieces of at most `maxSeconds`, in order, each a standalone
 * WAV. A recording that is already short enough comes back as it is.
 *
 * Throws when it is too large to send whole and is not audio it can cut.
 */
export async function splitStoredRecording(blob: Blob, maxSeconds = RETRANSCRIBE_PIECE_SECONDS): Promise<Blob[]> {
  const buffer = await readBlob(blob);
  const view = new DataView(buffer);
  const wav = readPcmWav(view);
  if (!wav) {
    if (blob.size <= MAX_UNSPLIT_BYTES) return [blob];
    throw new Error('This recording is too long to re-transcribe and is not in a format that can be split.');
  }

  const bytesPerPiece = Math.max(2, Math.floor(maxSeconds * wav.sampleRate) * 2);
  if (wav.dataBytes <= bytesPerPiece) return [blob];

  const minTail = MIN_TAIL_SECONDS * wav.sampleRate * 2;
  const pieces: Array<[number, number]> = [];
  for (let start = 0; start < wav.dataBytes; start += bytesPerPiece) {
    pieces.push([start, Math.min(start + bytesPerPiece, wav.dataBytes)]);
  }
  const last = pieces[pieces.length - 1]!;
  if (pieces.length > 1 && last[1] - last[0] < minTail) {
    pieces.pop();
    pieces[pieces.length - 1]![1] = last[1];
  }

  return pieces.map(([start, end]) => {
    // Copied, not viewed: the offset need not be aligned for an Int16Array.
    const samples = new Int16Array(buffer.slice(wav.dataOffset + start, wav.dataOffset + end));
    return encodeWav([samples], wav.sampleRate);
  });
}

export interface PieceResult {
  data: { text: string } | null;
  error: { message: string; status?: number } | null;
}

/**
 * Transcribes the pieces one after another and joins the text.
 *
 * Stops at the first piece that fails and says which one: a transcript with a
 * hole in the middle, offered as the whole visit, is worse than an error. A
 * piece that comes back with no words is a quiet stretch, not a failure, and is
 * left out; only a recording that yields nothing at all is refused.
 */
export async function transcribePieces(
  pieces: Blob[],
  transcribe: (piece: Blob, filename: string) => Promise<PieceResult>,
): Promise<string> {
  const texts: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const { data, error } = await transcribe(pieces[i]!, `recording-${i + 1}.wav`);
    if (error?.status === 401) throw new Error('Your session has expired. Sign in again.');
    if (error) throw new Error(pieces.length > 1 ? `${error.message} (part ${i + 1} of ${pieces.length})` : error.message);
    const text = data?.text?.trim();
    if (text) texts.push(text);
  }
  if (!texts.length) throw new Error('The recording produced no text');
  return texts.join(' ');
}
