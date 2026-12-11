export const MAX_NOTE_PAGES = 5;
export const MAX_NOTE_IMAGE_BYTES = 6 * 1024 * 1024;
const PAGE_BYTES = 2 * 1024 * 1024;
const LONG_EDGE = 2000;
export const NOTE_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';
export const UNREADABLE_PAGE = 'This image could not be read. Try a JPEG, PNG or WebP copy.';

export interface NotePage {
  url: string;
  bytes: number;
}

export async function prepareNotePage(file: File): Promise<NotePage> {
  const supported = file.type && file.type !== 'application/octet-stream' ? /^image\/(jpeg|png|webp|hei[cf])$/i.test(file.type)
    : /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name);
  if (!supported) throw new Error('Choose a JPEG, PNG, WebP, HEIC or HEIF image.');
  const url = URL.createObjectURL(file);
  try {
    // Native image decoding applies EXIF orientation (including mirrored photos)
    // and uses the system HEIC decoder on browsers that provide one.
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, LONG_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(UNREADABLE_PAGE);
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    // Canvas re-encoding also strips filenames, location and other source metadata.
    for (const quality of [0.86, 0.72, 0.6]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (!jpeg.startsWith('data:image/jpeg;base64,')) throw new Error(UNREADABLE_PAGE);
      const length = jpeg.length - 'data:image/jpeg;base64,'.length;
      const bytes = length / 4 * 3 - (jpeg.endsWith('==') ? 2 : jpeg.endsWith('=') ? 1 : 0);
      if (bytes > 0 && bytes <= PAGE_BYTES) return { url: jpeg, bytes };
    }
  } catch {
    throw new Error(UNREADABLE_PAGE);
  } finally {
    URL.revokeObjectURL(url);
  }
  throw new Error('This page is too large after resizing. Crop the margins and try again.');
}
