import { OCR_LANGUAGES, type OcrLanguage } from '../src/documents/extract.js';
import { checkDocumentTools } from '../src/documents/native-tools.js';

const args = process.argv.slice(2);
const languages = args.length === 0 ? Object.keys(OCR_LANGUAGES)
  : args.length === 2 && args[0] === '--language' ? [args[1]!] : [];
if (!languages.length || languages.some(language => !Object.hasOwn(OCR_LANGUAGES, language))) {
  console.error('Usage: check-document-tools [--language en|fr|es|pt|zh|ja|it]');
  process.exitCode = 2;
} else {
  const checks = await checkDocumentTools(languages as OcrLanguage[]);
  console.log(JSON.stringify({ ready: checks.every(check => check.ready), checks }, null, 2));
  if (checks.some(check => !check.ready)) process.exitCode = 1;
}
