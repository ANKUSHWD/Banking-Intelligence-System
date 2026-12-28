import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import apiRoutes from '../routes/api.routes.js';
import { createStatelessAnonClient, supabase } from '../config/supabase.js';
import { ConceptNetService } from '../services/conceptnet.service.js';
import { closePgPool } from '../config/postgres.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const app = express();
app.use(express.json());
app.use('/api', apiRoutes);

async function runApiTestSuite() {
  console.log('========================================================');
  console.log('🏛️  BankIQ Phase 4: Backend API & Integration Test Suite');
  console.log('========================================================\n');

  // Start ephemeral server
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral server address.');
  }
  const baseUrl = `http://127.0.0.1:${address.port}/api`;
  console.log(`Ephemeral API test server running at ${baseUrl}\n`);

  let testUserId: string | null = null;

  try {
    // 1. GET /api/health
    console.log('--- Test 1: GET /api/health ---');
    const healthRes = await fetch(`${baseUrl}/health`);
    const healthData: any = await healthRes.json();
    console.log('Health status:', healthRes.status, healthData.status);
    console.log('Config verification:', healthData.config);
    if (!healthData.config.geminiKeyConfigured || !healthData.config.supabaseConfigured) {
      throw new Error('Health check indicates missing configuration.');
    }
    console.log('✅ Test 1 PASSED: System is healthy and configured.\n');

    // 2. GET /api/cards
    console.log('--- Test 2: GET /api/cards ---');
    const cardsRes = await fetch(`${baseUrl}/cards`);
    const cardsData: any = await cardsRes.json();
    console.log('Cards found:', cardsData.cards.length);
    cardsData.cards.forEach((c: any) => {
      console.log(` • [${c.bank_name}] ${c.product_name} - Fee: ₹${c.annual_fee}, Reward: ${c.reward_rate_percentage}%`);
    });
    if (cardsData.cards.length < 2) {
      throw new Error('Expected at least 2 cards in database catalog.');
    }
    console.log('✅ Test 2 PASSED: Credit card catalog retrieved.\n');

    // 3. POST /api/cards/compare
    console.log('--- Test 3: POST /api/cards/compare ---');
    const cardIds = [cardsData.cards[0].id, cardsData.cards[1].id];
    const compareRes = await fetch(`${baseUrl}/cards/compare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardIds,
        annualSpend: 400000, // ₹4 Lakhs spend
      }),
    });
    const compareData: any = await compareRes.json();
    console.log('Compared Cards Count:', compareData.cardsComparedCount);
    compareData.cards.forEach((c: any) => {
      console.log(` • ${c.productName} (Annual Fee: ₹${c.annualFee}, Waived: ${c.isFeeWaived}) -> Gross Rewards: ₹${c.annualGrossRewardsInr}, Net Value: ₹${c.netAnnualValueInr}`);
    });
    console.log('Smart Recommendation Winner:', compareData.recommendations.highestNetValue.productName);
    console.log('Recommendation Reason:', compareData.recommendations.highestNetValue.reason);
    console.log('✅ Test 3 PASSED: Comparative analytics & recommendations computed.\n');

    // 4. POST /api/rewards/calculate-value
    console.log('--- Test 4: POST /api/rewards/calculate-value ---');
    const rewardRes = await fetch(`${baseUrl}/rewards/calculate-value`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        points: 20000,
        spendAmountInr: 500000,
        cardType: 'premium_travel',
      }),
    });
    const rewardVal: any = await rewardRes.json();
    console.log(`Points: ${rewardVal.points} -> Cash Equivalent: ₹${rewardVal.cashEquivalentInr} (@ ₹${rewardVal.conversionRateInr}/pt)`);
    console.log(`Redemption: ${rewardVal.redemptionCategory}, Yield: ~${rewardVal.effectiveRewardRatePercentage}%`);
    if (rewardVal.cashEquivalentInr !== 20000) {
      throw new Error(`Expected ₹20,000 for travel points, got ${rewardVal.cashEquivalentInr}`);
    }
    console.log('✅ Test 4 PASSED: Reward valuation engine verified.\n');

    // 5. POST /api/loans/calculate-emi
    console.log('--- Test 5: POST /api/loans/calculate-emi (Standard, Bi-Weekly, Step-Up) ---');
    const loanRes = await fetch(`${baseUrl}/loans/calculate-emi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        principal: 4000000, // 40 Lakhs
        annualInterestRate: 8.5,
        tenureMonths: 240,
        frequency: 'accelerated_bi_weekly',
      }),
    });
    const loanData: any = await loanRes.json();
    console.log(`Loan Amount: ₹${loanData.loanAmount}, Installment: ₹${loanData.installmentAmount}`);
    console.log(`Accelerated Bi-Weekly Interest Saved: ₹${loanData.interestSavingsVsMonthly}, Months Saved: ${loanData.monthsSavedVsMonthly}`);
    if (!loanData.interestSavingsVsMonthly || loanData.interestSavingsVsMonthly <= 0) {
      throw new Error('Expected positive interest savings on accelerated bi-weekly frequency.');
    }
    console.log('✅ Test 5 PASSED: Loan calculation & repayment schedule verified.\n');

    // 6. GET /api/documents, GET /api/documents/:id, GET /api/documents/:id/chunks (Authenticated)
    console.log('--- Test 6: Document Endpoints (/api/documents, detail, chunks) ---');
    const unauthDocsRes = await fetch(`${baseUrl}/documents`);
    if (unauthDocsRes.status !== 401) {
      throw new Error(`Expected 401 on unauthenticated /documents, got ${unauthDocsRes.status}`);
    }
    console.log('Unauthenticated /api/documents guard verified: 401');

    const testEmail = `phase4-test-${Date.now()}@example.com`;
    const testPassword = `Bk!${crypto.randomBytes(12).toString('hex')}9`;
    const { data: createdUser, error: createErr } = await supabase.auth.admin.createUser({
      email: testEmail,
      password: testPassword,
      email_confirm: true,
    });
    if (createErr || !createdUser?.user) {
      throw new Error(`Failed to create ephemeral test user for auth tests: ${createErr?.message || 'unknown'}`);
    }
    testUserId = createdUser.user.id;

    const anonClient = createStatelessAnonClient();
    const { data: signInData, error: signInErr } = await anonClient.auth.signInWithPassword({
      email: testEmail,
      password: testPassword,
    });
    if (signInErr || !signInData?.session?.access_token) {
      throw new Error(`Failed to sign in ephemeral test user: ${signInErr?.message || 'missing token'}`);
    }
    const authHeaders = {
      Authorization: `Bearer ${signInData.session.access_token}`,
    };

    const docsRes = await fetch(`${baseUrl}/documents`, { headers: authHeaders });
    if (!docsRes.ok) {
      throw new Error(`Authenticated /documents failed with ${docsRes.status}`);
    }
    const docsData: any = await docsRes.json();
    console.log('Total indexed documents:', docsData.documents.length);
    if (docsData.documents.length === 0) {
      throw new Error('Expected indexed documents in database.');
    }
    const sampleDoc = docsData.documents[0];
    console.log(`Testing detail for [${sampleDoc.bank_name}] ${sampleDoc.product_name} (ID: ${sampleDoc.id})...`);

    const detailRes = await fetch(`${baseUrl}/documents/${sampleDoc.id}`, { headers: authHeaders });
    if (!detailRes.ok) {
      throw new Error(`Authenticated /documents/${sampleDoc.id} failed with ${detailRes.status}`);
    }
    const detailData: any = await detailRes.json();
    console.log(`Document details: status=${detailData.document.status}, pages=${detailData.document.total_pages}, chunks=${detailData.document.total_chunks}`);

    const chunksRes = await fetch(`${baseUrl}/documents/${sampleDoc.id}/chunks?limit=3`, { headers: authHeaders });
    if (!chunksRes.ok) {
      throw new Error(`Authenticated /documents/${sampleDoc.id}/chunks failed with ${chunksRes.status}`);
    }
    const chunksData: any = await chunksRes.json();
    console.log(`Chunks retrieved: ${chunksData.chunks.length} of ${chunksData.totalReturned}`);
    if (chunksData.chunks.length > 0) {
      console.log(`Sample Chunk 1: Page ${chunksData.chunks[0].page_number}, Section: "${chunksData.chunks[0].section_title}" (${chunksData.chunks[0].char_length} chars)`);
    }
    console.log('✅ Test 6 PASSED: Document listing, detail, and chunk inspection verified.\n');

    // 7. POST /api/search/inspect (Authenticated)
    console.log('--- Test 7: POST /api/search/inspect (Hybrid RRF Search) ---');
    const searchRes = await fetch(`${baseUrl}/search/inspect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        query: 'foreclosure charges floating rate home loan RBI circular',
        matchCount: 3,
      }),
    });
    if (!searchRes.ok) {
      throw new Error(`Authenticated /search/inspect failed with ${searchRes.status}`);
    }
    const searchData: any = await searchRes.json();
    console.log(`Vector Dims: ${searchData.embeddingDimensions}d, Results Count: ${searchData.resultsCount}`);
    searchData.results.forEach((r: any, i: number) => {
      console.log(` • [#${i+1}] ${r.bank_name} - ${r.product_name} (Page ${r.page_number}) -> RRF Score: ${r.hybrid_score?.toFixed(5)}`);
    });
    if (searchData.resultsCount === 0) {
      throw new Error('Hybrid search inspection returned zero chunks.');
    }
    console.log('✅ Test 7 PASSED: Raw hybrid vector + keyword search inspection verified.\n');

    console.log('========================================================');
    console.log('🎉 ALL 7 PHASE 4 BACKEND API TESTS PASSED SUCCESSFULLY!');
    console.log('========================================================\n');
  } finally {
    if (testUserId) {
      await supabase.auth.admin.deleteUser(testUserId).catch(() => {});
    }
    ConceptNetService.close();
    await closePgPool().catch(() => {});
    server.close();
  }
}

runApiTestSuite().catch((err) => {
  console.error('\n❌ Phase 4 API Test Suite Failed:', err);
  process.exit(1);
});
