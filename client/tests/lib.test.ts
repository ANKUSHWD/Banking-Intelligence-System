import assert from 'assert';
import { safeHttpUrl, sanitizeRedirectPath } from '../src/lib/url.js';
import { getRouteSeoMeta } from '../src/lib/seo.js';
import { safeReadJson, formatApiError, isNetworkError } from '../src/lib/http.js';
import {
  ACCENT_OPTIONS,
  buildAccentScale,
  getActiveAccentHex,
  normalizeHexColor,
} from '../src/lib/appearance.js';
import { isChunkLoadError } from '../src/lib/lazyWithRetry.js';

async function runClientUnitTests() {
  console.log('=== BankIQ Client Deterministic Unit Test Suite ===\n');

  // 1. Client URL Sanitization (XSS Guard)
  assert.strictEqual(safeHttpUrl('https://bankiq.example/cards?id=1'), 'https://bankiq.example/cards?id=1');
  assert.strictEqual(safeHttpUrl('  http://localhost:3000/privacy  '), 'http://localhost:3000/privacy');
  assert.strictEqual(safeHttpUrl('javascript:alert(1)'), undefined);
  assert.strictEqual(safeHttpUrl('data:text/html,<script>alert(1)</script>'), undefined);
  assert.strictEqual(safeHttpUrl('vbscript:msgbox(1)'), undefined);
  assert.strictEqual(safeHttpUrl('not a url'), undefined);
  assert.strictEqual(safeHttpUrl(null), undefined);
  console.log('✅ Client safeHttpUrl XSS tests passed');

  // 1b. Open-redirect sanitization tests
  assert.strictEqual(sanitizeRedirectPath('/cards'), '/cards');
  assert.strictEqual(sanitizeRedirectPath('/chat?q=hdfc%20regalia'), '/chat?q=hdfc%20regalia');
  assert.strictEqual(sanitizeRedirectPath('/cards/1234#fees'), '/cards/1234#fees');
  assert.strictEqual(sanitizeRedirectPath('/'), '/chat');
  assert.strictEqual(sanitizeRedirectPath('/login'), '/chat');
  assert.strictEqual(sanitizeRedirectPath('/signup'), '/chat');
  assert.strictEqual(sanitizeRedirectPath('https://evil.com/phish'), '/chat');
  assert.strictEqual(sanitizeRedirectPath('//evil.com'), '/chat');
  assert.strictEqual(sanitizeRedirectPath('/\\evil.com'), '/chat');
  assert.strictEqual(sanitizeRedirectPath('javascript:alert(1)'), '/chat');
  assert.strictEqual(sanitizeRedirectPath(null), '/chat');
  console.log('✅ Client sanitizeRedirectPath open-redirect tests passed');

  // 2. Client SEO Metadata & Robots Directiveness
  const cardMeta = getRouteSeoMeta({
    activeTab: 'cards',
    selectedCardId: 'hdfc-regalia-gold',
    cardPageContext: { productName: 'Regalia Gold', bankName: 'HDFC Bank', view: 'cards' },
    legalPage: null,
    isNotFound: false,
    isAuthGate: false,
    passwordRecoveryMode: false,
    origin: 'https://bankiq.pages.dev',
  });
  assert.ok(cardMeta.title.includes('HDFC Bank Regalia Gold'));
  assert.strictEqual(cardMeta.canonicalPath, '/cards/hdfc-regalia-gold');
  assert.strictEqual(cardMeta.robots, 'index, follow');

  const authMeta = getRouteSeoMeta({
    activeTab: 'chat',
    selectedCardId: null,
    cardPageContext: null,
    legalPage: null,
    isNotFound: false,
    isAuthGate: true,
    passwordRecoveryMode: false,
    origin: 'https://bankiq.pages.dev',
  });
  assert.strictEqual(authMeta.robots, 'noindex, nofollow');

  const privacyMeta = getRouteSeoMeta({
    activeTab: 'cards',
    selectedCardId: null,
    cardPageContext: null,
    legalPage: 'privacy',
    isNotFound: false,
    isAuthGate: true,
    passwordRecoveryMode: false,
    origin: 'https://bankiq.pages.dev',
  });
  assert.strictEqual(privacyMeta.canonicalPath, '/privacy');
  assert.strictEqual(privacyMeta.robots, 'index, follow');

  const accountMeta = getRouteSeoMeta({
    activeTab: 'chat',
    selectedCardId: null,
    cardPageContext: null,
    legalPage: null,
    accountSection: 'security',
    isNotFound: false,
    isAuthGate: false,
    passwordRecoveryMode: false,
    origin: 'https://bankiq.pages.dev',
  });
  assert.strictEqual(accountMeta.canonicalPath, '/account/security');
  assert.strictEqual(accountMeta.robots, 'noindex, nofollow');

  const chatMeta = getRouteSeoMeta({
    activeTab: 'chat',
    selectedCardId: null,
    cardPageContext: null,
    legalPage: null,
    isLanding: false,
    isNotFound: false,
    isAuthGate: false,
    passwordRecoveryMode: false,
    origin: 'https://bankiq.pages.dev',
  });
  assert.strictEqual(chatMeta.canonicalPath, '/chat');

  const signupMeta = getRouteSeoMeta({
    activeTab: 'chat',
    selectedCardId: null,
    cardPageContext: null,
    legalPage: null,
    authRoute: 'signup',
    isNotFound: false,
    isAuthGate: true,
    passwordRecoveryMode: false,
    origin: 'https://bankiq.pages.dev',
  });
  assert.strictEqual(signupMeta.canonicalPath, '/signup');
  assert.ok(signupMeta.title.includes('Create Account'));
  console.log('✅ Client SEO metadata unit tests passed');

  // 3. Client HTTP Error & Network Helpers
  const fakeJsonRes = new Response(JSON.stringify({ error: 'Invalid input' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  });
  assert.deepStrictEqual(await safeReadJson<{ error: string }>(fakeJsonRes), { error: 'Invalid input' });

  const htmlRes = new Response('<html>Bad Gateway</html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  });
  assert.strictEqual(await safeReadJson(htmlRes), null);

  assert.strictEqual(
    formatApiError(new Response(null, { status: 500 }), null, 'Fallback msg'),
    'Server encountered a temporary error (HTTP 500). Please try again.'
  );
  assert.strictEqual(
    formatApiError(new Response(null, { status: 400 }), { error: 'Custom error' }, 'Fallback msg'),
    'Custom error'
  );
  assert.strictEqual(isNetworkError(new TypeError('Failed to fetch')), true);
  assert.strictEqual(isNetworkError(new Error('Validation failed')), false);
  console.log('✅ Client HTTP helper unit tests passed');

  // 4. Appearance color normalization & accent palette generation
  assert.strictEqual(normalizeHexColor('#abc'), '#aabbcc');
  assert.strictEqual(normalizeHexColor('  #0284C7 '), '#0284c7');
  assert.strictEqual(normalizeHexColor('not-hex'), null);
  assert.strictEqual(getActiveAccentHex('default', '#ff0000'), '#e11d48');
  assert.strictEqual(getActiveAccentHex('custom', '#10b981'), '#10b981');
  assert.ok(ACCENT_OPTIONS.some((opt) => opt.value === 'custom'));

  const defaultScale = buildAccentScale('#e11d48');
  assert.strictEqual(defaultScale['600'], '225 29 72');
  const skyScale = buildAccentScale('#0284c7');
  assert.strictEqual(skyScale['600'], '2 132 199');
  const customScale = buildAccentScale('#4f46e5');
  assert.strictEqual(customScale['500'], '79 70 229');
  assert.strictEqual(Object.keys(customScale).length, 11);
  console.log('✅ Client appearance utility tests passed');

  // 5. Dynamic chunk-load error detection
  assert.strictEqual(
    isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://bankiq.workers.dev/assets/DocumentAnalyzer-DoOt9xk8.js')),
    true
  );
  assert.strictEqual(isChunkLoadError(new Error('Importing a module script failed.')), true);
  assert.strictEqual(isChunkLoadError(new Error('Invalid loan tenure')), false);
  console.log('✅ Client chunk-load error detection tests passed');

  console.log('\n🎉 All client unit tests passed!');
}

runClientUnitTests().catch((err) => {
  console.error('❌ Client unit tests failed:', err);
  process.exit(1);
});
