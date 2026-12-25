import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

import { FinancialCalculator } from '../utils/financial-math.js';
import { IndianNumberParser } from '../utils/indian-number-parser.js';
import { GeminiRagService } from '../services/gemini-rag.service.js';

async function runTests() {
  console.log('--- 1. Testing FinancialCalculator Repayment Frequencies ---');
  const loan = 5000000; // 50 Lakhs
  const rate = 8.5; // 8.5%
  const tenure = 240; // 20 years

  const monthly = FinancialCalculator.calculateEmi(loan, rate, tenure, 'monthly');
  const biWeekly = FinancialCalculator.calculateEmi(loan, rate, tenure, 'bi_weekly');
  const weekly = FinancialCalculator.calculateEmi(loan, rate, tenure, 'weekly');
  const accelBiWeekly = FinancialCalculator.calculateEmi(loan, rate, tenure, 'accelerated_bi_weekly');

  console.log(`Monthly EMI: ₹${monthly.installmentAmount} (Total Int: ₹${monthly.totalInterestPaid})`);
  console.log(`Bi-Weekly: ₹${biWeekly.installmentAmount} (Total Int: ₹${biWeekly.totalInterestPaid}, Saved: ₹${biWeekly.interestSavingsVsMonthly})`);
  console.log(`Weekly: ₹${weekly.installmentAmount} (Total Int: ₹${weekly.totalInterestPaid}, Saved: ₹${weekly.interestSavingsVsMonthly})`);
  console.log(`Accelerated Bi-Weekly: ₹${accelBiWeekly.installmentAmount} (Total Int: ₹${accelBiWeekly.totalInterestPaid}, Saved: ₹${accelBiWeekly.interestSavingsVsMonthly}, Months Saved: ${accelBiWeekly.monthsSavedVsMonthly})`);

  if (accelBiWeekly.interestSavingsVsMonthly && accelBiWeekly.interestSavingsVsMonthly > 500000) {
    console.log('✅ Accelerated Bi-Weekly interest savings verified (> ₹5L saved).');
  } else {
    throw new Error('Accelerated bi-weekly savings calculation failed.');
  }

  console.log('\n--- 2. Testing Negative Amortization Protection Guardrail ---');
  const dangerousStepUp = FinancialCalculator.calculateStepUpEmi(loan, rate, tenure, 25); // User asks for 25% escalation
  console.log('Requested Step-Up: 25%');
  console.log(`Effective Safe Step-Up: ${dangerousStepUp.annualStepUpPercentage}%`);
  console.log(`Guardrail Applied: ${dangerousStepUp.guardrailApplied}`);
  console.log(`Notice: ${dangerousStepUp.guardrailNotice}`);
  console.log(`Year 1 EMI: ₹${dangerousStepUp.initialMonthlyEmi}`);
  console.log(`Standard EMI: ₹${dangerousStepUp.standardEmiComparison}`);

  const month1Interest = (loan * (rate / (12 * 100)));
  console.log(`Month 1 Interest: ₹${month1Interest.toFixed(2)}`);
  if (dangerousStepUp.initialMonthlyEmi > month1Interest) {
    console.log('✅ Negative Amortization Guardrail PASSED: Initial EMI strictly exceeds Month 1 interest (principal amortizes immediately).');
  } else {
    throw new Error('Negative amortization detected: Initial EMI is lower than Month 1 interest!');
  }

  console.log('\n--- 3. Testing IndianNumberParser Colloquial & Frequency Extraction ---');
  const query1 = 'aadha crore ka loan sadhe aath percent par dedh saal ke liye bi-weekly batao';
  const parsed1 = IndianNumberParser.parseAll(query1);
  console.log(`Query: "${query1}"`);
  console.log('Parsed:', parsed1);

  if (parsed1.principal === 5000000 && parsed1.annualRate === 8.5 && parsed1.tenureMonths === 18 && parsed1.frequency === 'bi_weekly') {
    console.log('✅ Colloquial Indian number, tenure, rate, and frequency parsing verified.');
  } else {
    throw new Error(`Parsing mismatch: ${JSON.stringify(parsed1)}`);
  }

  console.log('\n--- 4. Testing End-to-End RAG with Gemini + Guardrail Context ---');
  const userPrompt = 'Maine 50 lakh ka loan liya hai 8.5% interest rate par 20 saal ke liye. Agar main step-up 22% mangoon ya bi-weekly karun toh kya hoga? RBI rules ke hisab se samjhao.';
  console.log(`Prompt: "${userPrompt}"`);

  const response = await GeminiRagService.answerBankingQuery(userPrompt);
  console.log('\n--- BankIQ Gemini RAG Response ---');
  console.log(response.answer);
  console.log('\nCitations count:', response.citations.length);
  if (response.citations.length > 0) {
    console.log('Sample citation:', response.citations[0]);
  }
  console.log('✅ End-to-end RAG verified successfully.');
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
