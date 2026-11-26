/**
 * Whether this server can fill an encrypted official blank.
 *
 * One binary: `qpdf` (Apache-2.0), used with `--decrypt` and nothing else. The
 * blank a clinic supplies is often encrypted — Ontario 4422-84 is — and pdf-lib
 * cannot open one. When qpdf is absent the fill route refuses with
 * `unsupported: 'decryption-unavailable'` rather than producing a broken file,
 * so this check is what turns that refusal from a surprise into a deployment
 * fact.
 *
 * `pdf-lib` (MIT) does the field filling in-process and needs no check beyond
 * `npm ci`.
 */
import { execFile } from 'node:child_process';
import { nativeEnvironment } from '../documents/extract.js';

export interface PdfFillToolCheck {
  tool: 'qpdf';
  ready: boolean;
  /** The version the binary reports, when it can be read. Never a path. */
  version?: string;
}

const run = (args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(
      'qpdf',
      args,
      {
        encoding: 'utf8',
        timeout: 10_000,
        killSignal: 'SIGKILL',
        shell: false,
        windowsHide: true,
        env: nativeEnvironment(process.env),
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => (error ? reject(error) : resolve(`${stdout}${stderr}`)),
    );
  });

export async function checkPdfFillTools(): Promise<PdfFillToolCheck[]> {
  try {
    // --version writes to stdout on success; a binary that is present but
    // cannot run is not ready, and this is the cheapest way to notice.
    const output = await run(['--version']);
    const version = /qpdf version (\S+)/i.exec(output)?.[1];
    return [{ tool: 'qpdf', ready: true, ...(version ? { version } : {}) }];
  } catch {
    // No output, no path, no executable name: deployment output must not leak
    // local filesystem detail (the same rule native-tools.ts follows).
    return [{ tool: 'qpdf', ready: false }];
  }
}
