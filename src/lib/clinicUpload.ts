import { apiPost } from './api/client';
import { STORAGE_RESULTS, type StorageResult } from './supportDiagnostics';

// Deliberately fixed and non-clinical. Never accept a caller-supplied Blob,
// microphone capture, filename or body. The signature binds these exact bytes.
export const DIAGNOSTIC_CONTENT = 'GPTDoc synthetic storage connectivity check. No clinical data.';
export const DIAGNOSTIC_CHECKSUM = '2RMc6vE6ApNca8+PniACidZeAaAxMqMkNoss5PXdNWI=';
export function diagnosticDestination(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return false;
    // S3 uses regional path-style URLs for some valid bucket names (e.g. dots).
    const awsHost = url.hostname === 's3.ca-central-1.amazonaws.com' || /^[a-z0-9.-]+\.s3\.ca-central-1\.amazonaws\.com$/.test(url.hostname);
    const aws = url.protocol === 'https:' && !url.port && awsHost;
    const loopback = ['localhost', '127.0.0.1', '[::1]'];
    const local = typeof location !== 'undefined' && loopback.includes(location.hostname) && url.protocol === 'http:' && loopback.includes(url.hostname);
    return (aws || local) && url.pathname.includes('/gptdoc-diagnostics/browser/') && url.searchParams.get('X-Amz-Expires') === '45';
  } catch { return false; }
}

export async function checkBrowserUpload(signal: AbortSignal): Promise<StorageResult> {
  if (signal.aborted) return 'unavailable';
  const start = await apiPost<{ schemaVersion: number; ticket: string; url: string }>('/scribe/clinic-upload/start', {}, signal);
  const data = start.data;
  if (!data || data.schemaVersion !== 1 || typeof data.ticket !== 'string' || data.ticket.length > 100 || !diagnosticDestination(data.url)) return 'unavailable';
  let uploaded = false;
  let result: StorageResult = 'unavailable';
  try {
    if (!signal.aborted) {
      const response = await fetch(data.url, { method: 'PUT', body: DIAGNOSTIC_CONTENT,
        headers: { 'Content-Type': 'text/plain', 'x-amz-server-side-encryption': 'AES256',
          'x-amz-checksum-sha256': DIAGNOSTIC_CHECKSUM, 'If-None-Match': '*' },
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
      uploaded = response.ok;
    }
  } catch { /* CORS/network failure or cancellation: never expose the signed URL. */ }
  finally {
    // A lost PUT response can still have stored the object. Cleanup gets its own
    // bounded signal; cancellation must not reuse an already-aborted signal.
    try {
      const done = await apiPost<{ schemaVersion: number; storage: StorageResult }>('/scribe/clinic-upload/complete',
        { ticket: data.ticket }, AbortSignal.timeout(12_000));
      if (done.data?.schemaVersion === 1 && STORAGE_RESULTS.includes(done.data.storage)) result = done.data.storage;
    } catch { /* The report never contains tickets, URLs or provider errors. */ }
  }
  if (signal.aborted) return 'unavailable';
  // Server verification alone is not proof that this browser could read the PUT
  // response through CORS. Both must pass, including confirmed cleanup.
  return result === 'passed' && !uploaded ? 'write_failed' : result;
}
