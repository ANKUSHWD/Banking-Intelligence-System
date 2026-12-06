import { RecursiveTextChunker } from '../services/chunker.service.js';
import { ParsedPage } from '../types/index.js';

function runChunkerTests() {
  console.log('🧪 Running RecursiveTextChunker Unit Tests...');

  const sampleBankingText = `
MOST IMPORTANT TERMS AND CONDITIONS (MITC)
HDFC Bank Regalia Gold Credit Card

FEES AND CHARGES
1. Joining and Renewal Fee:
   - Primary Cardholder: Rs. 2,500 + applicable taxes.
   - Renewal fee waived on annual spends of Rs. 3,00,000 or more in the preceding year.
2. Finance Charges (Interest Rates):
   - Finance charges of 3.75% per month (45.0% annualized) from the date of transaction.
   - For customers with salary account: 3.6% per month.

REWARDS PROGRAM AND LOUNGE BENEFITS
- Earn 4 Reward Points on every Rs. 150 spent on retail purchases.
- Earn 5X Reward Points on Marks & Spencer, Myntra, Nykaa & Reliance Digital.
- Lounge Access: 12 complimentary airport lounge accesses within India per calendar year.
- Priority Pass: 6 complimentary international lounge visits per year.

EXCLUSIONS AND NON-ACCRUAL
- Reward points will not be accrued on wallet reload, rent payments, government transactions, and fuel.
- Fuel surcharge waiver of 1% capped at Rs. 250 per statement cycle.
`;

  const dummyPages: ParsedPage[] = [
    {
      pageNumber: 1,
      text: sampleBankingText,
    },
    {
      pageNumber: 2,
      text: `
ELIGIBILITY CRITERIA
- For Salaried Indian Primary Cardholders: Age 21 to 60 years, Net Monthly Income > Rs. 1,00,000.
- For Self-Employed: Age 21 to 65 years, Annual Income Tax Return (ITR) > Rs. 12 Lakhs.
      `,
    },
  ];

  const chunks = RecursiveTextChunker.chunkDocumentPages(dummyPages, {
    chunkSize: 400,
    chunkOverlap: 80,
    minChunkLength: 40,
  });

  console.log(`\nGenerated ${chunks.length} chunks from 2 pages:\n`);

  chunks.forEach((c) => {
    console.log(`[Chunk #${c.chunkIndex}] Page: ${c.pageNumber} | Section: "${c.sectionTitle}" | Len: ${c.charLength}`);
    console.log(`Content:\n${c.content.substring(0, 120)}...`);
    console.log('------------------------------------------------------------');
  });

  // Assertions
  if (chunks.length === 0) {
    throw new Error('Test failed: Expected chunks to be generated, got 0.');
  }

  const hasSectionTitles = chunks.some((c) => c.sectionTitle !== null);
  if (!hasSectionTitles) {
    throw new Error('Test failed: Expected section titles to be detected.');
  }

  const hasPage2 = chunks.some((c) => c.pageNumber === 2);
  if (!hasPage2) {
    throw new Error('Test failed: Expected page 2 chunks to be present.');
  }

  console.log('✅ Chunker unit tests passed with 100% success!');
}

runChunkerTests();
