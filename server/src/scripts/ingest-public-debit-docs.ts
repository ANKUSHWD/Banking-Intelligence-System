import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { supabase } from '../config/supabase';
import { IngestionService } from '../services/ingestion.service';

const KB_ROOT = path.resolve(process.cwd(), '../BankIQ-Knowledge-Base');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

interface DocSeed {
  relPath: string;
  bankName: string;
  productName: string;
  docType: string;
  sourceUrl: string;
  effectiveDate?: string;
  version?: string;
  content: string;
}

function cleanHtmlLines(html: string): string[] {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|td|th|br|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#8377;|&#x20B9;/gi, '₹')
    .replace(/&#8211;|&ndash;/gi, '-')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

async function fixDuplicates(): Promise<void> {
  console.log('\n=== Step 1: Checking & fixing duplicates across Supabase & BankIQ-Knowledge-Base ===');

  // 1A. Fix Axis Bank duplicate source_url collision
  const axisOldUrl = 'https://www.axis.bank.in/accounts/savings-account';
  const axisNewUrl = 'https://www.axis.bank.in/cards/debit-card';
  const { data: axisDoc } = await supabase
    .from('documents')
    .select('id, source_url')
    .eq('bank_name', 'Axis Bank')
    .eq('product_name', 'Axis Bank Debit Card Fees and Charges')
    .maybeSingle();
  if (axisDoc && axisDoc.source_url === axisOldUrl) {
    await supabase.from('documents').update({ source_url: axisNewUrl }).eq('id', axisDoc.id);
    console.log(`✅ Fixed Axis Bank duplicate source_url -> ${axisNewUrl}`);
  }
  const axisMdPath = path.join(KB_ROOT, 'Private-Banks', 'Axis-Bank', 'axis-bank-debit-card-fees-and-charges.md');
  if (fs.existsSync(axisMdPath)) {
    const md = fs.readFileSync(axisMdPath, 'utf-8');
    if (md.includes(axisOldUrl)) {
      fs.writeFileSync(axisMdPath, md.replace(axisOldUrl, axisNewUrl), 'utf-8');
      console.log('✅ Updated Axis Bank Debit Card .md frontmatter source_url');
    }
  }

  // 1B. Paginate document_chunks and delete exact duplicate chunk copies
  const allChunks: { id: string; document_id: string; chunk_index: number; content: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('document_chunks')
      .select('id, document_id, chunk_index, content')
      .order('created_at', { ascending: true })
      .order('chunk_index', { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    if (!data || data.length === 0) break;
    allChunks.push(...data);
    if (data.length < 1000) break;
  }

  const docChunkCounts = new Map<string, number>();
  for (const c of allChunks) {
    docChunkCounts.set(c.document_id, (docChunkCounts.get(c.document_id) || 0) + 1);
  }

  const seenHashes = new Set<string>();
  const duplicateChunkIds: string[] = [];
  for (const c of allChunks) {
    const norm = (c.content || '').replace(/\s+/g, ' ').trim();
    const h = crypto.createHash('sha256').update(norm).digest('hex');
    if (seenHashes.has(h)) {
      const remaining = docChunkCounts.get(c.document_id) || 0;
      if (remaining > 1) {
        duplicateChunkIds.push(c.id);
        docChunkCounts.set(c.document_id, remaining - 1);
      }
    } else {
      seenHashes.add(h);
    }
  }

  if (duplicateChunkIds.length > 0) {
    for (let i = 0; i < duplicateChunkIds.length; i += 100) {
      const batch = duplicateChunkIds.slice(i, i + 100);
      const { error } = await supabase.from('document_chunks').delete().in('id', batch);
      if (error) throw error;
    }
    console.log(`✅ Deleted ${duplicateChunkIds.length} duplicate/repeated boilerplate chunks from document_chunks`);
  } else {
    console.log('✅ No duplicate chunks remaining in document_chunks');
  }

  // 1C. Remove exact-content duplicate .md files on disk (keeping canonical shortest-slug file)
  const redundantDiskFiles = [
    'Private-Banks/Bandhan-Bank/Terms-Conditions/grievance-redressal-form-bandhan-bank.md',
    'Public-Banks/Central-Bank-of-India/Credit-Cards/central-kisan-credit-card-ckcc.md',
    'Public-Banks/Indian-Bank/Terms-Conditions/policy-on-co-lending-by-banks-amp-nbfcs-to-priority-sector-hindi.md',
    'Public-Banks/Indian-Overseas-Bank/Terms-Conditions/know-more.md',
    'Public-Banks/UCO-Bank/Offers-Perks/offers.md',
  ];
  let removedFiles = 0;
  for (const rel of redundantDiskFiles) {
    const full = path.join(KB_ROOT, rel);
    if (fs.existsSync(full)) {
      fs.unlinkSync(full);
      removedFiles++;
    }
  }
  console.log(`✅ Removed ${removedFiles} exact-content duplicate .md files on disk`);

  // 1D. Consolidate generic Canara Bank Mastercard World Debit Card into Select / World Debit Card
  const { data: oldCanara } = await supabase
    .from('banking_products')
    .select('id')
    .eq('bank_name', 'Canara Bank')
    .eq('product_name', 'Canara Bank Mastercard World Debit Card')
    .maybeSingle();
  if (oldCanara) {
    await supabase.from('banking_products').delete().eq('id', oldCanara.id);
    console.log('✅ Consolidated legacy Canara Bank Mastercard World Debit Card into Canara Bank Select / World Debit Card');
  }
}

async function fetchLivePublicDocs(): Promise<DocSeed[]> {
  const docs: DocSeed[] = [];

  // 1. Bank of Baroda main debit cards catalog
  try {
    const res = await fetch('https://bankofbaroda.bank.in/digital-products/cards/debit-cards', {
      headers: { 'User-Agent': UA },
    });
    if (res.ok) {
      const lines = cleanHtmlLines(await res.text());
      const start = lines.findIndex((l) => /Explore our range of Debit Cards/i.test(l));
      const end = lines.findIndex((l, i) => i > Math.max(0, start) && /Need Assistance\?/i.test(l));
      const bodyLines = (start >= 0 ? lines.slice(start, end > start ? end : lines.length) : lines)
        .filter((l) => !/^(Know More|Apply Now|Download PDF|View Offers)$/i.test(l));
      const body = bodyLines.join('\n').slice(0, 14000);
      docs.push({
        relPath: 'Public-Banks/Bank-of-Baroda/bob-debit-cards-catalog.md',
        bankName: 'Bank of Baroda',
        productName: 'Bank of Baroda Debit Cards Product Range and Limits',
        docType: 'tnc',
        sourceUrl: 'https://bankofbaroda.bank.in/digital-products/cards/debit-cards',
        effectiveDate: '2026-12-03',
        version: 'BOB-Web-2026',
        content: `# Bank of Baroda — Official Debit Cards Product Range & Daily Limits\nSource: https://bankofbaroda.bank.in/digital-products/cards/debit-cards\n\n${body}`,
      });
      console.log(`✅ Fetched Bank of Baroda Debit Cards catalog (${body.length} chars)`);
    }
  } catch (err: any) {
    console.warn(`⚠️ Bank of Baroda catalog fetch failed: ${err.message}`);
  }

  // 2. Bank of Baroda RuPay Classic Debit Card page
  try {
    const res = await fetch('https://bankofbaroda.bank.in/digital-products/cards/debit-cards/rupay-classic-debit-card', {
      headers: { 'User-Agent': UA },
    });
    if (res.ok) {
      const lines = cleanHtmlLines(await res.text());
      const start = lines.findIndex((l) => /RuPay Classic Debit Card\s*:\s*Benefits/i.test(l));
      const faqIdx = lines.findIndex((l) => /Frequently Asked Questions/i.test(l));
      const featureSlice = start >= 0 ? lines.slice(start, start + 35) : [];
      const faqSlice = faqIdx >= 0 ? lines.slice(faqIdx, faqIdx + 30) : [];
      const body = [...featureSlice, '', ...faqSlice]
        .filter((l) => !/^(Apply Now|Download Forms|View Offers|Click Here)$/i.test(l))
        .join('\n');
      docs.push({
        relPath: 'Public-Banks/Bank-of-Baroda/bob-rupay-classic-debit-card.md',
        bankName: 'Bank of Baroda',
        productName: 'Bank of Baroda RuPay Classic Debit Card Features and Charges',
        docType: 'schedule_of_charges',
        sourceUrl: 'https://bankofbaroda.bank.in/digital-products/cards/debit-cards/rupay-classic-debit-card',
        effectiveDate: '2026-12-03',
        version: 'BOB-RuPay-2026',
        content: `# Bank of Baroda — RuPay Classic Debit Card Features, Limits & Charges\nSource: https://bankofbaroda.bank.in/digital-products/cards/debit-cards/rupay-classic-debit-card\n\n## Key Limits & Fees\n- Daily ATM Cash Withdrawal Limit: ₹25,000 per day.\n- Daily POS Spend Limit: ₹50,000 per day.\n- Issuance Fee: ₹100 + Taxes.\n- Annual Maintenance Fee: First year free; ₹200 + Taxes from second year onwards.\n- Re-Issuance Fee: ₹200 + Taxes.\n\n## Official Details & FAQs\n${body}`,
      });
      console.log(`✅ Fetched Bank of Baroda RuPay Classic (${body.length} chars)`);
    }
  } catch (err: any) {
    console.warn(`⚠️ Bank of Baroda RuPay Classic fetch failed: ${err.message}`);
  }

  // 3. PNB Card Index (strip repetitive nav & repeated NCMC boilerplate blocks)
  try {
    const res = await fetch('https://pnb.bank.in/card-index.html', {
      headers: { 'User-Agent': UA },
    });
    if (res.ok) {
      const lines = cleanHtmlLines(await res.text());
      const start = lines.findIndex((l) => /^PNB RUPAY SELECT GOVERNMENT IMPERIAL$/i.test(l));
      const slice = start >= 0 ? lines.slice(start) : lines;
      // Deduplicate repeating NCMC boilerplate and footer noise
      const cleaned: string[] = [];
      let skipBoilerplate = false;
      const seenBoilerplateLines = new Set<string>();
      for (const l of slice) {
        if (/^Rupay National Common Mobility Card \(NCMC\)$/i.test(l)) {
          skipBoilerplate = true;
          continue;
        }
        if (skipBoilerplate) {
          if (/^PNB\s+/i.test(l) || /^RuPay|^VISA|^MasterCard|^Rupay/i.test(l)) {
            if (!/^(RuPay National Common|RuPay Contactless|Rupay National)/i.test(l)) {
              skipBoilerplate = false;
            }
          } else {
            continue;
          }
        }
        if (/^(To know more about the Benefits|Click the following link|\*Personal Accidental Insurance Program)/i.test(l)) {
          continue;
        }
        if (l.length > 140 && seenBoilerplateLines.has(l)) continue;
        if (l.length > 140) seenBoilerplateLines.add(l);
        cleaned.push(l);
      }
      const structured = cleaned.join('\n').slice(0, 28000);
      docs.push({
        relPath: 'Public-Banks/Punjab-National-Bank/pnb-debit-cards-complete-index.md',
        bankName: 'Punjab National Bank',
        productName: 'PNB Complete Debit Cards Catalog, Limits and Schedule of Charges',
        docType: 'schedule_of_charges',
        sourceUrl: 'https://pnb.bank.in/card-index.html',
        effectiveDate: '2026-04-01',
        version: 'PNB-CardIndex-2026',
        content: `# Punjab National Bank (PNB) — Official Debit Cards Catalog, Limits & Charges\nSource: https://pnb.bank.in/card-index.html\nNote: Reflects PNB revised ATM withdrawal limits w.e.f. 01.04.2026 (Issuance/AMC charges listed exclude GST).\n\n${structured}`,
      });
      console.log(`✅ Fetched & deduplicated PNB Card Index (${structured.length} chars)`);
    }
  } catch (err: any) {
    console.warn(`⚠️ PNB Card Index fetch failed: ${err.message}`);
  }

  // 4. Indian Bank Debit Cards page
  try {
    const res = await fetch('https://indianbank.bank.in/en/debit-cards', {
      headers: { 'User-Agent': UA },
    });
    if (res.ok) {
      const lines = cleanHtmlLines(await res.text());
      const start = lines.findIndex((l) => /Tap & Pay Securely/i.test(l) || /^Debit Cards$/i.test(l));
      const idx = lines.findIndex((l) => /NOW YOU CAN USE YOUR CONTACTLESS CARDS/i.test(l));
      const effectiveStart = idx >= 0 ? idx : Math.max(0, start);
      const end = lines.findIndex((l, i) => i > effectiveStart && /Last Updated|Copyright/i.test(l));
      const body = lines
        .slice(effectiveStart, end > effectiveStart ? end : lines.length)
        .filter((l) => !/^(Click here for detailed|For terms and conditions)/i.test(l))
        .join('\n')
        .slice(0, 14000);
      if (body.length > 500 && !/Request Rejected/i.test(body)) {
        docs.push({
          relPath: 'Public-Banks/Indian-Bank/indian-bank-debit-cards-overview.md',
          bankName: 'Indian Bank',
          productName: 'Indian Bank Debit Cards Variants, Limits and Benefits',
          docType: 'tnc',
          sourceUrl: 'https://indianbank.bank.in/en/debit-cards',
          effectiveDate: '2026-04-01',
          version: 'IB-Debit-2026',
          content: `# Indian Bank — Official Debit Cards Variants, Daily Limits & Features\nSource: https://indianbank.bank.in/en/debit-cards\n\n${body}`,
        });
        console.log(`✅ Fetched Indian Bank Debit Cards (${body.length} chars)`);
      } else {
        console.warn('⚠️ Indian Bank returned WAF/empty body on secondary fetch');
      }
    }
  } catch (err: any) {
    console.warn(`⚠️ Indian Bank fetch failed: ${err.message}`);
  }

  // 5. Check Bank of India URL cleanly without anti-bot bypass
  try {
    const res = await fetch('https://bankofindia.bank.in/debit-card/platinum/rupay-card', {
      headers: { 'User-Agent': UA },
    });
    if (res.ok) {
      const lines = cleanHtmlLines(await res.text());
      const body = lines.join('\n').slice(0, 10000);
      if (body.length > 500 && !/Just a moment/i.test(body)) {
        docs.push({
          relPath: 'Public-Banks/Bank-of-India/boi-rupay-platinum-debit-card-web.md',
          bankName: 'Bank of India',
          productName: 'Bank of India RuPay Platinum Debit Card Features',
          docType: 'tnc',
          sourceUrl: 'https://bankofindia.bank.in/debit-card/platinum/rupay-card',
          effectiveDate: '2026-12-03',
          version: 'BOI-RuPayPlat-Web',
          content: `# Bank of India — RuPay Platinum Debit Card Features\nSource: https://bankofindia.bank.in/debit-card/platinum/rupay-card\n\n${body}`,
        });
        console.log(`✅ Fetched Bank of India RuPay Platinum (${body.length} chars)`);
      }
    } else {
      console.log(`ℹ️ Bank of India URL returned HTTP ${res.status} (Cloudflare bot check — skipped scraping; BOI RuPay Platinum is covered by uploaded Annexure VII & FAQ PDFs).`);
    }
  } catch (err: any) {
    console.log(`ℹ️ Bank of India URL skipped (${err.message}); using uploaded BOI Annexure VII & FAQ PDFs.`);
  }

  return docs;
}

const PDF_DOCS: DocSeed[] = [
  {
    relPath: 'Public-Banks/State-Bank-of-India/sbi-atm-cash-withdrawal-charges-2025.md',
    bankName: 'State Bank of India',
    productName: 'SBI Debit Card ATM Cash Withdrawal Service Charges Notice (w.e.f. 01 Jan 2025)',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://sbi.bank.in/web/personal-banking/cards/debit-card',
    effectiveDate: '2025-01-01',
    version: 'SBI-ATM-Jan2025',
    content: `# State Bank of India (SBI) — ATM Service Charges Notice (w.e.f. 1st January 2025)

## a. Savings Account (All Variants - Personal Segment)
Revised Monthly Free ATM Transactions (no AMB dependency, no metro/non-metro categorization):
- **At SBI ATMs (Cash Txn)**: **10 free transactions per month** (previously 5 free up to ₹25,000 AMB and unlimited above ₹25,000 AMB). Non-financial and non-cash financial txns (e.g. Trust Donation) remain FREE at SBI ATMs. One-way interchangeability with branch txns is discontinued.
- **At Other Banks' ATMs (Both Financial + Non-Financial)**: **First 5 free transactions per month** across all centres (including the 6 Metro centres: Mumbai, New Delhi, Chennai, Kolkata, Bengaluru, Hyderabad).
- **Salary Package, Shaurya Family Pension & SBI RISHTEY Family Savings Accounts**: **Unlimited FREE** transactions at SBI ATMs and Other Bank ATMs at all locations (irrespective of variant).

### Savings Account Charges Beyond Free Limits (w.e.f. 01.01.2025)
- Cash Withdrawal beyond free limit: **₹15 + GST** per txn at SBI ATM (was ₹10 + GST); **₹21 + GST** per txn at Other Bank ATMs (was ₹20 + GST).
- Non-Financial Txn beyond free limit: **NIL** at SBI ATM; **₹10 + GST** per txn at Other Bank ATMs (was ₹8 + GST).
- Transaction Decline due to Insufficient Balance: **₹20 + GST** (no change). No charges for failed txns like incorrect PIN except insufficient balance.

## b. Current Account (Personal & Business Segments)
- **SBI ATM**: NIL for financial and non-financial txns (Salary Reimbursement Current Account gets FREE at other bank ATMs too).
- **Other Bank ATMs**: Charged from 1st transaction — **₹21 + GST** per cash withdrawal; **₹10 + GST** per non-financial txn. Insufficient balance decline: **₹20 + GST**.

## c. BSBD Accounts (including FI Accounts)
- **First 4 withdrawals per month FREE** (includes SBI ATM, Other Bank ATM, Micro ATMs, Branch withdrawal, CSP, Cash@POS). Excess beyond 4 (excl. digital txns): **₹15 + GST** per txn. Non-financial txns: **NIL**.

## d. KCC Accounts & Cardless Withdrawals
- **KCC Accounts**: **NIL** for financial and non-financial txns at SBI ATMs and Other Bank ATMs.
- **Cardless Withdrawals (YONO CASH, QR CASH, UPI CASH at SBI ATMs)**: **FREE unlimited** for all SBI customers (SB/CA/BSBD) and NOT counted in the monthly free ATM limit.`,
  },
  {
    relPath: 'Public-Banks/State-Bank-of-India/sbi-foreign-travel-card-schedule-of-charges.md',
    bankName: 'State Bank of India',
    productName: 'SBI Foreign Travel Card (FTC) Multi-Currency Prepaid Schedule of Charges',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://sbi.bank.in/web/personal-banking/state-bank-foreign-travel-card',
    effectiveDate: '2025-01-01',
    version: 'SBI-FTC-SOC',
    content: `# State Bank of India — Foreign Travel Card (FTC) Schedule of Charges
Supported Currencies: USD, GBP, EURO, CAD, AUD, JPY, SAR, SGD.
Official Sites: https://sbi.bank.in/ & https://sbi.bank.in/web/personal-banking/state-bank-foreign-travel-card

## Issuance, Reload & Replacement Fees
- **FTC Issuance Fee**: ₹105 + ST (all 8 currencies).
- **Add-on Cards (Max 2)**: ₹105 + ST per card.
- **Re-load Fee**: ₹52 + ST.
- **Replacement Card (lost/stolen) & Duplicate ATM PIN/WEBPIN**: USD 2 / GBP 1.25 / EUR 1.6 / CAD 2 / AUD 2 / JPY 160 / SAR 8 / SGD 1.65 (postage USD 20 extra abroad or ₹50 within India).
- **VISA GCAS Fee**: Lost/Stolen Report USD 35; Cash/Card Replacement USD 175; Misc enquiries USD 5.

## Usage, ATM & Load Rules
- **ATM Withdrawal Fee**: USD 1.75 / GBP 1.25 / EUR 1.50 / CAD 1.75 / AUD 2 / JPY 175 / SAR 7 / SGD 2. (Limits subject to acquirer bank daily caps.)
- **ATM Balance Enquiry Fee**: USD 0.5 / GBP 0.5 / EUR 0.5 / CAD 0.5 / AUD 0.5 / JPY 50 / SAR 2 / SGD 1.
- **Manual Cash Transaction (Branch abroad)**: USD 1.75 (or equivalent) + **2%** of withdrawal amount.
- **Chargeback Fee**: USD 2 / GBP 2 / EUR 2 / CAD 2 / AUD 2 / JPY 200 / SAR 7 / SGD 3 (refunded if complaint proved right).
- **Physical Statement**: Same as Replacement fee; e-statement free on request to prepaid@sbi.co.in.
- **Minimum Initial Load & Reload**: USD 200 / GBP 120 / EUR 150 / CAD 200 / AUD 200 / JPY 15,800 / SAR 750 / SGD 250. Maximum load per RBI/FEMA limits.
- **Expired Card Balance & Annual Deduction**: USD 5 / GBP 5 / EUR 5 / CAD 5 / AUD 5 / JPY 500 / SAR 20 / SGD 6 deducted per year (or on refund claim; forfeited if below threshold). Card left behind at other bank ATM/POS sent back: USD 15 or actuals, whichever higher.`,
  },
  {
    relPath: 'Public-Banks/Punjab-National-Bank/pnb-revised-atm-limits-2026.md',
    bankName: 'Punjab National Bank',
    productName: 'PNB Debit Card Revised Per-Day ATM Cash Withdrawal Limits (w.e.f. 01 Apr 2026)',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://pnb.bank.in/document/revised-atm-limits-2026',
    effectiveDate: '2026-04-01',
    version: 'PNB-ATM-Apr2026',
    content: `# Punjab National Bank (PNB) — Revision of Per-Day ATM Cash Withdrawal Limits (w.e.f. 01.04.2026)

## Category 1: Revised to ₹50,000/day (Existing: ₹1,00,000/day)
1. RuPay NCMC Platinum Domestic Debit Card
2. RuPay NCMC Platinum International Debit Card
3. RuPay Women Power Platinum Debit Card
4. RuPay PNB Palaash Debit Card (Recycled PVC Debit Card)
5. RuPay Business Platinum NCMC Debit Card
6. MasterCard Platinum Debit Card
7. VISA Gold Debit Card
8. PNB MasterCard Platinum Rise

## Category 2: Revised to ₹75,000/day (Existing: ₹1,50,000/day)
9. RuPay Select Debit Card
10. PNB RuPay Select Neo
11. PNB RuPay Select Excel
12. VISA Signature Debit Card
13. MasterCard Business Debit Card

## Unchanged Channels & Controls
- **Other Debit Card Variants**: ATM cash withdrawal limits remain unchanged.
- **POS, E-Commerce & Contactless Limits**: **No change** in POS, E-Commerce, and Contactless transaction limits.
- **Customisation**: Cardholders can set/reset ATM cash withdrawal limits within the revised ceiling via PNB Internet Banking, Mobile Banking (PNBOne), IVR, or WhatsApp Banking.`,
  },
  {
    relPath: 'Public-Banks/Punjab-National-Bank/pnb-rise-saving-scheme-debit-card.md',
    bankName: 'Punjab National Bank',
    productName: 'PNB RISE Saving Scheme & Master Rise Platinum Debit Card Features',
    docType: 'tnc',
    sourceUrl: 'https://pnb.bank.in/rise-saving-scheme',
    effectiveDate: '2026-01-01',
    version: 'PNB-RISE-2026',
    content: `# Punjab National Bank — PNB RISE Saving Scheme & Master Rise Platinum Debit Card

## Account & Card Fee Waiver Rules
- **Eligibility**: Individuals aged **18 to 28 years**. Minimum Average Balance (MAB): **Zero**; Customized Account Number available on request.
- **Debit Card**: Free issuance of **Master Rise Platinum Debit Card**.
- **AMC Waiver Condition**: Annual Maintenance Charge (standard ₹375 + GST) is **waived** if **₹50,000** is spent via e-Comm/POS in the last calendar year OR if Yearly Average Balance (average of last 12 months) of **₹10,000** is maintained.

## Transaction Limits
- **POS / eCom Combined Limit**: **₹3,00,000 per day**.
- **Contactless Limit**: **₹5,000 per day**.
- **ATM Cash Withdrawal Limit**: Product brochure specifies ₹1,00,000 per day, subsequently revised w.e.f. **01.04.2026** to **₹50,000 per day** per PNB ATM limit circular.

## Linked Lifestyle Perks, Loyalty & Banking Benefits
- **Subscriptions & Offers**: 3 months OTT Play (Sony, Zee5, Fancode), Upgrad career counselling (worth ₹999), 3 months JioSaavn, Zomato Gold 3 months, District by Zomato BOGO up to ₹200 off, EazyDiner Prime 1 month (worth ₹245), McDonald's ₹100 off, Cult Live 1 month, Muscleblaze Premium 12 months, Lenskart Gold Max 12 months (worth ₹800), Myntra ₹400 off, Fastrack Tees 60% off, Flying Machine ₹500 off, Paytm Bus ₹300 off.
- **Loyalty Rewardz & Milestones**: Birthday Bonus 1,000 reward points (₹250 voucher); Milestone I ₹250 voucher on ₹2,50,000 annual spend; Milestone II ₹500 voucher on >₹4,00,000 annual spend.
- **Banking Concessions**: Demat AMC waived up to ₹4.00 Lakh holding; Unlimited free Cheque Book, NEFT/RTGS (online), Demand Draft; NIL SMS alerts; NIL upfront/documentation charges on PNB Saraswati & PNB Pratibha education loans.`,
  },
  {
    relPath: 'Public-Banks/Canara-Bank/canara-bank-debit-card-variants-limits-comparison.md',
    bankName: 'Canara Bank',
    productName: 'Canara Bank Debit Card Variants, Daily Limits and Features Comparison',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://www.canarabank.bank.in/debit-cards',
    effectiveDate: '2026-01-01',
    version: 'CANARA-Variants-2026',
    content: `# Canara Bank — Debit Card Variants, Revised Daily Limits & Features Comparison
Note: All charges below exclude 18% GST. Default RBI security enables Domestic ATM & POS only; online/international/contactless must be enabled via NetBanking/Mobile/ATM/Branch.

## Revised Daily Transaction Limits
- **Classic / Standard Debit Card** (RuPay Classic, MasterCard Standard, VISA Classic): ATM Cash **₹75,000/day** (raised from ₹40,000); POS / E-Com **₹2,00,000/day** (raised from ₹1,00,000); NFC Contactless **₹25,000/day** (up to ₹5,000/txn, max 5 txns/day).
- **Platinum / Select / World / Business Debit Cards** (RuPay Platinum, MasterCard Platinum, VISA Platinum, RuPay Select, MasterCard World, MasterCard Business): ATM Cash **₹1,00,000/day** (raised from ₹50,000); POS / E-Com **₹5,00,000/day** (raised from ₹2,00,000); NFC Contactless **₹25,000/day** (up to ₹5,000/txn, max 5 txns/day).

## Variant-Wise Fees, Lounge, Rewards & Insurance (excl. 18% GST)
1. **Classic / Standard**: Enrolment NIL | Annual Fee **₹200** | Hotlist/Duplicate/Replacement **₹150** | Inactivity Fee NIL | Lounge: Not Available | Rewards: Not Applicable | Insurance: Not Available.
2. **Platinum**: Enrolment NIL | Annual Fee **₹500** | Replacement **₹150** | Domestic Lounge: RuPay **1/year**, MasterCard **2/quarter** (Self) | International Lounge: RuPay **1/year** (Self) | Rewards: **1 pt per ₹200** POS/E-Com (₹0.25 value) | Insurance: NPCI PAI RuPay **₹2 Lakh** + Air Accident **₹8L Self / ₹4L Spouse** + Non-Air **₹4L Self / ₹2L Spouse** + Baggage/Purchase Protection up to **₹50,000**.
3. **Select / World** (RuPay Select, MasterCard World): Enrolment NIL | Annual Fee **₹1,000** | Replacement **₹150** | Domestic Lounge: RuPay **1/quarter**, MasterCard **2 Self + 1 Guest/quarter** | International Lounge: RuPay **2/year**, MasterCard **2 Self + 2 Guest/year** | Rewards: **1 pt per ₹200** POS/E-Com | Insurance: NPCI PAI RuPay **₹10 Lakh** + Air Accident **₹8L/₹4L** + Non-Air **₹4L/₹2L** + Baggage/Purchase **₹50,000** + RuPay 24x7 Concierge.
4. **Business** (MasterCard Business): Enrolment NIL | Annual Fee **₹500** | Replacement **₹150** | Lounge/Rewards: Not Applicable | Air Accident **₹8L/₹4L** + Non-Air **₹4L/₹2L**.
- **Green PIN**: First Time **Free**; 2nd time onwards **₹50 + GST** per iteration. Rewards redeemable via www.canararewardz.com or Canara ai1 app (12-month expiry).`,
  },
  {
    relPath: 'Public-Banks/Canara-Bank/canara-bank-debit-card-issuance-policy-and-user-guide.md',
    bankName: 'Canara Bank',
    productName: 'Canara Bank Debit Card Issuance Policy and User Guide',
    docType: 'tnc',
    sourceUrl: 'https://www.canarabank.bank.in/documents/d/guest/debit-card-policy-2025_26',
    effectiveDate: '2026-01-01',
    version: 'CANARA-Policy-14p',
    content: `# Canara Bank — Debit Card Issuance Policy & Appendix-1 User Guide

## Variants & Eligibility
- **Variants**: Personalised Debit Card, Non-Personalised (Insta) Debit Card, Canara Campus Debit Card, Canara Kisan Debit Card (KCC borrowers), Platinum / Select / World Debit Cards, Canara RuPay Junior Debit Card (minors aged **10+ years**), Canara Virtual Debit Card, Canara NCMC Card.
- **Eligible**: Savings Bank, Current Account, Overdraft accounts, Individual/Sole Proprietor, Joint ('severally'), Minor students aged 10+ yrs, NRI, PMJDY OD accounts.
- **Ineligible**: Jointly operated accounts, Minors below 10 yrs, Cash Credit/Loan accounts with inventory limits, Garnishee/attached accounts.

## Usage, Cash@POS & Acceptance Rules
- **Other Bank ATM Single Transaction Cap**: Restricted to **₹10,000 per transaction** at other banks' ATMs.
- **Cash Withdrawal at Merchant POS (Cash@POS)**: Multiples of ₹100; max **₹1,000/day** in Tier I & II cities and **₹2,000/day** in Tier III–VI centres. Fee: **1% of transaction amount + applicable taxes**.
- **Global & RuPay International**: Global usage disabled by default. Under RBI guidelines, Global cards cannot conduct forex transactions in Nepal and Bhutan; RuPay Domestic cards are accepted at NETS Singapore (POS), BC Card South Korea, Mercury UAE, RMA Bhutan, and NSBL Nepal.
- **Contactless AFA Relaxation**: Up to **₹5,000** per occasion without PIN/OTP per RBI master directions.
- **Disputes & Lost Card**: Report disputed ATM/POS txns within **5 days**. Hotlist 24x7 via Mobile Banking, NetBanking, or Toll-Free **1800 1030** (+91-80-22064232 / 68212121 from abroad).`,
  },
  {
    relPath: 'Public-Banks/Union-Bank-of-India/union-bank-service-charges-oct-2026.md',
    bankName: 'Union Bank of India',
    productName: 'Union Bank of India Revised Inland Service Charges & Debit Card Schedule (w.e.f. 20 Oct 2026)',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://www.unionbankofindia.bank.in/en/common/service-charges',
    effectiveDate: '2026-10-20',
    version: 'UBI-SOC-Oct2026',
    content: `# Union Bank of India — Service Charges on Inland Services & Debit Cards (w.e.f. 20.10.2026)

## Section V: Debit Card, ATM & POS Transaction Charges (w.e.f. 20.10.2026)
- **Debit Card Issuance (1st Year)**: **NIL** for all variants.
- **Debit Card Annual Maintenance Charges (AMC)** *(Basic + 18% GST = Total)*:
  - **Classic**: ₹250 + ₹45 GST = **₹295**
  - **Platinum**: ₹350 + ₹63 GST = **₹413**
  - **Signature / Business / RuPay Select**: ₹600 + ₹108 GST = **₹708**
  - **Elite Metal**: ₹1,000 + ₹180 GST = **₹1,180**
  - **HNI Emperio**: ₹1,500 + ₹270 GST = **₹1,770**
- **Card Reissuance (loss/damage)**: ₹200 + ₹36 GST = **₹236** per instance.
- **Card PIN Dispatched to Branch**: ₹50 + ₹9 GST = **₹59** per instance.
- **ATM Transaction Free Monthly Limits** (inclusive of financial + non-financial): **5 free** at Union Bank ATMs; **3 free** at Other Bank ATMs (Metro); **5 free** at Other Bank ATMs (Non-Metro).
- **ATM Charges Beyond Free Limit**: Non-financial ₹9 + ₹1.62 GST = **₹10.62**; Financial ₹23 + ₹4.14 GST = **₹27.14**.
- **PoS-Cash Withdrawal (beyond free)**: ₹1 + ₹0.18 GST = **₹1.18** per txn.
- **International Debit Card Transactions**:
  - ATM Balance Inquiry: ₹35 + ₹6.30 GST = **₹41.30**
  - ATM Cash Withdrawal: ₹125 + ₹22.50 GST = **₹147.50**
  - POS / eCom Forex Markup: **3.0% of transaction amount** (+ 18% GST on the fee).

## Related Inland Banking Charges (w.e.f. 20.10.2026)
- **ATM Card / Kit Returned by Courier / Unclaimed**: ₹50 + GST = ₹58 (Jan Dhan: NIL).
- **NEFT / IMPS (Online via IB/MB)**: **NIL** for Savings accounts.
- **SB Cash Withdrawal Beyond Free Limit** (5/mo up to ₹25k AQB; 8/mo ₹25k-50k; 12/mo ₹50k-1L; unlimited >₹1L): ₹50 + GST = ₹59/txn.
- **Min Balance Non-Maintenance (Quarterly AQB shortfall)**: SB General/Pensions/Senior Citizen NIL; SB-Premium ₹150+GST; SB-HNI ₹500+GST; SB-HNI Prime ₹2,000+GST.
- **SMS Banking**: Domestic ₹0.25+GST (₹0.30/SMS); International ₹1.20+GST (₹1.42/SMS), billed quarterly.
- **Account Closure within 12 Months**: SB with cheque ₹500+GST (₹590); without cheque ₹300+GST (₹354).`,
  },
  {
    relPath: 'Public-Banks/Union-Bank-of-India/union-bank-debit-card-charges-jun-2025-historical.md',
    bankName: 'Union Bank of India',
    productName: 'Union Bank of India Pre-Revision Debit Card Charges (w.e.f. 15 Jun 2025 Historical Reference)',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://www.unionbankofindia.bank.in/en/common/service-charges#june-2025',
    effectiveDate: '2025-06-15',
    version: 'UBI-Jun2025-Hist',
    content: `# Union Bank of India — Pre-Revision Debit Card Service Charges (w.e.f. 15.06.2025; Superseded w.e.f. 20.10.2026)
Note: This schedule reflects charges in effect from 15.06.2025 prior to the 20.10.2026 revision. Always check the 20.10.2026 schedule for current fees.

- **1st Year Usage**: NIL.
- **Annual Maintenance Charges (Pre-Oct 2026, excl. GST)**: Classic ₹200 | Platinum ₹300 | Visa Signature / Visa Business Platinum / RuPay Select ₹400 | RuPay Elite Metal ₹600 | RuPay HNI Emperio Metal ₹1,299 (charged after 1 year & 30 days from issuance).
- **Card Reissuance (loss/damage)**: ₹100 + GST | **Physical PIN to branch**: ₹50 + GST.
- **Own Bank ATM Free Monthly Txns**: **5 free** for Classic & Platinum; **20 free** for VISA Signature & RuPay Select. Beyond free (w.e.f. 15.06.2025): Financial ₹23 + GST; Non-financial ₹9 + GST.
- **Other Bank ATM Free Monthly Txns**: 3 Metro / 5 Non-Metro. Beyond free: Financial ₹23 + GST; Non-financial ₹9 + GST.
- **International (Pre-Oct 2026)**: Financial ₹125 + GST; Non-financial ₹35 + GST; Currency conversion markup **2.50%** (later revised to 3.0% w.e.f. 20.10.2026).`,
  },
  {
    relPath: 'Public-Banks/Indian-Bank/indian-bank-debit-card-charges-apr-2026.md',
    bankName: 'Indian Bank',
    productName: 'Indian Bank Revised Service Charges on Debit Cards (w.e.f. 20 Apr 2026)',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://indianbank.bank.in/en/debit-cards#charges-apr2026',
    effectiveDate: '2026-04-20',
    version: 'IB-Debit-Apr2026',
    content: `# Indian Bank — Revised Service Charges on Debit Cards (w.e.f. 20.04.2026)
Note: All charges listed below exclude GST.

## 1. Membership / Issuance Fee (excl. GST)
- **Classic (RuPay, VISA)**: **₹150**
- **RuPay Platinum (Domestic & International), VISA Gold/Platinum, International Master Cards**: **₹300**
- **Master MyDesign Customised Image Card**: **₹300**
- **RuPay Select Debit Card**: **₹499**

## 2. Annual Maintenance Charges (AMC, excl. GST)
- **1st Year AMC**: **Free** for all variants.
- **2nd Year Onwards**:
  - **Senior Citizen / SHG / RuPay KCC / RuPay PMJDY Cards**: **Free**
  - **Classic RuPay (other than PMJDY), RuPay IBDigi, Domestic Master (incl. ePurse) & Visa Classic**: **₹200**
  - **RuPay Platinum (Domestic & International), International Master Card & Visa (Gold & Platinum)**: **₹325**
  - **RuPay Debit Select Card**: **₹699**

## 3. ATM Usage Charge Note
- **5 ATM transactions per month** in Indian Bank ATMs are **free**. Beyond free transactions: **₹17 + GST** per transaction.`,
  },
  {
    relPath: 'Public-Banks/Bank-of-India/boi-debit-cards-faqs.md',
    bankName: 'Bank of India',
    productName: 'Bank of India Debit Cards FAQs, Variants and Limits',
    docType: 'tnc',
    sourceUrl: 'https://bankofindia.bank.in/debit-card/faqs',
    effectiveDate: '2025-02-01',
    version: 'BOI-FAQ-2025',
    content: `# Bank of India (BOI) — Official Debit Cards FAQs

## Issuance, Platforms & Eligibility
- **Forms**: Personalized Card (cardholder name printed, PIN sent to communication address) & Non-Personalized Card (activated same day or next working day).
- **Platforms**: MasterCard, VISA, and RuPay.
- **Eligibility**: Individual / Self-Operated Savings, Current, Overdraft accounts; Joint accounts ('either or survivor' / 'anyone or survivor').

## Debit Card Variants & Key Limits
- **VISA Debit Card / Master Debit Card**: Valid Domestic.
- **Master Platinum Debit Card**: Valid Domestic & International; Daily ATM Cash limit **₹50,000**, Daily POS limit **₹1,00,000**.
- **VISA Platinum Privilege Debit Card**: Valid Domestic & International; Daily ATM Cash **₹50,000**, Daily POS **₹1,00,000**; includes Photo & Signature (acts as ID card).
- **Bingo Card**: Exclusively for students with OD option up to **₹2,500**.
- **Pension Aadhaar Card**: Exclusively for pensioners with photo, signature, blood group, and OD equivalent to 1 month's pension.
- **SME Card / Star Vidya Card / RuPay Kisan Card / DhanAadhaar Card / RuPay Debit (India, Nepal, Bhutan)**.

## Blocked PIN, Hotlisting & Contact Channels
- Blocked after 3 incorrect PIN attempts (auto-unblocks next day, or unblock via BOI Internet Banking / Branch).
- **24x7 Hotlist / Block**: Toll-free **1800 425 1112** / **022-40429123**, email PSS.Hotcard@fisglobal.com or ECPSS_BOI_Helpdesk@fnis.com, or via BOI Internet Banking. Queries: HeadOffice.CPDdebitcard@bankofindia.co.in.`,
  },
  {
    relPath: 'Public-Banks/Bank-of-India/boi-annexure-vii-digital-banking-charges-2025.md',
    bankName: 'Bank of India',
    productName: 'Bank of India Annexure VII Digital Banking Products Schedule of Charges (w.e.f. 01 Feb 2025)',
    docType: 'schedule_of_charges',
    sourceUrl: 'https://bankofindia.bank.in/service-charges/digital-banking-products',
    effectiveDate: '2025-02-01',
    version: 'BOI-Annex7-Feb2025',
    content: `# Bank of India — Annexure VII: Digital Banking Products Service Charges (w.e.f. 01.02.2025)
Note: All charges below exclude applicable GST.

## Debit Card Issuance, Replacement & AMC Charges (All Contactless, excl. GST)
- **Classic / NCMC Debit**: Issuance **₹250** | Replacement **₹250** | AMC **₹250** (NCMC upgrade ₹125).
- **Platinum Debit**: Issuance **₹300** | Replacement **₹300** | AMC **₹300**.
- **RuPay Select / Business Debit / Visa Signature / Master World**: Issuance **₹800** | Replacement **₹800** | AMC **₹800**.
- **Visa Bingo**: Issuance **₹200** | Replacement **₹200** | AMC **₹200**.
- **Prepaid (Reloadable)**: Issuance **₹100** | Replacement **₹100** | AMC **₹100**.
- **Travel Card**: 1% of loaded amount (Min **₹150**). | **Gift Card**: ₹50 issuance / ₹150 AMC.
- **Digital Debit Card / Kalaginar Magalir Urimai Thittam (KMUT) / PMJDY BSBDA**: Issuance **Free**, AMC **Free**.
- **Green PIN**: **Free** | **Re-pin**: **₹50** | **Fuel / IRCTC Surcharge**: **NIL** | **Returned by courier**: ₹50.

## ATM & International Debit Card Charges
- **SB Accounts Free ATM Txns/Month**: **10 free** at BOI ATM (Metro & non-Metro); **3 free** at Other Bank ATM (6 Metro); **5 free** at Other Bank ATM (Other centres). BSBD/Jan Dhan: 10 BOI + 5 Other Bank free, NIL own-ATM non-fin.
- **Beyond Free Limit**: BOI ATM **₹10** financial / **NIL** non-fin; Other Bank ATM **₹21** financial / **₹8** non-fin. Insufficient fund decline at other bank ATM: **₹20**.
- **International Usage**: Cash withdrawal **₹125 + 2% currency conversion**; Balance enquiry **₹25**; International POS / e-Commerce forex markup **3%**.

## BOI Credit Card Schedule of Charges (Annexure VII)
- **VISA Credit Cards** (Issuance ₹0): Gold Intl **₹300** AMC (Add-on ₹300); Platinum Intl **₹500** (Add-on ₹300); VISA Signature **₹800** (Add-on ₹600). Replacement ₹300.
- **MasterCard Credit Cards** (Issuance ₹0): India Card **₹0** AMC; Platinum Intl **₹800** (Add-on ₹600).
- **RuPay Credit Cards** (Issuance ₹0): Platinum Intl **₹0** Principal (Add-on ₹200); SwaDhan Platinum **₹0**; Merchant Credit Card **₹0**; RuPay Select **₹800** (Add-on ₹600); Bharat **₹400** (Add-on ₹300); MSME **₹500** (Add-on ₹500).
- **Interest-Free Period**: 21–51 days (Nil on cash advance). **Revolving Finance**: Secured (SwaDhan) **1.20% p.m. (15.40% p.a.)**, default **1.70% p.m. (22.45% p.a.)**; Unsecured **2.00% p.m. (24% p.a.)**, default **3.00% p.m. (36% p.a.)**.
- **Cash Advance Fee**: BOI ATM **2%** (min ₹50); Other ATM **2.5%** (min ₹75); Overseas **2.5%** (min ₹125) + 2% FX. Fuel/Railway surcharge: 1.00% or acquirer actuals; Over-limit: 2% (min ₹250); FX markup: **3%** (excl. INR).`,
  },
];

const PUBLIC_CARD_PRODUCTS: Record<string, any>[] = [
  // Update existing SBI Debit Card & add SBI FTC
  {
    bank_name: 'State Bank of India',
    product_name: 'SBI VISA / Mastercard Platinum & Global Debit Card',
    category: 'debit_card',
    sub_category: 'Global & Everyday',
    annual_fee: 175,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      '10 free cash txns/month at SBI ATMs + 5 free (fin/non-fin) at Other Bank ATMs w.e.f. 01.01.2025',
      'Salary Package, Shaurya & SBI RISHTEY accounts get Unlimited FREE ATMs across all banks',
      'Unlimited FREE cardless withdrawals via YONO CASH, QR CASH & UPI CASH at SBI ATMs',
      'Beyond free limit: ₹15+GST at SBI ATM, ₹21+GST financial / ₹10+GST non-fin at Other Bank ATMs',
    ],
    fee_details: {
      atm_free_limit: '10/mo SBI ATM + 5/mo Other Bank ATM (w.e.f. 01.01.2025)',
      beyond_free_charge: '₹15+GST SBI ATM | ₹21+GST Other ATM (Fin) | ₹10+GST (Non-Fin)',
      yono_cash: 'Unlimited FREE at SBI ATMs (not counted in monthly limit)',
    },
    is_active: true,
  },
  {
    bank_name: 'State Bank of India',
    product_name: 'SBI Foreign Travel Card (FTC) Multi-Currency Prepaid',
    category: 'debit_card',
    sub_category: 'Travel & Forex',
    annual_fee: 105,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 0,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      '8 currencies supported: USD, GBP, EURO, CAD, AUD, JPY, SAR, SGD',
      'Issuance Fee ₹105 + ST | Re-load Fee ₹52 + ST | Add-on Cards max 2 (₹105+ST each)',
      'ATM withdrawal USD 1.75 / GBP 1.25 / EUR 1.50; Min load/reload USD 200',
    ],
    fee_details: {
      issuance_fee: '₹105 + ST (each currency)',
      reload_fee: '₹52 + ST',
      atm_withdrawal_abroad: 'USD 1.75 / GBP 1.25 / EUR 1.50 / CAD 1.75 / AUD 2',
      daily_atm_limit: 'Acquirer Bank Limit',
    },
    is_active: true,
  },

  // Punjab National Bank
  {
    bank_name: 'Punjab National Bank',
    product_name: 'PNB RuPay Classic / NCMC Contactless Debit Card',
    category: 'debit_card',
    sub_category: 'Everyday Banking',
    annual_fee: 150,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'NIL Primary Card Issuance Fee | ₹150 + GST Annual Maintenance Charge',
      'Daily ATM Cash Limit: ₹25,000 | Daily POS / eCom Combined Limit: ₹60,000',
      'Supports NCMC offline transit payments (DMRC/metro) & ₹5,000 tap-to-pay',
    ],
    fee_details: {
      issuance_fee: 'NIL',
      annual_fee_detail: '₹150 + taxes',
      daily_atm_limit: '₹25,000',
      daily_pos_limit: '₹60,000 (POS + E-Com combined)',
    },
    is_active: true,
  },
  {
    bank_name: 'Punjab National Bank',
    product_name: 'PNB RuPay Platinum / NCMC Debit Card',
    category: 'debit_card',
    sub_category: 'Rewards & Protection',
    annual_fee: 250,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Issuance ₹250 + taxes | AMC ₹250 + taxes',
      'Daily ATM Limit: ₹50,000 (revised w.e.f. 01.04.2026) | Daily POS / eCom Limit: ₹3,00,000',
      'NPCI Personal Accident Insurance cover up to ₹2,00,000 (1 POS/E-Com txn in 30 days)',
    ],
    fee_details: {
      issuance_fee: '₹250 + taxes',
      annual_fee_detail: '₹250 + taxes',
      daily_atm_limit: '₹50,000 (w.e.f. 01.04.2026)',
      daily_pos_limit: '₹3,00,000 (POS + E-Com combined)',
    },
    is_active: true,
  },
  {
    bank_name: 'Punjab National Bank',
    product_name: 'PNB MasterCard Platinum Rise Debit Card',
    category: 'debit_card',
    sub_category: 'Youth & Lifestyle',
    annual_fee: 375,
    fee_waiver_spend_annual: 50000,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Designed for PNB RISE Saving Scheme (18-28 yrs, Zero MAB) — Free issuance under RISE',
      'AMC waived on ₹50,000 annual POS/E-Com spend OR ₹10,000 yearly average balance',
      'Daily ATM Limit: ₹50,000 (w.e.f. 01.04.2026) | Daily POS / eCom: ₹3,00,000',
      'OTT Play, JioSaavn, Zomato Gold, Lenskart Gold Max & ₹250-₹500 spend milestones',
    ],
    fee_details: {
      annual_fee_detail: '₹375 + GST (Waived on ₹50,000 spend or ₹10,000 yearly avg bal)',
      daily_atm_limit: '₹50,000 (w.e.f. 01.04.2026)',
      daily_pos_limit: '₹3,00,000 (POS + E-Com combined)',
    },
    is_active: true,
  },
  {
    bank_name: 'Punjab National Bank',
    product_name: 'PNB RuPay Select / Select Neo & Excel Debit Card',
    category: 'debit_card',
    sub_category: 'Travel & Wellness',
    annual_fee: 500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Issuance ₹500 + GST | AMC ₹500-₹750 + GST (Select Wellness ₹750; Select Neo ₹500; Excel ₹650)',
      'Daily ATM Limit: ₹75,000 (revised w.e.f. 01.04.2026) | Daily POS / eCom Limit: ₹5,00,000',
      '1 Domestic Lounge visit/quarter + ₹10 Lakh Personal Accident Insurance',
    ],
    fee_details: {
      issuance_fee: '₹500 + GST',
      annual_fee_detail: '₹500 to ₹750 + GST (Neo ₹500, Excel ₹650, Wellness ₹750)',
      daily_atm_limit: '₹75,000 (w.e.f. 01.04.2026)',
      daily_pos_limit: '₹5,00,000 (POS + E-Com combined)',
    },
    is_active: true,
  },
  {
    bank_name: 'Punjab National Bank',
    product_name: 'PNB MasterCard World Grand Debit Card',
    category: 'debit_card',
    sub_category: 'HNI & Luxury',
    annual_fee: 3000,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 2,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Requires ₹5,00,000 Monthly Average Balance | Issuance ₹2,500 + GST | AMC ₹3,000 + GST',
      'Daily ATM Limit: ₹1,50,000 | Daily POS / eCom Limit: ₹5,00,000',
      'Complimentary Domestic Lounge: 2 visits/quarter (1 Cardholder + 1 Guest)',
    ],
    fee_details: {
      issuance_fee: '₹2,500 + GST',
      annual_fee_detail: '₹3,000 + GST',
      daily_atm_limit: '₹1,50,000',
      daily_pos_limit: '₹5,00,000 (POS + E-Com combined)',
    },
    is_active: true,
  },

  // Bank of Baroda
  {
    bank_name: 'Bank of Baroda',
    product_name: 'Bank of Baroda RuPay Classic Debit Card',
    category: 'debit_card',
    sub_category: 'Everyday Banking',
    annual_fee: 200,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Issuance Fee ₹100 + taxes | First year annual fee FREE, ₹200 + taxes from 2nd year',
      'Daily ATM Cash Limit: ₹25,000 | Daily POS Spend Limit: ₹50,000',
      'Accepted at 6,900+ BoB ATMs and 1,18,000+ NFS ATMs across India',
    ],
    fee_details: {
      issuance_fee: '₹100 + taxes',
      annual_fee_detail: 'Free 1st year; ₹200 + taxes from 2nd year',
      daily_atm_limit: '₹25,000',
      daily_pos_limit: '₹50,000',
    },
    is_active: true,
  },
  {
    bank_name: 'Bank of Baroda',
    product_name: 'Bank of Baroda VISA / RuPay Platinum Debit Card',
    category: 'debit_card',
    sub_category: 'Rewards & Protection',
    annual_fee: null,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Daily ATM Cash Withdrawal Limit: ₹50,000 across VISA, MasterCard & RuPay Platinum variants',
      'Daily POS/E-Com Limit: ₹2,00,000 (VISA Platinum) / ₹1,00,000 (RuPay & MasterCard Platinum)',
      'RuPay Platinum includes up to ₹2 Lakh PAI cover; MasterCard Platinum includes Domestic Lounge access',
    ],
    fee_details: {
      daily_atm_limit: '₹50,000',
      daily_pos_limit: '₹2,00,000 (VISA) / ₹1,00,000 (RuPay & MasterCard)',
    },
    is_active: true,
  },
  {
    bank_name: 'Bank of Baroda',
    product_name: 'Bank of Baroda RuPay Select Bhoomi Debit Card',
    category: 'debit_card',
    sub_category: 'Travel & Eco-Friendly',
    annual_fee: null,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 2,
    min_income_annual: null,
    key_features: [
      'Eco-conscious RuPay Select variant with Domestic & International airport lounge access',
      'Daily ATM Cash Withdrawal Limit: ₹1,50,000 | Daily POS/E-Com Limit: ₹5,00,000',
      'Personal Accident & Permanent Total Disability Insurance cover of ₹10 Lakh',
    ],
    fee_details: {
      daily_atm_limit: '₹1,50,000',
      daily_pos_limit: '₹5,00,000',
      insurance_cover: '₹10 Lakh PAI (Accidental Death / PTD)',
    },
    is_active: true,
  },
  {
    bank_name: 'Bank of Baroda',
    product_name: 'Bank of Baroda MasterCard World & bob World Yoddha Debit Card',
    category: 'debit_card',
    sub_category: 'HNI & Defence',
    annual_fee: 0,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 2,
    lounge_access_international_per_year: 2,
    min_income_annual: null,
    key_features: [
      'MasterCard World: ₹5,00,000 daily ATM cash & ₹5,00,000 POS/E-Com limit + Domestic lounges',
      'bob World Yoddha (Defence): NIL issuance & annual fee, Unlimited free ATM usage, Domestic/Railway/Intl lounges & ₹10 Lakh PAI cover',
      'VISA Vyapaar (Business): ₹2,00,000 ATM cash, ₹5,00,000 POS, ₹3,00,000 cash deposit/day',
    ],
    fee_details: {
      annual_fee_detail: 'NIL on bob World Yoddha & Agniveer; see tariff for MasterCard World',
      daily_atm_limit: '₹5,00,000 (MasterCard World) / Unlimited free ATM txns (Yoddha)',
      daily_pos_limit: '₹5,00,000',
    },
    is_active: true,
  },

  // Canara Bank
  {
    bank_name: 'Canara Bank',
    product_name: 'Canara Bank Classic / Standard Debit Card',
    category: 'debit_card',
    sub_category: 'Everyday Banking',
    annual_fee: 200,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Available on RuPay Classic, MasterCard Standard & VISA Classic | Enrolment Fee NIL',
      'Annual Fee ₹200 + 18% GST | Replacement / Duplicate Fee ₹150 + GST | Inactivity NIL',
      'Revised Daily Limits: ATM Cash ₹75,000 | POS/E-Com ₹2,00,000 | NFC Contactless ₹25,000',
    ],
    fee_details: {
      annual_fee_detail: '₹200 + 18% GST | Replacement ₹150 + GST',
      daily_atm_limit: '₹75,000',
      daily_pos_limit: '₹2,00,000 (NFC ₹25,000/day)',
    },
    is_active: true,
  },
  {
    bank_name: 'Canara Bank',
    product_name: 'Canara Bank Platinum Debit Card',
    category: 'debit_card',
    sub_category: 'Rewards & Protection',
    annual_fee: 500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 2,
    lounge_access_international_per_year: 1,
    min_income_annual: null,
    reward_rate_percentage: 0.13,
    key_features: [
      'Available on RuPay, MasterCard & VISA Platinum | Annual Fee ₹500 + 18% GST | Enrolment NIL',
      'Revised Daily Limits: ATM Cash ₹1,00,000 | POS/E-Com ₹5,00,000 | NFC ₹25,000',
      'Lounge: MasterCard 2/qtr Domestic; RuPay 1/yr Domestic & 1/yr Intl; 1 pt (₹0.25) per ₹200 POS spend',
      'Insurance: PAI RuPay ₹2L + Air Accident ₹8L/₹4L + Non-Air ₹4L/₹2L + Baggage/Purchase ₹50,000',
    ],
    fee_details: {
      annual_fee_detail: '₹500 + 18% GST | Replacement ₹150 + GST',
      daily_atm_limit: '₹1,00,000',
      daily_pos_limit: '₹5,00,000',
    },
    is_active: true,
  },
  {
    bank_name: 'Canara Bank',
    product_name: 'Canara Bank Select / World Debit Card',
    category: 'debit_card',
    sub_category: 'Travel & Premium',
    annual_fee: 1000,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 2,
    lounge_access_international_per_year: 2,
    min_income_annual: null,
    reward_rate_percentage: 0.13,
    key_features: [
      'RuPay Select & MasterCard World | Enrolment NIL | Annual Fee ₹1,000 + 18% GST',
      'Revised Daily Limits: ATM Cash ₹1,00,000 | POS/E-Com ₹5,00,000 | NFC ₹25,000',
      'Domestic Lounge: RuPay 1/qtr Self, MasterCard 2 Self + 1 Guest/qtr; Intl Lounge: RuPay 2/yr, MasterCard 2 Self + 2 Guest/yr',
      'Insurance: NPCI PAI ₹10L (RuPay Select) + Air ₹8L/₹4L + Non-Air ₹4L/₹2L + Concierge 24x7',
    ],
    fee_details: {
      annual_fee_detail: '₹1,000 + 18% GST | Replacement ₹150 + GST',
      daily_atm_limit: '₹1,00,000',
      daily_pos_limit: '₹5,00,000',
    },
    is_active: true,
  },

  // Union Bank of India
  {
    bank_name: 'Union Bank of India',
    product_name: 'Union Bank Classic / Platinum Debit Card',
    category: 'debit_card',
    sub_category: 'Everyday Banking',
    annual_fee: 295,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      '1st Year Issuance Fee: NIL | Revised AMC (w.e.f. 20.10.2026): Classic ₹295 (₹250+GST) | Platinum ₹413 (₹350+GST)',
      '5 free txns/month at Union Bank ATMs + 3 Metro / 5 Non-Metro free at Other Bank ATMs',
      'Beyond free: Fin ₹27.14 (incl. GST), Non-fin ₹10.62 | Reissuance ₹236 | FX Markup 3.0% + 18% GST on fee',
    ],
    fee_details: {
      issuance_fee: 'NIL (1st Year)',
      annual_fee_detail: 'Classic ₹295 (₹250+GST) | Platinum ₹413 (₹350+GST) w.e.f. 20.10.2026',
      forex_markup: '3.0% (+18% GST on fee)',
    },
    is_active: true,
  },
  {
    bank_name: 'Union Bank of India',
    product_name: 'Union Bank Signature / Business / RuPay Select Debit Card',
    category: 'debit_card',
    sub_category: 'Travel & Business',
    annual_fee: 708,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      '1st Year Issuance: NIL | Revised AMC (w.e.f. 20.10.2026): ₹708 (₹600 + ₹108 GST); pre-Oct 2026 was ₹400 + GST',
      'International ATM Cash: ₹147.50 (incl. GST) | Balance Inquiry: ₹41.30 | POS/eCom FX: 3.0% + GST on fee',
      'Reissuance upon loss/damage: ₹236 (incl. GST); Physical PIN at branch: ₹59',
    ],
    fee_details: {
      issuance_fee: 'NIL (1st Year)',
      annual_fee_detail: '₹708 incl. GST (₹600+GST w.e.f. 20.10.2026)',
      forex_markup: '3.0% (+18% GST on fee)',
    },
    is_active: true,
  },
  {
    bank_name: 'Union Bank of India',
    product_name: 'Union Bank Elite Metal & HNI Emperio Debit Card',
    category: 'debit_card',
    sub_category: 'HNI & Metal',
    annual_fee: 1180,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 2,
    lounge_access_international_per_year: 2,
    min_income_annual: null,
    key_features: [
      '1st Year Issuance: NIL | Revised AMC (w.e.f. 20.10.2026): Elite Metal ₹1,180 (₹1,000+GST); HNI Emperio ₹1,770 (₹1,500+GST)',
      'International ATM withdrawal ₹147.50 | POS/eCom Forex Markup 3.0% (+18% GST on fee)',
      'Premium metal HNI suite replacing earlier ₹600 / ₹1,299 + GST pre-revision slabs',
    ],
    fee_details: {
      issuance_fee: 'NIL (1st Year)',
      annual_fee_detail: 'Elite Metal ₹1,180 incl. GST | HNI Emperio ₹1,770 incl. GST (w.e.f. 20.10.2026)',
      forex_markup: '3.0% (+18% GST on fee)',
    },
    is_active: true,
  },

  // Indian Bank
  {
    bank_name: 'Indian Bank',
    product_name: 'Indian Bank Classic / IB DIGI Debit Card',
    category: 'debit_card',
    sub_category: 'Everyday Banking',
    annual_fee: 200,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Membership Fee ₹150 + GST | 1st Year AMC FREE | 2nd Year onwards ₹200 + GST (w.e.f. 20.04.2026)',
      'Senior Citizen, SHG, RuPay KCC & RuPay PMJDY variants carry FREE AMC',
      'RuPay Classic NCMC ATM ₹25,000 / POS ₹25,000; IB DIGI ATM ₹10,000 / POS ₹10,000; Senior Citizen POS ₹50,000',
    ],
    fee_details: {
      issuance_fee: '₹150 + GST',
      annual_fee_detail: 'Free 1st year; ₹200 + GST from 2nd year (Senior/PMJDY/KCC/SHG Free)',
      daily_atm_limit: '₹25,000 (Classic NCMC/Senior) / ₹10,000 (IB DIGI)',
      daily_pos_limit: '₹25,000 (NCMC) / ₹50,000 (Senior) / ₹10,000 (IB DIGI)',
    },
    is_active: true,
  },
  {
    bank_name: 'Indian Bank',
    product_name: 'Indian Bank Platinum / MyDesign Debit Card',
    category: 'debit_card',
    sub_category: 'Rewards & Protection',
    annual_fee: 325,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Membership Fee ₹300 + GST | 1st Year AMC FREE | 2nd Year onwards ₹325 + GST (w.e.f. 20.04.2026)',
      'Daily Limits: RuPay International Platinum ₹1,00,000 ATM / ₹2,00,000 POS; Domestic Platinum ₹50,000 ATM / ₹1,00,000 POS',
      '5 free txns/month at Indian Bank ATMs; ₹17 + GST beyond free limit',
    ],
    fee_details: {
      issuance_fee: '₹300 + GST',
      annual_fee_detail: 'Free 1st year; ₹325 + GST from 2nd year',
      daily_atm_limit: '₹1,00,000 (Intl Platinum) / ₹50,000 (Dom Platinum)',
      daily_pos_limit: '₹2,00,000 (Intl Platinum) / ₹1,00,000 (Dom Platinum)',
    },
    is_active: true,
  },
  {
    bank_name: 'Indian Bank',
    product_name: 'Indian Bank RuPay Debit Select Card',
    category: 'debit_card',
    sub_category: 'Travel & Lifestyle',
    annual_fee: 699,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Membership Fee ₹499 + GST | 1st Year AMC FREE | 2nd Year onwards ₹699 + GST (w.e.f. 20.04.2026)',
      'Daily Limits: ATM ₹50,000 | POS ₹1,00,000 | Contactless Tap & Pay ₹5,000 | NCMC Transit Wallet',
      'Quarterly Gym, Golf, Health Check-up, Spa/Salon, ₹100 Cab coupon + Annual OTT (Prime/Hotstar/SonyLIV) & 1/qtr Domestic Lounge (₹5,000 prior-qtr spend) + ₹10L PAI',
    ],
    fee_details: {
      issuance_fee: '₹499 + GST',
      annual_fee_detail: 'Free 1st year; ₹699 + GST from 2nd year',
      daily_atm_limit: '₹50,000',
      daily_pos_limit: '₹1,00,000',
    },
    is_active: true,
  },

  // Bank of India (Debit Cards + Credit Cards from Annexure VII)
  {
    bank_name: 'Bank of India',
    product_name: 'Bank of India Classic / Bingo Debit Card',
    category: 'debit_card',
    sub_category: 'Everyday & Student',
    annual_fee: 250,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Issuance / Replacement / AMC: Classic & NCMC ₹250 + GST | Visa Bingo (Student OD up to ₹2,500) ₹200 + GST | PMJDY & Digital Debit Card FREE',
      '10 free/mo at BOI ATMs + 3 Metro / 5 Non-Metro free at Other Bank ATMs (excess ₹10 BOI / ₹21 other fin)',
      'Green PIN Free | Fuel & IRCTC surcharge NIL',
    ],
    fee_details: {
      issuance_fee: '₹250 + GST (Classic) | ₹200 + GST (Bingo)',
      annual_fee_detail: '₹250 + GST (Classic) | ₹200 + GST (Bingo) | Free (PMJDY/Digital)',
      forex_markup: '3.0% (POS/eCom) | ₹125 + 2% FX (Intl ATM)',
    },
    is_active: true,
  },
  {
    bank_name: 'Bank of India',
    product_name: 'Bank of India Platinum / Privilege Debit Card',
    category: 'debit_card',
    sub_category: 'Rewards & Protection',
    annual_fee: 300,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    min_income_annual: null,
    key_features: [
      'Master Platinum & VISA Platinum Privilege (with Photo+Signature ID) — Domestic & International',
      'Issuance / Replacement / AMC: ₹300 + GST | Daily ATM Limit: ₹50,000 | Daily POS Limit: ₹1,00,000',
      'Intl POS/eCom FX markup 3% | Intl ATM withdrawal ₹125 + 2% currency conversion',
    ],
    fee_details: {
      issuance_fee: '₹300 + GST',
      annual_fee_detail: '₹300 + GST',
      daily_atm_limit: '₹50,000',
      daily_pos_limit: '₹1,00,000',
      forex_markup: '3.0% (POS/eCom) | ₹125 + 2% FX (Intl ATM)',
    },
    is_active: true,
  },
  {
    bank_name: 'Bank of India',
    product_name: 'Bank of India RuPay Select / Signature / Master World Debit Card',
    category: 'debit_card',
    sub_category: 'Travel & Premium',
    annual_fee: 800,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 2,
    min_income_annual: null,
    key_features: [
      'Top-tier RuPay Select, Business Debit, Visa Signature & Master World contactless cards',
      'Issuance / Replacement / AMC: ₹800 + GST (excl. taxes)',
      '10 free/mo at BOI ATMs + 3 Metro / 5 Non-Metro free at Other Bank ATMs | Intl POS/eCom FX 3%',
    ],
    fee_details: {
      issuance_fee: '₹800 + GST',
      annual_fee_detail: '₹800 + GST',
      forex_markup: '3.0% (POS/eCom) | ₹125 + 2% FX (Intl ATM)',
    },
    is_active: true,
  },
  {
    bank_name: 'Bank of India',
    product_name: 'BOI Swadhan / Platinum & RuPay Select Credit Card',
    category: 'credit_card',
    sub_category: 'Rewards & Secured',
    annual_fee: 0,
    fee_waiver_spend_annual: null,
    interest_rate_min: 15.4,
    interest_rate_max: 24.0,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 2,
    min_income_annual: null,
    key_features: [
      'Zero Issuance Fee across all variants; Annual Fee ₹0 (India Card, SwaDhan Platinum, RuPay Platinum) | ₹300-₹800 (VISA Gold/Platinum/Signature, RuPay Select, Bharat/MSME)',
      'Secured SwaDhan APR 1.20% p.m. (15.40% p.a.); Unsecured 2.00% p.m. (24% p.a.) | 21-51 days interest-free period',
      'Forex Markup 3% (excl. INR); BOI ATM cash advance 2% (min ₹50); Fuel/Rail surcharge 1%',
    ],
    fee_details: {
      issuance_fee: '₹0',
      annual_fee_detail: '₹0 (SwaDhan / India Card / RuPay Platinum) | ₹800 (RuPay Select / VISA Signature)',
      forex_markup: '3.0%',
    },
    is_active: true,
  },
];

async function main() {
  await fixDuplicates();

  console.log('\n=== Step 2: Fetching live Public Bank official Debit Card pages ===');
  const liveDocs = await fetchLivePublicDocs();

  const allDocs: DocSeed[] = [...PDF_DOCS, ...liveDocs];

  // Pre-flight check for unique sourceUrls within this batch
  const seenUrls = new Set<string>();
  for (const d of allDocs) {
    const key = d.sourceUrl.toLowerCase().trim();
    if (seenUrls.has(key)) throw new Error(`Duplicate sourceUrl detected in seed batch: ${d.sourceUrl}`);
    seenUrls.add(key);
  }

  console.log(`\n=== Step 3: Writing ${allDocs.length} markdown files & ingesting into Supabase pgvector ===`);
  let totalChunksAdded = 0;
  let duplicatesSkipped = 0;

  for (const doc of allDocs) {
    const fullPath = path.join(KB_ROOT, doc.relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const yaml = `---\nbank: "${doc.bankName}"\nproduct: "${doc.productName}"\ndoc_type: "${doc.docType}"\nsource_url: "${doc.sourceUrl}"\neffective_date: "${doc.effectiveDate || ''}"\nversion: "${doc.version || ''}"\n---\n\n`;
    fs.writeFileSync(fullPath, yaml + doc.content, 'utf-8');

    const result = await IngestionService.ingestTextDocument({
      bankName: doc.bankName,
      productName: doc.productName,
      docType: doc.docType as any,
      sourceUrl: doc.sourceUrl,
      effectiveDate: doc.effectiveDate,
      version: doc.version,
      fileName: path.basename(doc.relPath),
      textContent: doc.content,
    });

    if (result.isDuplicate) {
      duplicatesSkipped++;
    } else {
      totalChunksAdded += result.totalChunks;
    }
    console.log(
      `${result.totalChunks > 0 ? '✅' : '⚠️'} [${doc.bankName}] ${doc.productName} -> chunks=${result.totalChunks} dup=${Boolean(result.isDuplicate)}`
    );
  }

  console.log(`\nSummary: ${allDocs.length} docs processed, ${totalChunksAdded} chunks indexed, ${duplicatesSkipped} unchanged SHA-256 duplicates skipped.`);

  console.log(`\n=== Step 4: Upserting ${PUBLIC_CARD_PRODUCTS.length} verified Public Bank cards into banking_products ===`);
  for (const card of PUBLIC_CARD_PRODUCTS) {
    const { error } = await supabase
      .from('banking_products')
      .upsert(card, { onConflict: 'bank_name,product_name' });
    if (error) {
      console.error(`❌ Failed upsert for ${card.bank_name} — ${card.product_name}:`, error.message);
    } else {
      console.log(`✅ Upserted [${card.category}] ${card.bank_name} — ${card.product_name}`);
    }
  }

  console.log('\n🎉 Deduplication + Public Bank Debit Cards & BOI Credit Card ingestion completed!');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Public debit ingestion failed:', err);
    process.exit(1);
  });
