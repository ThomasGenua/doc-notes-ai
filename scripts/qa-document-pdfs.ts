// Synthetic QA output only. Run through scripts/qa-document-pdfs.mjs.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createClinicalNotePdf } from '../src/utils/pdfGenerator';
import { UI_LANGUAGES } from '../src/lib/uiLanguage';
import type { PatientNote } from '../src/types/medical';

mkdirSync('output/pdf', { recursive: true });
for (const language of UI_LANGUAGES) {
  const text = language.code === 'ja' ? '患者は胸痛を否定しています。記録された用量は5 mgです。2週間後に確認します。' : language.code === 'zh-Hans' ? '患者否认胸痛。记录的剂量是5毫克。2周后复诊。' : 'Fictional encounter: patient denies chest pain. Documented dose is 5 mg. Follow-up is in 2 weeks.';
  const note = { id: 'synthetic', patientId: 'synthetic', patientName: language.code === 'ja' ? '架空 太郎' : language.code === 'zh-Hans' ? '虚构 患者' : 'Fictional Élodie', chiefComplaint: 'Synthetic export verification only', notes: Array(55).fill(text).join('\n'), createdAt: new Date('2026-09-12T12:00:00Z'), updatedAt: new Date('2026-09-12T12:00:00Z') } as PatientNote;
  const { doc } = await createClinicalNotePdf({ note, documentLanguage: language.code, physicianName: 'Fictional Clinician' }, async kind => readFileSync('public/fonts/ClinicalDocument' + kind + '-Regular.ttf').toString('base64'));
  writeFileSync('output/pdf/synthetic-' + language.code + '.pdf', Buffer.from(doc.output('arraybuffer')));
  console.log(language.code + ': ' + doc.getNumberOfPages() + ' pages');
}
