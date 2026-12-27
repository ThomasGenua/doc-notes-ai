// One private HTML file for a meeting. Nothing is added to the clinical site.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { DEMO_PRACTICE_PATIENT, DEMO_TRANSCRIPT_TURNS } from '../src/lib/demo/fixtures';
import type { Demo, Recording } from '../src/hype/model';
import { prepareExchange, syntheticClaim, verifyRehearsal } from '../server/src/release/hype-exchange';

// Render only the public practice script. PCM sample offsets also drive the
// seek bar and transcript. FFmpeg's built-in Flite voices work offline.
async function recording(): Promise<Recording> {
  const cwd = await mkdtemp(join(tmpdir(), 'gptdoc-voice-'));
  const render = (args: string[], input?: Buffer) =>
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', ...args, 'pipe:1'], {
      cwd,
      input,
      maxBuffer: 8 * 1024 * 1024,
    });
  try {
    const voices: Record<string, string> = { clinician: 'slt', patient: 'rms', other: 'awb' };
    const turns = [];
    const blocks: Buffer[] = [];
    let bytes = 0;
    const rate = 16000;
    // Omit the textual rehearsal disclaimer, which is not spoken dialogue.
    for (const { text, speaker } of DEMO_TRANSCRIPT_TURNS.slice(0, -1)) {
      turns.push({ text, speaker: speaker === 'other' ? 'companion' : speaker, start: bytes / (2 * rate) });
      await writeFile(join(cwd, 'speech.txt'), text.replace('ECG', 'E C G'));
      const speech = render([
        '-f',
        'lavfi',
        '-i',
        `flite=textfile=speech.txt:voice=${voices[speaker]}`,
        '-ar',
        String(rate),
        '-ac',
        '1',
        '-f',
        's16le',
      ]);
      const gap = Buffer.alloc(2 * Math.round(rate * 0.22));
      blocks.push(speech, gap);
      bytes += speech.length + gap.length;
    }
    const pcm = Buffer.concat(blocks);
    const audio = render(
      [
        '-f',
        's16le',
        '-ar',
        String(rate),
        '-ac',
        '1',
        '-i',
        'pipe:0',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '48k',
        '-f',
        'mp3',
      ],
      pcm,
    ).toString('base64');
    const slots = 138;
    const peaks = Array.from({ length: slots }, (_, k) => {
      let peak = 0;
      for (
        let j = Math.floor((k * bytes) / (2 * slots));
        j < Math.floor(((k + 1) * bytes) / (2 * slots));
        j++
      )
        peak = Math.max(peak, Math.abs(pcm.readInt16LE(2 * j)));
      return peak;
    });
    const top = Math.max(...peaks);
    if (!top) throw Error('Blank recording');
    return {
      audio,
      duration: bytes / (2 * rate),
      turns,
      peaks: peaks.map((p) => Math.round(100 * Math.sqrt(p / top))),
    };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const hash = (source: string) => "'sha256-" + createHash('sha256').update(source).digest('base64') + "'";
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
async function generate() {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  if (!values.output?.endsWith('.html')) throw Error('Choose a new .html file with --output');
  const revision = git('rev-parse', 'HEAD');
  const clean = !git('status', '--porcelain');
  const exchange = prepareExchange(revision);
  const verified = await verifyRehearsal(exchange);
  // Keep keys, JWTs, request IDs, hashes and card details out of the file.
  const data: Demo = {
    revision,
    clean,
    account: syntheticClaim.account,
    services: syntheticClaim.services,
    name: DEMO_PRACTICE_PATIENT.first_name + ' ' + DEMO_PRACTICE_PATIENT.last_name,
    recording: await recording(),
    cases: verified.results.map(({ exercise: id }) => {
      const events = exchange.receipts[id];
      const original = exchange.requests.find((r) => r.requestId === events[0]!.requestId)!;
      return {
        id,
        day: original.packet.day,
        receipts: events.map(({ reference, revision, paidCents, services }) => ({
          reference,
          revision,
          paidCents,
          services: services.map(({ code, status, paidCents }) => ({ code, status, paidCents })),
        })),
      };
    }),
  };
  const result = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'src/hype/main.tsx', name: 'OntarioDemo', formats: ['iife'] } },
  });
  if ('close' in result) throw Error('Watch mode is unsupported');
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output);
  const js = outputs.find((item) => item.type === 'chunk');
  const style = outputs.find((item) => item.type === 'asset' && item.fileName.endsWith('.css'));
  if (!js || style?.type !== 'asset' || outputs.length !== 2 || /<\/script/i.test(js.code))
    throw Error('Expected one offline script and stylesheet');
  const font = 'node_modules/@fontsource-variable/dm-sans/';
  const license = await readFile(font + 'LICENSE', 'utf8');
  const face = await readFile(font + 'files/dm-sans-latin-wght-normal.woff2', 'base64');
  const css =
    `/* ${license} */\n@font-face{font-family:DM;font-weight:100 1000;src:url(data:font/woff2;base64,${face}) format('woff2')}\n${style.source}`.replaceAll(
      '\r\n',
      '\n',
    );
  const script = js.code.replaceAll('\r\n', '\n');
  const content = JSON.stringify(data).replaceAll('<', '\\u003c');
  const html = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(script)}; style-src ${hash(css)}; media-src data: blob:; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GPTDoc · Proposed HYPE Systems walkthrough</title>
<style>${css}</style></head><body><div id="root"></div>
<noscript>Enable JavaScript in your browser to run this offline synthetic walkthrough.</noscript>
<script type="application/json" id="sample">${content}</script><script>${script}</script></body></html>`;
  if (revision !== git('rev-parse', 'HEAD') || (clean && git('status', '--porcelain')))
    throw Error('Checkout changed during build');
  await writeFile(values.output, html, { flag: 'wx', mode: 0o600 });
  console.log(
    'Offline walkthrough prepared.',
    revision,
    clean ? 'Clean build.' : 'Working copy. Worksheet export disabled.',
  );
}
generate().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Unable to generate walkthrough.');
  process.exitCode = 1;
});
