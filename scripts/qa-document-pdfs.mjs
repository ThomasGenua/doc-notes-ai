import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
await build({ entryPoints: ['scripts/qa-document-pdfs.ts'], outfile: 'tmp/pdfs/qa-document-pdfs.mjs', bundle: true, platform: 'node', format: 'esm',
  packages: 'external', alias: { '@': path.resolve('src') }, define: { 'import.meta.env': JSON.stringify({ VITE_CLINIC_TIME_ZONE: 'America/Toronto', BASE_URL: '/' }) } });
await import(pathToFileURL(path.resolve('tmp/pdfs/qa-document-pdfs.mjs')).href);
