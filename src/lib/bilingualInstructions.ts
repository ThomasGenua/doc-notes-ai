export interface InstructionRow {
  id: string;
  title: string;
  source_text: string;
  language: string;
  translated_text: string | null;
  status: string;
  error: string | null;
  released_to_patient: boolean;
  updated_at: string;
  content_hash?: string;
  reviewed_at?: string | null;
  job_status?: 'queued' | 'running' | 'failed' | 'completed' | null;
  job_error?: string | null;
}

export function isInstructionRow(value: unknown): value is InstructionRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return ['id', 'title', 'source_text', 'language', 'status', 'updated_at'].every(key => typeof row[key] === 'string')
    && (row.translated_text === null || typeof row.translated_text === 'string')
    && (row.error === null || typeof row.error === 'string') && typeof row.released_to_patient === 'boolean';
}

/** A local review applies only to the exact version that was displayed. */
export function instructionVersion(row: InstructionRow): string {
  return JSON.stringify([row.id, row.source_text, row.translated_text, row.language, row.status, row.updated_at, row.content_hash]);
}

export function canReviewInstructions(row: InstructionRow): boolean {
  return ['translated', 'ready', 'released'].includes(row.status) && Boolean(row.translated_text?.trim()) && Boolean(row.source_text.trim());
}

/** A prompt to inspect differences, NOT validation of clinical equivalence. */
export function instructionNumbersDiffer(source: string, translated: string): boolean {
  const numbers = (text: string) => (text.normalize('NFKC').match(/\d+(?:[.,]\d+)*/g) ?? []).sort();
  return JSON.stringify(numbers(source)) !== JSON.stringify(numbers(translated));
}

export function extractInstructionTranslation(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const content = (data as { content?: unknown }).content;
  return typeof content === 'string' && content.trim().length > 0 && content.length <= 60_000 ? content.trim() : null;
}

export interface HandoutLabels { title: string; original: string; translated: string; review: string; teachBack: string }

/** Build DOM text nodes, not interpolated HTML. No PHI is put in URLs/storage. */
export function populateHandout(doc: Document, row: InstructionRow, patientName: string, labels: HandoutLabels): void {
  doc.title = labels.title;
  const style = doc.createElement('style');
  style.textContent = '@page{margin:18mm}body{font:14px system-ui,sans-serif;line-height:1.55;color:#111}h1{font-size:21px}h2{font-size:16px}.columns{display:grid;grid-template-columns:1fr 1fr;gap:24px}.text{white-space:pre-wrap;overflow-wrap:anywhere}section{min-width:0}footer{border-top:1px solid #888;margin-top:24px;padding-top:12px}';
  doc.head.append(style);
  const append = (parent: HTMLElement, tag: string, text: string) => {
    const el = doc.createElement(tag); el.textContent = text; parent.append(el); return el;
  };
  append(doc.body, 'h1', labels.title);
  append(doc.body, 'p', patientName);
  const columns = append(doc.body, 'div', ''); columns.className = 'columns';
  for (const [heading, value, language] of [[labels.original, row.source_text, ''], [labels.translated, row.translated_text ?? '', row.language]]) {
    const section = append(columns, 'section', '');
    append(section, 'h2', heading);
    const text = append(section, 'div', value); text.className = 'text'; text.lang = language; text.dir = 'auto'; text.translate = false;
  }
  const footer = append(doc.body, 'footer', labels.review);
  append(footer, 'p', labels.teachBack);
}

export function printBilingualInstructions(row: InstructionRow, patientName: string, labels: HandoutLabels, reviewedVersion: string | undefined): void {
  if (!canReviewInstructions(row) || reviewedVersion !== instructionVersion(row)) throw new Error('Review this version before printing');
  const frame = document.createElement('iframe');
  frame.title = labels.title;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10000px;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument; const win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); throw new Error('Print preview could not be opened'); }
  populateHandout(doc, row, patientName, labels);
  const cleanup = () => { clearTimeout(timer); frame.remove(); };
  win.addEventListener('afterprint', cleanup, { once: true });
  const timer = setTimeout(cleanup, 60_000);
  try { win.focus(); win.print(); } catch (error) { cleanup(); throw error; }
}
