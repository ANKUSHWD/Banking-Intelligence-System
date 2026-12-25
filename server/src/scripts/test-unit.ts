import assert from 'assert';
import { FinancialCalculator } from '../utils/financial-math.js';
import { IndianNumberParser } from '../utils/indian-number-parser.js';
import { validateUploadSecurity } from '../utils/upload-security.js';
import {
  checkMultiFactorRateLimit,
  evaluateSuspiciousTrafficAndWaf,
  extractRateLimitFactors,
} from '../middleware/security-waf.js';
import {
  consumeRecoverySessionJwt,
  enforceHttpsResetUrl,
  generateStrongResetToken,
  issueResetTokenRecord,
  PASSWORD_RESET_EXPIRY_MS,
  verifyAndConsumeResetToken,
} from '../services/password-reset.service.js';

async function runServerUnitTests() {
  console.log('=== BankIQ Server Deterministic Unit Test Suite ===\n');

  // 1. FinancialCalculator: Standard, Frequency Variants, Edge Cases & Guardrails
  const monthly = FinancialCalculator.calculateEmi(10_00_000, 12, 120, 'monthly');
  assert.strictEqual(monthly.installmentAmount, 14347.09);
  assert.strictEqual(monthly.totalPaymentsCount, 120);

  const zeroRate = FinancialCalculator.calculateEmi(1_20_000, 0, 12, 'monthly');
  assert.strictEqual(zeroRate.installmentAmount, 10000);
  assert.strictEqual(zeroRate.totalInterestPaid, 0);

  const accel = FinancialCalculator.calculateEmi(25_00_000, 9, 240, 'accelerated_bi_weekly');
  assert.ok((accel.interestSavingsVsMonthly ?? 0) > 0, 'Accelerated bi-weekly should save interest');
  assert.ok((accel.monthsSavedVsMonthly ?? 0) > 0, 'Accelerated bi-weekly should shorten tenure');

  assert.throws(() => FinancialCalculator.calculateEmi(0, 10, 12), /positive numbers/);
  assert.throws(() => FinancialCalculator.calculateEmi(100_000, 10, 0), /positive numbers/);

  const balloon = FinancialCalculator.calculateBalloonEmi(20_00_000, 10, 60, 25);
  assert.strictEqual(balloon.balloonAmount, 500_000);
  assert.ok(balloon.monthlySavingsDuringTenure > 0, 'Balloon EMI should reduce regular monthly EMI');

  const travelVal = FinancialCalculator.calculateRewardValue(5000, 100_000, 'premium_travel');
  assert.strictEqual(travelVal.cashEquivalentInr, 5000);
  assert.strictEqual(travelVal.effectiveRewardRatePercentage, 5);

  const zeroSpendVal = FinancialCalculator.calculateRewardValue(100, 0, 'standard_rewards');
  assert.strictEqual(zeroSpendVal.cashEquivalentInr, 25);
  assert.strictEqual(zeroSpendVal.effectiveRewardRatePercentage, 0);

  assert.strictEqual(FinancialCalculator.monthlyRateToApr(3.5), 42);
  console.log('✅ FinancialCalculator unit tests passed');

  // 2. IndianNumberParser: Colloquial Hindi/Hinglish Extraction
  const parsedStepUp = IndianNumberParser.parseAll(
    'dedh crore home loan for 20 saal at sadhe aath percent with 10% step-up'
  );
  assert.strictEqual(parsedStepUp.principal, 15_000_000);
  assert.strictEqual(parsedStepUp.tenureMonths, 240);
  assert.strictEqual(parsedStepUp.annualRate, 8.5);
  assert.strictEqual(parsedStepUp.emiType, 'step_up');
  assert.strictEqual(parsedStepUp.stepUpPercentage, 10);

  const parsedBalloon = IndianNumberParser.parseAll(
    'aadha lakh personal loan 30% balloon accelerated bi-weekly'
  );
  assert.strictEqual(parsedBalloon.principal, 50_000);
  assert.strictEqual(parsedBalloon.emiType, 'balloon');
  assert.strictEqual(parsedBalloon.balloonPercentage, 30);
  assert.strictEqual(parsedBalloon.frequency, 'accelerated_bi_weekly');
  console.log('✅ IndianNumberParser unit tests passed');

  // 3. Upload Security: Image Magic Bytes, PHP & Polyglot Script Blocking
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const pngOk = validateUploadSecurity({
    buffer: validPng,
    originalname: 'statement-screenshot.png',
    mimetype: 'image/png',
  });
  assert.strictEqual(pngOk.verifiedImageMime, 'image/png');

  assert.throws(() =>
    validateUploadSecurity({
      buffer: Buffer.from('<?php system($_GET["c"]); ?>'),
      originalname: 'shell.php',
      mimetype: 'application/x-php',
    })
  );
  assert.throws(() =>
    validateUploadSecurity({
      buffer: validPng,
      originalname: 'avatar.php.png',
      mimetype: 'image/png',
    })
  );
  assert.throws(() =>
    validateUploadSecurity({
      buffer: Buffer.concat([validPng, Buffer.from('<?php echo "pwn"; ?>')]),
      originalname: 'polyglot.png',
      mimetype: 'image/png',
    })
  );
  assert.throws(() =>
    validateUploadSecurity({
      buffer: Buffer.from('<?php echo 1; ?>'),
      originalname: 'spoof.jpg',
      mimetype: 'image/jpeg',
    })
  );
  assert.throws(() =>
    validateUploadSecurity({
      buffer: Buffer.from('<svg onload="alert(1)"></svg>'),
      originalname: 'icon.svg',
      mimetype: 'image/svg+xml',
    })
  );
  console.log('✅ Upload security (image magic bytes + PHP/SVG/polyglot rejection) tests passed');

  // 4. Password Reset Security: Strong Random Tokens, 15m Expiry, Single-Use, HTTPS Enforcement
  const tok1 = generateStrongResetToken();
  const tok2 = generateStrongResetToken();
  assert.ok(tok1.length >= 43 && tok1 !== tok2, 'Reset tokens must be high-entropy random strings');

  const httpNonLocal = enforceHttpsResetUrl('http://bankiq.example', undefined, true);
  assert.strictEqual(httpNonLocal.ok, false, 'Production non-HTTPS reset URL must be rejected');
  const upgradedPreview = enforceHttpsResetUrl('http://bankiq.example', undefined, false);
  assert.strictEqual(upgradedPreview.ok, true);
  if (upgradedPreview.ok) assert.strictEqual(upgradedPreview.redirectTo, 'https://bankiq.example');

  const issued = await issueResetTokenRecord(`unit-${Date.now()}@example.com`, 1_000_000);
  assert.strictEqual(issued.expiresInSeconds, 900);
  assert.strictEqual(issued.expiresAt - 1_000_000, PASSWORD_RESET_EXPIRY_MS);
  const firstConsume = await verifyAndConsumeResetToken(issued.token, 1_000_000 + 60_000);
  assert.strictEqual(firstConsume.ok, true);
  const replayConsume = await verifyAndConsumeResetToken(issued.token, 1_000_000 + 70_000);
  assert.strictEqual(replayConsume.ok, false, 'Reset token replay must be rejected (single-use)');

  const issuedExpired = await issueResetTokenRecord(`exp-${Date.now()}@example.com`, 1_000_000);
  const expiredConsume = await verifyAndConsumeResetToken(issuedExpired.token, 1_000_000 + 20 * 60_000);
  assert.strictEqual(expiredConsume.ok, false, 'Expired reset token (>15m) must be rejected');

  const oldIatPayload = Buffer.from(JSON.stringify({ sub: 'u1', iat: 1000 })).toString('base64url');
  const expiredJwtRes = await consumeRecoverySessionJwt(`hdr.${oldIatPayload}.sig`, undefined, 1000 + 25 * 60);
  assert.strictEqual(expiredJwtRes.ok, false, 'Recovery JWT older than 20 minutes must be rejected');
  console.log('✅ Password reset (strong random token, 15m expiry, single-use, HTTPS) tests passed');

  // 5. WAF, Suspicious IP Distract/Block & Multi-Factor Rate Limit
  const wafSafeChat = await evaluateSuspiciousTrafficAndWaf({
    method: 'POST',
    rawUrl: '/api/chat',
    getHeader: () => undefined,
    bodyText: JSON.stringify({ question: 'Should I select HDFC Regalia or Union Bank credit card?' }),
  });
  assert.strictEqual(wafSafeChat.blocked, false, 'Natural banking language must not trigger WAF');

  const wafSqli = await evaluateSuspiciousTrafficAndWaf({
    method: 'GET',
    rawUrl: '/api/cards?q=1%20UNION%20ALL%20SELECT%20null',
    getHeader: () => undefined,
  });
  assert.strictEqual(wafSqli.blocked, true);
  assert.strictEqual(wafSqli.status, 403);

  const torIpDecision = await evaluateSuspiciousTrafficAndWaf({
    method: 'GET',
    rawUrl: '/api/cards',
    getHeader: (h) => (h === 'cf-ipcountry' ? 'T1' : undefined),
    clientIp: '198.51.100.77',
  });
  assert.strictEqual(torIpDecision.blocked, true);
  assert.strictEqual(torIpDecision.distract, true);

  const factors = extractRateLimitFactors({
    getHeader: (h) => (h === 'x-device-id' ? 'dev-unit-123456' : undefined),
    clientIp: '203.0.113.10',
    userId: 'user-mf-1',
    accessToken: `hdr.${Buffer.from(JSON.stringify({ session_id: 'sess-xyz' })).toString('base64url')}.sig`,
  });
  assert.deepStrictEqual(factors, {
    ip: '203.0.113.10',
    userId: 'user-mf-1',
    deviceId: 'dev-unit-123456',
    sessionId: 'sess-xyz',
  });
  const rlName = `unit-mf-${Date.now()}`;
  const r1 = await checkMultiFactorRateLimit({ name: rlName, windowMs: 60_000, max: 2, factors });
  const r2 = await checkMultiFactorRateLimit({ name: rlName, windowMs: 60_000, max: 2, factors });
  const r3SameUserNewIp = await checkMultiFactorRateLimit({
    name: rlName,
    windowMs: 60_000,
    max: 2,
    factors: { ...factors, ip: '203.0.113.99' },
  });
  assert.strictEqual(r1.allowed, true);
  assert.strictEqual(r2.allowed, true);
  assert.strictEqual(r3SameUserNewIp.allowed, false, 'Rotating IP must still hit user/device/session factor limit');
  console.log('✅ WAF, suspicious IP distract/block & multi-factor rate limit unit tests passed');

  console.log('\n🎉 All server unit tests passed!');
}

runServerUnitTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Server unit tests failed:', err);
    process.exit(1);
  });
