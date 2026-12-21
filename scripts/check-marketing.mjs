import { checkUsClaims } from './us-claims.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
for (const route of ['', 'features', 'how-it-works', 'faq', 'pricing', 'practice', 'contact', 'privacy', 'terms']) {
  const html = await readFile('dist/' + (route ? route + '/' : '') + 'index.html', 'utf8');
  checkUsClaims(html, route || '/');
  assert.match(html, /<h1\b/, route + ' has prerendered content');
  assert.equal((html.match(/<title\b/g) ?? []).length, 1, route + ' has one initial title');
  assert.ok(!html.includes('/src/'), route + ' uses built assets');
  assert.doesNotMatch(html, /Loading GPTDoc/, route + ' is prerendered, not the SPA shell');
  if (route === 'practice') continue; // Not indexed: an exercise, not a page about the product.
  for (const [what, tag] of [['description', /name="description"/g], ['address', /rel="canonical"/g], ['link preview title', /property="og:title"/g], ['link preview image', /property="og:image"/g]]) {
    assert.equal((html.match(tag) ?? []).length, 1, (route || 'landing') + ' has exactly one ' + what);
  }
}
const faq = await readFile('dist/faq/index.html', 'utf8');
const landing = await readFile('dist/index.html', 'utf8');
assert.match(landing, /Finish the note/);
assert.match(landing, /while the visit is still fresh\./);
assert.match(landing, /About three weeks/);
const appShell = await readFile('dist/app.html', 'utf8');
assert.notEqual(landing, appShell, 'root index.html is the prerendered landing, not the SPA fallback shell');
assert.equal((landing.match(/rel="canonical"/g) ?? []).length, 1, 'landing has exactly one canonical');
assert.equal((landing.match(/property="og:image"/g) ?? []).length, 1, 'landing has exactly one og:image');
assert.match(landing, /href="\/practice"[^>]*>[\s\S]*?Try a sample visit/);
assert.match(landing, /When AI is used for real visits, audio and relevant encounter data are processed outside Canada by default/);
assert.match(landing, /Any free-note offer has not yet been confirmed/);
assert.match(faq, /review your licence within five days/);
assert.match(faq, /does not automatically pause access/);
const pricing = await readFile('dist/pricing/index.html', 'utf8');
assert.match(pricing, /Current price unavailable/);
for (const html of [pricing, landing, faq, await readFile('dist/terms/index.html', 'utf8')]) {
  assert.doesNotMatch(html, /(?:CAD\s*)?\$\s*\d/, 'build-time HTML must never guess a checkout price');
}
const sample = await readFile('dist/practice/index.html', 'utf8');
assert.match(sample, /<title[^>]*>Sample visit — GPTDoc<\/title>/);
assert.match(sample, /About three weeks/);
assert.match(sample, /three months/);
assert.match(await readFile('dist/features/index.html', 'utf8'), /Clinics with an approved FHIR connection/);
assert.match(await readFile('dist/contact/index.html', 'utf8'), /mailto:privacy@gptdoc.ai/);
assert.match(await readFile('dist/404.html', 'utf8'), /name="robots"[^>]*content="noindex, follow"/);
console.log('Marketing HTML checks passed (content, titles, FAQs, contact, assets, noindex).');
