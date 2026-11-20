// Rebuild the public, patient-free reference index. No prices or eligibility decisions.
import { SaxesParser } from 'saxes';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { writeFile, rename, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function parseExtract(bytes, source) {
  const parser = new SaxesParser(), stack = [], products = Object.create(null);
  let effective, edition;
  parser.on('doctype', () => { throw new Error('Unexpected document type'); });
  parser.on('opentag', ({ name, attributes: a }) => {
    const parent = stack.at(-1);
    if (name === 'formulary' && parent?.name === 'extract') {
      effective = a.formularyDate; edition = a.edition;
    }
    stack.push({ name, a, text: '', fields: {} });
  });
  parser.on('text', text => { stack.at(-1).text += text; });
  parser.on('closetag', () => {
    const node = stack.pop(), parent = stack.at(-1);
    if (parent && ['name', 'strength', 'dosageForm'].includes(node.name)) parent.fields[node.name] = node.text.trim();
    if (node.name !== 'drug') return;
    const group = stack.at(-2), din = node.a.id;
    if (parent?.name !== 'pcg9' || group?.name !== 'pcgGroup' || !stack.some(x => x.name === 'formulary')
      || !/^\d{8}$/.test(din) || products[din] || !/^\d{9}$/.test(parent.a.id) || !node.fields.name)
      throw new Error('Unexpected product identity or hierarchy');
    // The Comparative Drug Index also includes non-benefit interchangeables.
    // Do not infer "general benefit" from a missing flag, a price or interchangeability.
    if (node.a.notABenefit && node.a.notABenefit !== 'Y') throw new Error('Unexpected benefit flag');
    const status = node.a.notABenefit === 'Y' ? 'non-benefit' : group.a.lccId && node.a.sec12 === 'Y' ? 'limited-use' : 'listed';
    products[din] = [node.fields.name, parent.fields.strength ?? '', parent.fields.dosageForm ?? '', status,
      status === 'limited-use' ? parent.a.id : null];
  });
  parser.write(bytes.toString('utf8')).close();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective ?? '') || !edition || !Object.keys(products).length)
    throw new Error('Missing edition, effective date or products');
  return { schema: 1, effective, edition, source, sha256: createHash('sha256').update(bytes).digest('hex'), products };
}

async function main() {
  const source = process.argv[2];
  if (!/^https:\/\/www\.ontario\.ca\/files\/\d{4}-\d{2}\/moh-ontario-drug-benefit-odb-formulary-[a-z0-9-]+\.xml$/.test(source ?? ''))
    throw new Error('Supply the HTTPS Edition 43 XML data-extract URL from the Ontario Ministry of Health.');
  const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error('Ministry download failed: ' + response.status);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; if (size > 20_000_000) throw new Error('Unexpected extract size'); chunks.push(chunk); }
  const index = parseExtract(Buffer.concat(chunks), source), count = Object.keys(index.products).length;
  if (count < 5000 || !Object.values(index.products).some(p => p[3] === 'limited-use') || !Object.values(index.products).some(p => p[3] === 'non-benefit'))
    throw new Error('Incomplete release; prior index left intact');
  const target = new URL('../server/assets/ontario-formulary.json.gz', import.meta.url), temp = new URL(target.href + '.' + process.pid);
  try { await writeFile(temp, gzipSync(JSON.stringify(index), { level: 9 }), {flag:'wx'}); await rename(temp, target); }
  finally { await rm(temp, { force: true }); }
  console.log(count + ' exact product identifiers; effective ' + index.effective + '; XML SHA-256 ' + index.sha256);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
