import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
for (const route of ['', 'features', 'how-it-works', 'faq', 'pricing', 'contact', 'privacy', 'terms']) {
  const html = await readFile('dist/' + (route ? route + '/' : '') + 'index.html', 'utf8');
  assert.match(html, /<h1\b/, route + ' has prerendered content');
  assert.equal((html.match(/<title\b/g) ?? []).length, 1, route + ' has one initial title');
  assert.ok(!html.includes('/src/'), route + ' uses built assets');
  assert.doesNotMatch(html, /Loading GPTDoc/, route + ' is prerendered, not the SPA shell');
}
const faq = await readFile('dist/faq/index.html', 'utf8');
const landing = await readFile('dist/index.html', 'utf8');
const appShell = await readFile('dist/app.html', 'utf8');
assert.notEqual(landing, appShell, 'root index.html is the prerendered landing, not the SPA fallback shell');
assert.equal((landing.match(/rel="canonical"/g) ?? []).length, 1, 'landing has exactly one canonical');
assert.equal((landing.match(/property="og:image"/g) ?? []).length, 1, 'landing has exactly one og:image');
assert.match(landing, /Less documentation\./);
assert.match(landing, /More time with your patients\./);
assert.match(landing, /href="\/practice"[^>]*>[\s\S]*?Try a sample visit/);
assert.match(landing, /When AI is used for real visits, audio and relevant encounter data are processed outside Canada by default/);
assert.match(landing, /Any free-note offer has not yet been confirmed/);
assert.match(faq, /review your licence within five days/);
assert.match(faq, /does not automatically pause access/);
const pricing = await readFile('dist/pricing/index.html', 'utf8');
assert.match(pricing, /CAD \$79\/month/);
// Annual is no longer sold (migration 0115): the page must not advertise one.
assert.doesNotMatch(pricing, /\$500\/year|CAD \$45/);
assert.match(await readFile('dist/features/index.html', 'utf8'), /does not provide a direct vendor connection/);
assert.match(await readFile('dist/contact/index.html', 'utf8'), /mailto:privacy@gptdoc.ai/);
assert.match(await readFile('dist/404.html', 'utf8'), /name="robots"[^>]*content="noindex, follow"/);
console.log('Marketing HTML checks passed (content, titles, FAQs, contact, assets, noindex).');
