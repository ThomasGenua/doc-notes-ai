import { OCR_LANGUAGES, runTool, type OcrLanguage, type ToolRunner } from './extract.js';

/** Patient-free deployment diagnostic. Never return native output or local paths. */
export async function checkDocumentTools(languages: OcrLanguage[], runner: ToolRunner = runTool) {
  const tools = ['pdfinfo', 'pdftotext', 'pdftoppm', 'tesseract'] as const;
  return Promise.all(tools.map(async tool => {
    try {
      const output = await runner(tool, tool === 'tesseract' ? ['--list-langs'] : ['-v'], AbortSignal.timeout(10000));
      const installed = new Set(output.split(/\s+/));
      const missingLanguages = tool === 'tesseract' ? languages.filter(language => !installed.has(OCR_LANGUAGES[language])) : [];
      return { tool, ready: missingLanguages.length === 0, missingLanguages };
    } catch { return { tool, ready: false, missingLanguages: [] as OcrLanguage[] }; }
  }));
}
