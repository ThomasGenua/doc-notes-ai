// Bundle the same local-only audit for clinics without a GPTDoc login.
import { build } from 'vite';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

const hash = (text: string) => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
async function generate() {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  if (!values.output?.endsWith('.html')) throw Error('Specify a new HTML file with --output');
  const result = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    resolve: { alias: { '@': resolve('src') } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'src/audit/main.tsx', name: 'ClinicAudit', formats: ['iife'] } },
  });
  if ('close' in result) throw Error();
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((b) => b.output);
  const js = outputs.find((i) => i.type === 'chunk'),
    style = outputs.find((i) => i.type === 'asset' && i.fileName.endsWith('.css'));
  if (!js || style?.type !== 'asset' || outputs.length !== 2 || /<\/script/i.test(js.code))
    throw Error('Expected one offline script and stylesheet');
  const css =
    style.source +
    '\nbody{margin:auto;background:#edf3f2;font:16px system-ui,sans-serif;color:#183b40;padding:clamp(12px,3vw,48px);max-width:1080px}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px}header strong{font-size:1.55rem;letter-spacing:-.7px}header small{font-size:.75rem;letter-spacing:.14em;color:#30605c}select{padding:.6rem;background:#fff;border:1px solid #c1d7d4;border-radius:8px}main{background:#fff;padding:clamp(14px,3vw,36px);border:1px solid #daebe7;box-shadow:0 8px 36px #214c470b;border-radius:16px}footer{margin:1rem 0;font-size:.85rem;color:#425f5c}';
  const script = js.code.replace(/\r\n?/g, '\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; style-src ${hash(css)}; script-src ${hash(script)}"><title>GPTDoc · Ontario billing audit</title><style>${css}</style></head><body><div id="root"></div><script>${script}</script></body></html>`;
  await writeFile(values.output, html, { flag: 'wx', mode: 0o600 });
}
generate().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
