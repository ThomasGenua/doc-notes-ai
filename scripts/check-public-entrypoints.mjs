// Run after publishing the API and the complete dist/. Read-only, no account or checkout session.
import assert from 'node:assert/strict';

const origin = new URL(process.argv[2] || 'http://localhost:4173');
const routes = [
  ['/', /<h1\b[^>]*>[^<]*Finish the note[\s\S]*?while the visit is still fresh\.<\/span>\s*<\/h1>/i],
  ['/pricing', /<h1\b[^>]*>Pricing<\/h1>/i],
  ['/practice', /<h1\b[^>]*>Confirm the fictional patient<\/h1>/i],
];
for (const [path, content] of routes) {
  const response = await fetch(new URL(path, origin), { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
  assert.equal(new URL(response.url).pathname.replace(/\/$/, ''), path.replace(/\/$/, ''), path + ': redirected to a different page');
  assert.equal(response.status, 200, path + ': unexpected HTTP status');
  const html = await response.text();
  assert.ok(content.test(html), path + ': stale release, wrong document or soft 404');
  if (path === '/practice') assert.ok(html.includes('three months') && html.includes('three weeks'), 'Missing fictional correction');
  console.log('OK ' + path);
}
