import assert from 'node:assert';

const BASE = (process.env.E2E_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

async function run() {
  console.log(`=== BankIQ Live Route & Asset E2E Smoke Suite (${BASE}) ===`);

  const htmlRoutes = ['/', '/login', '/signup', '/privacy', '/terms', '/chat', '/cards', '/loans', '/documents'];
  for (const route of htmlRoutes) {
    const res = await fetch(`${BASE}${route}`);
    assert.strictEqual(res.status, 200, `Expected 200 for ${route}, got ${res.status}`);
    const body = await res.text();
    assert.ok(body.includes('<div id="root"></div>'), `Expected SPA root in ${route}`);
  }
  console.log(`✅ All ${htmlRoutes.length} SPA routes returned 200`);

  const assets = ['/features-bg.jpg', '/tile-3d-bg.jpg', '/favicon.svg', '/logo.svg', '/robots.txt'];
  for (const asset of assets) {
    const res = await fetch(`${BASE}${asset}`);
    assert.strictEqual(res.status, 200, `Expected 200 for asset ${asset}, got ${res.status}`);
  }
  const robots = await (await fetch(`${BASE}/robots.txt`)).text();
  assert.ok(robots.includes('Disallow: /account/'), 'robots.txt must disallow /account/');
  console.log(`✅ All ${assets.length} public assets & robots.txt rules verified`);

  const unauthChat = await fetch(`${BASE}/api/chats`);
  assert.strictEqual(unauthChat.status, 401, 'Unauthenticated /api/chats must return 401');
  const notFoundApi = await fetch(`${BASE}/api/nonexistent-e2e`);
  assert.strictEqual(notFoundApi.status, 404, 'Unknown API route must return 404');
  console.log('✅ API auth gate (401) and 404 verified');
}

run().catch((err) => {
  console.error('❌ E2E smoke test failed:', err);
  process.exit(1);
});
