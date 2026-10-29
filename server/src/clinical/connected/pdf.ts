import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFDict, PDFArray, PDFName, PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFSignature, layoutMultilineText, layoutSinglelineText, layoutCombedText, adjustDimsForRotation, reduceRotation, type PDFFont } from 'pdf-lib';
import { z } from 'zod';
import { packetFontFor } from '../note-pdf.js';
import { WorkflowError, parse } from './shared.js';

export const pdfField = z.object({
  name: z.string().min(1).max(120), label: z.string().min(1).max(200),
  answerKind: z.enum(['factual','judgment']), required: z.boolean(),
  type: z.enum(['text','checkbox','choice']).optional(),
  options: z.array(z.string().max(1000)).max(100).optional(),
  placement: z.object({ page: z.number().int().min(1).max(20), x: z.number().min(0), y: z.number().min(0),
    width: z.number().min(8).max(1500), height: z.number().min(8).max(1500), multiline: z.boolean() }).strict().optional(),
}).strict();
export const pdfFields = z.array(pdfField).min(1).max(100).refine(fields => new Set(fields.map(f => f.name)).size === fields.length);
export type PdfField = z.infer<typeof pdfField>;
const forbidden = new Set(['JS','JavaScript','AA','OpenAction','Launch','EmbeddedFiles','XFA','RichMedia','GoToR','GoToE','URI','SubmitForm','ImportData','ResetForm','Sound','Movie','Rendition']);

export async function loadBlankPdf(bytes: Uint8Array) {
  if (bytes.length > 3 * 1024 * 1024 || !Buffer.from(bytes.subarray(0, 5)).equals(Buffer.from('%PDF-'))) throw new WorkflowError(400, 'Use a blank PDF no larger than 3 MB.');
  let doc: PDFDocument;
  try { doc = await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch { throw new WorkflowError(422, 'This PDF is encrypted, damaged or unsupported.'); }
  if (doc.getPageCount() < 1 || doc.getPageCount() > 20) throw new WorkflowError(422, 'Use a PDF with 1 to 20 pages.');
  const visited = new Set<unknown>();
  function scan(value: unknown, depth = 0) {
    if (visited.has(value)) return;
    if (depth > 100 || visited.size > 50000) throw new WorkflowError(422, 'PDF structure exceeds the supported limits.');
    visited.add(value);
    if (value instanceof PDFDict) for (const [key, child] of value.entries()) {
      if (forbidden.has(key.decodeText()) || (child instanceof PDFName && forbidden.has(child.decodeText()))) throw new WorkflowError(422, 'Active content and embedded attachments are not supported.');
      scan(child, depth + 1);
    }
    if (value instanceof PDFArray) for (const child of value.asArray()) scan(child, depth + 1);
  }
  for (const [, object] of doc.context.enumerateIndirectObjects()) scan(object);
  const fields = doc.getForm().getFields();
  if (fields.length > 100 || new Set(fields.map(f => f.getName())).size !== fields.length) throw new WorkflowError(422, 'Duplicate or excessive PDF field names.');
  const widgets = new Set(fields.flatMap(field => field.acroField.getWidgets().map(widget => widget.dict)));
  let widgetCount = 0;
  for (const page of doc.getPages()) for (const annotation of page.node.Annots()?.asArray() ?? []) {
    const dict = doc.context.lookup(annotation);
    if (dict instanceof PDFDict && dict.get(PDFName.of('Subtype'))?.toString() === '/Widget') {
      widgetCount++;
      if (!widgets.has(dict)) throw new WorkflowError(422, 'A PDF widget is not linked to its canonical form field. Repair the blank form before uploading.');
    }
  }
  if (widgetCount !== widgets.size) throw new WorkflowError(422, 'The PDF form field and page widget trees disagree.');
  for (const field of fields) {
    if (field instanceof PDFSignature) throw new WorkflowError(422, 'Signature fields are not filled or altered. Use an unsigned template without digital-signature fields.');
    if (!(field instanceof PDFTextField || field instanceof PDFCheckBox || field instanceof PDFDropdown || field instanceof PDFRadioGroup)) throw new WorkflowError(422, 'Unsupported field type. Use text, checkbox, dropdown or radio fields.');
    const hasValue = field instanceof PDFTextField ? Boolean(field.getText()?.trim()) : field instanceof PDFCheckBox ? field.isChecked() : Boolean(field.getSelected()?.length);
    if (hasValue) throw new WorkflowError(422, 'The template must have empty fields. Remove patient information and preselected answers first.');
  }
  return doc;
}

export async function inspectPdf(bytes: Uint8Array) {
  const doc = await loadBlankPdf(bytes);
  return { hash: createHash('sha256').update(bytes).digest('hex'), pages: doc.getPages().map((p, i) => ({ page: i + 1, ...p.getSize() })),
    fields: doc.getForm().getFields().map(field => ({ name: field.getName(), label: field.getName(), answerKind: 'judgment' as const, required: false,
      type: field instanceof PDFTextField ? 'text' : field instanceof PDFCheckBox ? 'checkbox' : 'choice',
      options: field instanceof PDFDropdown || field instanceof PDFRadioGroup ? field.getOptions() : [] })) };
}

/** Older immutable templates predate explicit UI control metadata. */
export async function resolvePdfControls(bytes: Uint8Array, fields: PdfField[]): Promise<PdfField[]> {
  if(fields.every(field=>field.type || field.placement))return fields;
  const inspected=await inspectPdf(bytes);
  return fields.map(field=>{
    const canonical=inspected.fields.find(item=>item.name===field.name);
    return {...field,type:field.placement?'text':canonical?.type as PdfField['type'],options:canonical?.options ?? []};
  });
}

function addMappedFields(doc: PDFDocument, fields: PdfField[]) {
  const form = doc.getForm(); const existing = new Set(form.getFields().map(f => f.getName()));
  const positioned: NonNullable<PdfField['placement']>[] = [];
  for (const field of fields) {
    if (!field.placement) {
      if (!existing.has(field.name)) throw new WorkflowError(422, 'A mapped PDF field no longer exists.');
      const original=form.getField(field.name);
      const type=original instanceof PDFTextField?'text':original instanceof PDFCheckBox?'checkbox':'choice';
      const options=original instanceof PDFDropdown || original instanceof PDFRadioGroup?original.getOptions():[];
      if ((field.type && field.type!==type) || (field.options && JSON.stringify(field.options)!==JSON.stringify(options))) throw new WorkflowError(422,'Field controls must match the original PDF.');
      continue;
    }
    if (field.type==='choice') throw new WorkflowError(422,'Positioned fields must be text or checkbox fields.');
    if(field.type==='checkbox'&&field.placement.multiline)throw new WorkflowError(422,'A checkbox cannot be multiline.');
    if (existing.has(field.name)) throw new WorkflowError(422, 'A positioned field must have a new name.');
    const p = field.placement, page = doc.getPages()[p.page - 1];
    if (page && (page.getCropBox().x!==0 || page.getCropBox().y!==0 || page.getMediaBox().x!==0 || page.getMediaBox().y!==0 || ![undefined,'1'].includes(page.node.get(PDFName.of('UserUnit'))?.toString()))) throw new WorkflowError(422,'Positioned fields require an unrotated page with a standard coordinate origin and scale.');
    if (!page || p.x + p.width > page.getWidth() || p.y + p.height > page.getHeight() || page.getRotation().angle !== 0) throw new WorkflowError(422, 'Positioned fields must fit an unrotated page. Coordinates are PDF points from its bottom-left corner.');
    if (positioned.some(other => other.page === p.page && p.x < other.x + other.width && p.x + p.width > other.x && p.y < other.y + other.height && p.y + p.height > other.y)) throw new WorkflowError(422, 'Positioned text fields overlap. Move or resize them before saving.');
    positioned.push(p);
    if(field.type==='checkbox')form.createCheckBox(field.name).addToPage(page,{x:p.x,y:p.y,width:p.width,height:p.height,borderWidth:0});
    else {const created = form.createTextField(field.name);if (p.multiline) created.enableMultiline();created.addToPage(page, { x: p.x, y: p.y, width: p.width, height: p.height, borderWidth: 0 });}
    // Overlay values without painting white boxes over printed lines, labels or
    // checkbox outlines in the original. Regenerate both checked/off appearances.
    const created=form.getField(field.name);
    for(const widget of created.acroField.getWidgets())widget.getAppearanceCharacteristics()?.dict.delete(PDFName.of('BG'));
    form.markFieldAsDirty(created.ref);
    existing.add(field.name);
  }
  if (form.getFields().some(f => !fields.some(mapping => mapping.name === f.getName()))) throw new WorkflowError(422, 'Map every existing PDF field, including optional fields.');
}

function fits(font: PDFFont, text: string, field: PDFTextField, size: number): boolean {
  if (!field.isMultiline() && /[\r\n]/.test(text)) return false;
  return field.acroField.getWidgets().every(widget => {
    const dimensions = adjustDimsForRotation(widget.getRectangle(), reduceRotation(widget.getAppearanceCharacteristics()?.getRotation()));
    const padding = (widget.getBorderStyle()?.getWidth() ?? 0) + (field.isCombed() ? 0 : 1);
    const bounds = { x: padding, y: padding, width: dimensions.width - padding * 2, height: dimensions.height - padding * 2 };
    if (bounds.width <= 0 || bounds.height <= 0) return false;
    // Use the exact word-wrapping/comb algorithm used by widget appearances.
    // Counting characters incorrectly treats an unbreakable word as wrappable.
    const options = { font, fontSize: size, bounds, alignment: field.getAlignment() };
    const lines = field.isMultiline() ? layoutMultilineText(text, options).lines
      : field.isCombed() ? layoutCombedText(text, { ...options, cellCount: field.getMaxLength() ?? 0 }).cells
      : [layoutSinglelineText(text, options).line];
    return lines.every(line => line.x >= bounds.x && line.x + line.width <= bounds.x + bounds.width &&
      line.y >= bounds.y && line.y + line.height <= bounds.y + bounds.height);
  });
}

/** Keep both the canonical values and widget appearances. Never flatten signatures. */
export async function fillOriginalPdf(bytes: Uint8Array, rawFields: unknown, answers: Record<string, string>, complete: boolean) {
  const fields = parse(pdfFields, rawFields); const doc = await loadBlankPdf(bytes); addMappedFields(doc, fields);
  if (Object.keys(answers).some(name => !fields.some(field => field.name === name))) throw new WorkflowError(400, 'An answer names an unknown field.');
  const allText = Object.values(answers).join('\n');
  if (allText.length > 50000) throw new WorkflowError(413, 'Form answers are too long.');
  doc.registerFontkit(fontkit);
  const kind = packetFontFor(null, allText);
  // Editable AcroForm appearances need the full font. Subsetting a font used
  // across several widget appearances can produce correct /V values but missing
  // rendered glyphs; logical-field tests alone cannot detect that corruption.
  const font = await doc.embedFont(await readFile(new URL(`../../../assets/fonts/ClinicalDocument${kind}-Regular.ttf`, import.meta.url)), { subset: false });
  const supported = new Set(font.getCharacterSet());
  for (const ch of allText) if (!/\s/.test(ch) && !supported.has(ch.codePointAt(0)!)) throw new WorkflowError(422, 'The document font cannot display a character in these answers.');
  const form = doc.getForm();
  for (const mapping of fields) {
    const value = Object.hasOwn(answers, mapping.name) ? answers[mapping.name]! : '';
    if (complete && mapping.required && !value.trim()) throw new WorkflowError(422, `A required field is unanswered: ${mapping.label}`);
    const field = form.getField(mapping.name);
    if (field instanceof PDFTextField) {
      if (field.getMaxLength() !== undefined && value.length > field.getMaxLength()!) throw new WorkflowError(422, `Answer exceeds the field limit: ${mapping.label}`);
      let size = 11;
      while (size >= 8 && !fits(font, value, field, size)) size--;
      if (value && size < 8) throw new WorkflowError(422, `Answer would overflow: ${mapping.label}. Shorten it or enlarge the mapped field.`);
      field.setText(value); field.setFontSize(Math.max(8, size));
      // Widget-level font sizes override the canonical field's size. Keep every
      // appearance on the same checked size rather than an old template value.
      for (const widget of field.acroField.getWidgets()) widget.setDefaultAppearance(field.acroField.getDefaultAppearance() ?? '');
    } else if (field instanceof PDFCheckBox) {
      if (value !== '' && value !== 'true' && value !== 'false') throw new WorkflowError(422, `Use true or false for ${mapping.label}.`);
      if (value === 'true') field.check(); else field.uncheck();
    } else if (field instanceof PDFDropdown || field instanceof PDFRadioGroup) {
      if (value && !field.getOptions().includes(value)) throw new WorkflowError(422, `Choose a listed option for ${mapping.label}.`);
      if (value) field.select(value);
    }
  }
  form.updateFieldAppearances(font);
  const output = await doc.save();
  const reopened = await PDFDocument.load(output);
  for (const mapping of fields) {
    const field = reopened.getForm().getField(mapping.name), expected = Object.hasOwn(answers, mapping.name) ? answers[mapping.name]! : '';
    const actual = field instanceof PDFTextField ? field.getText() ?? '' : field instanceof PDFCheckBox ? String(field.isChecked()) : field instanceof PDFDropdown ? field.getSelected()[0] ?? '' : field instanceof PDFRadioGroup ? field.getSelected() ?? '' : '';
    if (actual !== (field instanceof PDFCheckBox ? String(expected === 'true') : expected)) throw new WorkflowError(422, 'The saved PDF field values could not be verified.');
    if (field.acroField.getWidgets().some(widget => !widget.getNormalAppearance())) throw new WorkflowError(422, 'A saved field has no appearance.');
  }
  return Buffer.from(output);
}
