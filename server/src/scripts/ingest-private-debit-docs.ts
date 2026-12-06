import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { supabase } from '../config/supabase.js';
import { IngestionService } from '../services/ingestion.service.js';
import { BankingDocType } from '../types/index.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const KB_ROOT = path.resolve(process.cwd(), '../BankIQ-Knowledge-Base');

interface PrivateDocSpec {
  bankName: string;
  bankFolder: string;
  subFolder: string;
  fileName: string;
  productName: string;
  docType: BankingDocType;
  sourceUrl: string;
  effectiveDate?: string;
  textContent: string;
}

function cleanHtmlBody(html: string, startRegex: RegExp, endRegex?: RegExp): string {
  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<\/(tr|p|div|li|h[1-6]|section|article)>/gi, '\n')
    .replace(/<(td|th)[^>]*>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#43;/g, '+')
    .replace(/&#8377;/g, '₹')
    .replace(/&rsquo;|&#39;/gi, "'")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

  const startIdx = plain.search(startRegex);
  let sliced = startIdx >= 0 ? plain.slice(startIdx) : plain;
  if (endRegex) {
    const endIdx = sliced.search(endRegex);
    if (endIdx > 0) sliced = sliced.slice(0, endIdx);
  }
  return sliced.trim();
}

async function fetchLiveUrlText(
  url: string,
  startRegex: RegExp,
  endRegex?: RegExp
): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const html = await res.text();
  if (/Request Rejected/i.test(html)) {
    throw new Error(`WAF rejected direct request for ${url}`);
  }
  return cleanHtmlBody(html, startRegex, endRegex);
}

const PDF_DOCS: PrivateDocSpec[] = [
  {
    bankName: 'HDFC Bank',
    bankFolder: 'HDFC',
    subFolder: 'Savings-Accounts',
    fileName: 'hdfc-debit-card-fees-and-charges.md',
    productName: 'HDFC Bank Debit Card Fees and Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.hdfcbank.com/personal/pay/cards/debit-cards',
    effectiveDate: '2026-04-04',
    textContent: `HDFC Bank Fees and Charges for Debit Card (Updated on 4th Apr'26)

Annual / Renewal Fee / Add-on Card Annual fee (joint accountholders only):
- Infiniti Debit Card**: Rs. 2,500 + applicable taxes# (Invite-only program; free for first year, annual fees levied second year onwards)
- Platinum Debit Card**: Rs. 850 + applicable taxes#
- Times Points Debit Card**: Rs. 650 + applicable taxes
- Millennia Debit Card**: Rs. 500 + applicable taxes
- Rewards Debit Card**: Rs. 500 + applicable taxes
- Business Debit Card**: Rs. 350 + applicable taxes#
- GIGA Business Debit Card**: Rs. 250 + applicable taxes
- Woman's Advantage Debit Card**: Rs. 200 + applicable taxes (Applicable till 30th Apr'26); Rs. 300 + applicable taxes (effective 1st May'26)
- RuPay Platinum Debit Card**: Rs. 200 + applicable taxes (Applicable till 30th Apr'26); Rs. 300 + applicable taxes (effective 1st May'26)
- Money Back Debit Card**: Rs. 300 + applicable taxes#
- RuPay NRO Debit Card**: Rs. 200 + applicable taxes
- Kids Debit Card: Rs. 150 + applicable taxes
- Companion Debit Card**: NIL
- ATM Card: Free

Phased Out Variants:
- Gold Debit Card**: Rs. 750 + applicable taxes
- Titanium Royale Debit Card**: Rs. 400 + applicable taxes
- Titanium Debit Card**: Rs. 250 + applicable taxes
- Pro-Gold Debit Card**: Rs. 250 + applicable taxes
- EasyShop Debit Card**: Rs. 150 + applicable taxes
- NRO Debit Card**: Rs. 150 + applicable taxes

Notes:
# Revised Fee w.e.f. 1st Aug'24.
** For HNW Customers (Classic, Preferred & Imperia), the Debit Card will be free as long as the customer is part of the respective program. For Corporate Salary customers, charges apply as per corporate eligibility.

Replacement / Reissuance Charges:
- Rs. 200 + applicable taxes (Applicable till 30th Apr'26)
- Rs. 240 + applicable taxes (effective 1st May'26)

Other Debit Card Usage Charges:
- Domestic merchant outlets / websites: No charges. At Railway Stations: Flat Rs. 30 per ticket + 1.8% of transaction amount. IRCTC: 1.8% of transaction amount. Fuel Surcharge not applicable on HDFC Bank swipe machines at government petrol outlets (HPCL/ IOCL/ BPCL).
- Instant PIN Generation (NetBanking/MobileBanking) & ATM PIN generation: Free.
- Decline charges for insufficient balances (Non-HDFC Domestic/International ATMs & international merchants/online): Rs. 25 + applicable taxes per transaction.

Domestic ATM Transaction Charges:
- Savings & Salary Account: 5 Free Transactions at HDFC Bank ATMs (only Cash Withdrawal counted; non-financial free); Other Bank ATMs: 3 Free at Metro ATMs (Mumbai, New Delhi, Chennai, Kolkata, Bengaluru, Hyderabad) & 5 Free at Non-Metro ATMs (Cash + Non-Financial counted). Beyond free limit: Cash Withdrawal Rs. 23 + taxes (w.e.f. 1st May, 2025); Non-Financial Transaction Rs. 8.50 + taxes.
- Current Account (Biz Lite+, Biz Pro+, Biz Ultra+, Biz Elite+, Flexi, Plus, Activ, Ascent, Max Advantage, Max, Professional, Ecomm, Apex, Ultima, Merchant Advantage Plus, Supreme, Startup, SmartupMax, Smartup Growth, Giga): Unlimited at HDFC ATMs; Other Bank ATMs: 3 Free Metro / 5 Free Non-Metro, thereafter Rs. 23 + taxes (w.e.f. 1st May, 2025).
- Current Account (Regular, Premium, Trade, Ezee, etc.): Unlimited at HDFC ATMs; Other Bank ATMs: Charged from 1st transaction onwards at Rs. 23 + taxes.
- Maximum cash withdrawal per transaction at another bank's ATM: Rs. 10,000.

International ATM & Forex Charges:
- International ATM Usage (Non-Managed segment): Rs. 25 + taxes per Balance Enquiry & Rs. 125 + taxes per Cash Withdrawal + 3.5%# Cross Currency Mark-up.
- International ATM Usage (Managed segment): Rs. 15 + taxes per Balance Enquiry & Rs. 110 + taxes per Cash Withdrawal + 3.5%# Cross Currency Mark-up.
- Cross-currency mark-up charges on foreign currency transactions: 3.5%# + applicable taxes (# Preferential cross currency mark-up of 0.99% applicable only on Infiniti Debit Card).
- Dynamic Currency Conversion (DCC) Markup Fee (w.e.f. Feb 2025): 1% + taxes on INR transactions at international locations or overseas-registered merchants in India.`,
  },
  {
    bankName: 'Axis Bank',
    bankFolder: 'Axis',
    subFolder: 'Savings-Accounts',
    fileName: 'axis-debit-card-fees-and-charges.md',
    productName: 'Axis Bank Debit Card Fees and Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.axis.bank.in/accounts/savings-account',
    effectiveDate: '2026-09-01',
    textContent: `Axis Bank Fees and Charges for Debit Card (w.e.f. 1st September 2026)

Active Debit Card Variants (Annual/Renewal Fee | Issuance/Joining Fee | Replacement Fee, exclusive of GST):
- Burgundy Private Debit Card: NIL | NIL | NIL
- *Burgundy Debit Card: NIL | NIL | NIL (INR 1,500 annual fee applies on down-migrating from Burgundy segment)
- *Priority Debit Card: NIL | NIL | 200 + GST (INR 750 annual fee applies on down-migrating from Priority segment)
- **Prestige Debit Card: 500 + GST | 500 + GST | 200 + GST
- **Sampann Debit Card: 500 + GST | NIL | 200 + GST
- ##Mastercard Premium Debit Card: 200 + GST | 200 + GST | 200 + GST (Sahaj: Annual INR 100, Joining INR 250; Easy Salary: Annual INR 200, Joining Zero)
- Mastercard Debit Card: NIL | NIL | NIL
- Prime Debit Card: 200 + GST | 200 + GST | 300 + GST
- Prime NRO Debit Card: 150 + GST | 150 + GST | 300 + GST
- RuPay Classic Debit Card: 150 + GST | 150 + GST | 300 + GST
- Liberty Debit Card: 300 + GST | 200 + GST | 200 + GST
- Visa Platinum Debit Card: 200 + GST | 200 + GST | 200 + GST
- Secure Plus Debit Card: 300 + GST | 300 + GST | 200 + GST
- Rupay Platinum Debit Card: 200 + GST | 200 + GST | 200 + GST
- ***Republic Debit Card: 200 + GST | 200 + GST | 200 + GST (Waived for Republic primary salary customers)
- #Power salute Debit Card: 200 + GST | 200 + GST | 200 + GST (Waived for Defence Salary Account customers)
- PMJDY RuPay Debit Card: NIL | NIL | NIL
- Kisan Card: 150 + GST | 250 + GST | 100 + GST
- RuPay Pungrain Arthiya Card: NIL | NIL | 200 + GST
- Virtual Debit Card: NIL | NIL | NIL
- E-Debit Card: 500 + GST | 500 + GST | 100 + GST
- Business Classic Debit Card: 250 + GST | 250 + GST | 200 + GST
- Business Supreme Debit Card: 1000 + GST | 1000 + GST | 500 + GST
- Business Platinum Debit card: 500 + GST | 500 + GST | 200 + GST
- Business Virtual Debit Card: NIL | NIL | NIL
- Delight Debit Card: 1500 + GST | 1500 + GST | 200 + GST
- Value Plus Debit Card: 750 + GST | 750 + GST | 200 + GST
- Online Rewards Debit Card: 500 + GST | 500 + GST | 200 + GST
- ATM Card: NIL | NIL | 200 + GST
- Arise Debit Card: 450 + GST | 450 + GST | 200 + GST
- Flipkart Debit Card: 500 + GST | 500 + GST | 200 + GST
- Flipkart Virtual Debit Card: NIL | NIL | NIL

Discontinued Debit Card Variants (Annual | Issuance | Replacement):
- Business Titanium Rewards Debit Card: 500 + GST | 500 + GST | 500 + GST
- Rewards Plus Debit Card: 300 + GST | 300 + GST | 200 + GST
- Titanium Prime Debit Card: 150 + GST | 50 + GST | 200 + GST
- Titanium Rewards Mastercard Debit Card: 300 + GST | 500 + GST | 200 + GST
- Titanium Prime Plus Debit Card: 200 + GST | 50 + GST | 200 + GST
- Titanium Rewards Debit Card: 300 + GST | 500 + GST | 200 + GST

ATM Transaction Charges (Beyond Free Monthly Limit):
- Cash withdrawal fee domestic (savings & current A/c): INR 23 per transaction + GST
- Cash withdrawal fee international: INR 125 per transaction + GST
- Balance enquiry fee domestic (savings & current A/c): INR 10 per transaction + GST
- Balance enquiry fee international: INR 25 per transaction + GST
- Cross-currency mark-up: 3.5% for all international cash withdrawal and purchase transactions.
- Dynamic Currency Conversion (DCC): 3.5% + GST (Exception: waived for Burgundy Private Debit Card).`,
  },
  {
    bankName: 'City Union Bank',
    bankFolder: 'City-Union-Bank',
    subFolder: 'Credit-Cards',
    fileName: 'cub-csk-srh-credit-card-mitc.md',
    productName: 'CUB CSK and SRH Credit Card MITC and Schedule of Charges',
    docType: 'mitc',
    sourceUrl: 'https://www.cityunionbank.bank.in/cub-shriram-credit-card',
    effectiveDate: '2025-10-01',
    textContent: `City Union Bank Credit Card Features & Schedule of Charges (MITC mktg_v4_121125)

1. Joining, Annual and Add-on Card Fee:
- CUB CSK RUPAY PLATINUM CREDIT CARD: Joining ₹500 + GST | Annual 2nd year onwards ₹500 + GST (waived on spends of ₹2L) | Add-on ₹500 + GST
- CUB SRH RUPAY PLATINUM CREDIT CARD: Joining ₹500 + GST | Annual 2nd year onwards ₹500 + GST (waived on spends of ₹2L) | Add-on ₹500 + GST
- CUB CSK MASTER PLATINUM CREDIT CARD: Joining ₹1,000 + GST | Annual 2nd year onwards ₹1,000 + GST (waived on spends of ₹3L) | Add-on ₹500 + GST
- CUB SRH MASTER PLATINUM CREDIT CARD: Joining ₹1,000 + GST | Annual 2nd year onwards ₹1,000 + GST (waived on spends of ₹3L) | Add-on ₹500 + GST
- CUB CSK MASTER WORLD CREDIT CARD: Joining ₹4,000 + GST | Annual 2nd year onwards ₹4,000 + GST (waived on spends of ₹5L) | Add-on ₹500 + GST
- CUB SRH MASTER WORLD CREDIT CARD: Joining ₹4,000 + GST | Annual 2nd year onwards ₹4,000 + GST (waived on spends of ₹5L) | Add-on ₹500 + GST

2. Finance / Interest & Other Charges:
- Overdue Interest & Cash Advance Interest (all variants): 3.5% per month (42% per annum).
- Late Payment Fee: Up to ₹25,000 outstanding: ₹350; Above ₹25,000: ₹450.
- Over Limit Fee: 3% of over limit amount, Minimum ₹250.
- Limit Enhancement Fee: ₹200 per occasion; Card Re-issue / Replacement Fee: ₹300; Keychain FOB fee: ₹400; Physical RuPay Card for Master holders: ₹250.
- Foreign Currency Transaction Fee (Markup/DCC): 3.5% of transaction amount.
- Cash Withdrawal at ATMs in India: Up to 3% or ₹250 whichever is higher; Abroad ATMs: Up to 3.5% or ₹1,000 whichever is higher. Balance Enquiry: Own Bank ATM NIL, Other Bank ATM ₹50.
- Rental Surcharge: 1% per transaction; Wallet Load Fee (from 1st Oct 2025): 1% per transaction.
- Fuel Transaction Fee (from 1st Oct 2025): 1% on cumulative spends >= ₹50,000/cycle; Utility Transaction Fee: 1% on cumulative spends >= ₹25,000/cycle; Online Skill-Based Gaming Fee: 1% on cumulative spends >= ₹10,000/cycle.
- Fuel Surcharge Waiver: 1% waiver (RuPay Platinum ₹400–₹3,000 max ₹300/cycle; Master Platinum & World ₹400–₹5,000 max ₹500/cycle).
- EMI conversion fee: 2% (Min ₹200, Max ₹1,000); EMI foreclosure: 5% of outstanding amount.

3. Reward Points Program & Welcome Benefits:
- CSK/SRH RuPay Platinum: Burn Rate 1 pt = ₹0.50; 2 pts/₹150 UPI, 1 pt/₹150 other, 2x Apparel/Dept/Food, 3x CSK/SRH merch; Welcome: 1,000 pts on ₹5,000 spend in 30 days.
- CSK/SRH Master Platinum: Burn Rate 1 pt = ₹0.75; 1 pt/₹125 spent, 2x Apparel/Dining/Dept/Food, 3x CSK/SRH merch; Welcome: Discount vouchers ₹5,000 + Original CSK/SRH Fan Jersey worth ₹600 on ₹20,000 spend in 45 days.
- CSK/SRH Master World: Burn Rate 1 pt = ₹1; 1 pt/₹100 Domestic, 2 pts/₹100 International, 2x Travel/Flights/Hotel, 3x CSK/SRH merch; Welcome: Discount vouchers ₹10,000 on ₹50,000 spend in 45 days + Original SRH Jersey / Dhoni No. 7 Jersey.`,
  },
  {
    bankName: 'Kotak Mahindra Bank',
    bankFolder: 'Kotak',
    subFolder: 'Savings-Accounts',
    fileName: 'kotak-811-debit-card-schedule-of-charges.md',
    productName: 'Kotak 811 Savings Account and Debit Card Schedule of Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.kotak.bank.in/en/personal-banking/accounts/savings-account/811-zero-balance-digital-savings-account.html',
    effectiveDate: '2025-12-01',
    textContent: `Kotak Mahindra Bank — General Schedule of Features and Charges for 811 Savings Account (w.e.f. 1st December 2025)

Virtual Debit Card:
- First issuance free, post which Rs. 49/issuance; Renewal/Annual Fee: Nil Charges (Virtual Prepaid Card on 811 Lite Wallet: Nil).
- Image Debit Card Issuance: One time image cost + Rs. 399/year (inclusive of taxes).

Physical Debit Card Annual Charges (inclusive of GST):
- 811 Dream Different Classic Debit Card (Card starts with 459453): Issuance / Annual / Renewal Rs. 399 | Replacement Rs. 299 (Waived for 811 Super Savings A/c)
- 811 Super Platinum Debit Card (Card starts with 428091): Issuance / Annual / Renewal Rs. 399 | Replacement Rs. 299 (Waived for 811 Super Savings A/c)
- PVR Rewards Platinum Debit Card (Card starts with 483086): Issuance / Annual / Renewal Rs. 588.82 | Replacement Rs. 236
- 811 Platinum Debit Card (Card starts with 40658435): Issuance / Annual / Renewal Rs. 799 | Replacement Rs. 299
- GoQii Wearable Debit Card: Issuance Rs. 3,499 | Annual Rs. 305.62 | Replacement Rs. 885
- 811 Infinity Metal Debit Card (Card starts with 40658480): Issuance Rs. 4,999 (Rs. 999 with Rs. 81,100 lumpsum funding on new account) | Annual fees without 811 Super: Rs. 1,999 | Replacement Rs. 4,999 (Annual fee waived for 811 Super Savings A/c; 811 Super programme fee Rs. 399/year incl. taxes).

Free Domestic ATM Transaction Limits & Beyond-Limit Charges:
- Dream Different Debit Card: Kotak ATM 5 txns; Non-Kotak ATM 3 (Metro) or 5 (Non-metro) txns.
- 811 Super Debit Card: Kotak ATM 10 txns; Non-Kotak ATM 3 (Metro) or 5 (Non-metro) txns.
- 811 PVR Debit Card & 811 Infinity Metal Debit Card: Kotak ATM 20 financial txns; Non-Kotak ATM 20 txns; Overall Free Limit 20 txns.
- 811 Platinum Debit Card: Kotak ATM 15 financial txns; Non-Kotak ATM 15 txns; Overall Free Limit 15 txns.
- Beyond free limits: Financial txn Rs. 23/txn, Non-Financial txn Rs. 10/txn. Cash withdrawal limit from other domestic ATM: Rs. 10,000/txn.
- International ATM: Rs. 150/txn (Financial) and Rs. 25/txn (Non-Financial).
- Cross-currency mark-up: 3.5% on foreign currency transactions; DCC mark-up: 1% + GST.
- Insufficient balance decline fee (Virtual or Physical Debit Card): Rs. 25/instance.`,
  },
  {
    bankName: 'Kotak Mahindra Bank',
    bankFolder: 'Kotak',
    subFolder: 'Savings-Accounts',
    fileName: 'kotak-811-infinity-metal-debit-card-tnc.md',
    productName: 'Kotak811 Infinity Metal Debit Card Terms and Conditions',
    docType: 'terms_conditions',
    sourceUrl: 'https://www.kotak.com/en/personal-banking/cards/debit-cards.html',
    textContent: `Kotak811 Infinity Metal Debit Card — Terms and Conditions

- Eligibility: Currently issued to new-to-bank customers while completing offline KYC.
- Issuance Fee: ₹4,999; while new account opening with funding of Rs. 81,100 or more, Super program fee applicable is Rs. 999.
- Annual Fee: ₹1,999 (waived if customer holds Kotak811 Super Savings Account). Replacement Fee: ₹4,999.
- Complimentary Lounge Access: 4 complimentary visits per year (1 per quarter) at selected domestic airport lounges.
- Forex Markup: 2% forex markup for international transactions is waived off for this card.
- Spending Limits: ATM withdrawals ₹1.5 lakh per day; POS & E-Commerce spends ₹4 lakh per day.
- ATM Transactions: 20 free domestic ATM transactions per month at any ATM across India; thereafter ₹23/financial & ₹10/non-financial.
- 811 Super Exclusive Benefits: 5% cashback on debit card spends, Zomato dining 20% off up to ₹750 (min ₹2,000 bill, once/month code KOTAKDINE811), BookMyShow BOGO up to ₹300 off (min ₹400, once/month), zero cash deposit fees up to ₹2L/month or 4 times/month.
- Complimentary Insurance Benefits (min 2 POS/ECOM txns of ₹500 each in last 30 days): Lost card ₹4.75 lakh, Purchase protection ₹1.5 lakh, Lost baggage ₹1 lakh, Air accident ₹1 crore, Personal accident ₹5 lakh.`,
  },
  {
    bankName: 'IDFC FIRST Bank',
    bankFolder: 'IDFC-FIRST',
    subFolder: 'Savings-Accounts',
    fileName: 'idfc-first-savings-debit-card-schedule-of-charges.md',
    productName: 'IDFC FIRST Bank Savings Account and Debit Card Schedule of Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.idfcfirst.bank.in/personal-banking/accounts/savings-account',
    textContent: `IDFC FIRST Bank Schedule of Charges — Savings Account & Debit Card & ATM Charges

Account Variants & Average Monthly Balance (AMB):
- Silver Plus: AMB Rs. 25,000
- Gold: AMB Rs. 50,000
- Platinum: AMB Rs. 2,00,000

Debit Card & ATM Charges:
- Debit Card Type: Silver Plus -> VISA Platinum; Gold -> VISA Platinum (opt VISA Signature); Platinum -> VISA Signature (opt VISA Platinum).
- Debit Card Issuance: Silver Plus FREE | Gold FREE (VISA Signature at Rs. 500) | Platinum FREE (VISA Platinum FREE).
- Debit Card Annual Fee: Silver Plus VISA Platinum FREE | Gold VISA Platinum FREE, VISA Signature Rs. 500 | Platinum VISA Signature FREE, VISA Platinum FREE.
- Debit Card Replacement: Standard Rs. 200 | Gold FREE | Platinum FREE.
- ATM Transactions — Own Network: FREE across Silver Plus, Gold & Platinum.
- ATM Transactions — Other Bank Network: Standard 5 transactions free p.m. thereafter Financial Rs. 20/txn, Non-Financial Rs. 8/txn | Gold FREE | Platinum FREE.
- International ATM / POS Transaction: Standard Cash Withdrawal Rs. 125, Balance Enquiry Rs. 25 | Gold FREE | Platinum FREE.
- International Transaction Mark-up: Standard Cross Currency Markup 3.5% | Gold FREE | Platinum FREE.
- Decline Charge (Insufficient balance at ATM): Standard Rs. 25/txn | Gold FREE | Platinum FREE.
- Physical PIN Generation: Standard Rs. 40 | Gold FREE | Platinum FREE.`,
  },
  {
    bankName: 'IDBI Bank',
    bankFolder: 'IDBI-Bank',
    subFolder: 'Savings-Accounts',
    fileName: 'idbi-bank-card-products-charges-and-fees.md',
    productName: 'IDBI Bank Card Products Fees and Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.idbi.bank.in/debit-card.aspx',
    textContent: `IDBI Bank Charges & Fee — Card Products (Debit Cards, Gift Cards, Cash Cards, World Currency Cards)

1) Classic Debit Card / Women's Debit Card / Being Me Card / Kids Card:
- Annual Fee & Add-on Fee: Chip Debit Card ₹220 + applicable taxes (Free for 1st year); Magstripe ₹110 + applicable taxes (Free for 1st year).
- Replacement: Damaged/Captured NIL; Lost/Stolen ₹220 + taxes; Repin ₹50 + taxes.
- IDBI Bank ATMs: NIL.
- Non-IDBI Bank ATMs (Savings): 3 Free (Metro: Mumbai, New Delhi, Chennai, Kolkata, Bengaluru, Hyderabad) / 5 Free (Other locations) per month, thereafter Financial ₹20/txn, Non-Financial ₹8/txn. (Current A/c: from 1st txn).
- International: Cash Withdrawal ₹140/txn, Balance Enquiry ₹30/txn, 3.5% cross-currency markup, insufficient funds decline ₹20/instance.

2) Gold Debit Card:
- Annual Fee & Add-on Fee: Chip ₹300 + taxes (Free 1st year); Magstripe ₹220 + taxes (Free 1st year); Lost/Stolen ₹300 + taxes.
- IDBI ATMs NIL; Non-IDBI ATMs (Savings) 3 Metro / 5 Non-Metro free then ₹20/₹8; International ₹140/₹30 + 3.5% markup. Fuel surcharge waived on ₹400–₹2,000 up to max ₹300.

3) Platinum Debit Card:
- Annual Fee & Add-on Fee: ₹400 + taxes (Free 1st year); Lost/Stolen ₹400 + taxes.
- IDBI Bank ATMs: NIL; Non-IDBI Bank ATMs: Savings Account Cash Withdrawal NIL & Balance Enquiry NIL (Current A/c: ₹20/₹8 from 1st txn).
- Fuel surcharge waived on ₹400–₹4,000 up to max ₹400. International ATM ₹140/₹30 + 3.5% markup.

4) RuPay Platinum Debit Card:
- Annual Fee & Add-on Fee: ₹300 + taxes (Free 1st year); Lost/Stolen ₹300 + taxes.
- IDBI Bank ATMs: NIL; Non-IDBI Bank ATMs (Savings Account): Cash Withdrawal NIL, Balance Enquiry NIL.
- Fuel surcharge waived on ₹400–₹4,000 up to max ₹400.

5) Signature Debit Card:
- Annual Fee & Add-on Fee: ₹799 + taxes (Free 1st year); Lost/Stolen ₹799 + taxes; Repin ₹50 + taxes.
- IDBI Bank ATMs: NIL; Non-IDBI Bank ATMs (Savings & Current): Cash Withdrawal NIL, Balance Enquiry NIL.
- International ATM Transactions: Cash Withdrawal NIL, Balance Enquiry NIL (3.5% cross-currency markup applies).
- Fuel surcharge waived on ₹400–₹5,000 up to max ₹500.

Prepaid / Forex Cards:
- Gift Card: Issuance ₹110, Refund ₹50. Cash Card: Issuance ₹150, Reload ₹10, Refund ₹50.
- World Currency Card (USD, EUR, GBP, CAD, AUD, SGD, AED, JPY): Initial Fee INR 150, Reload INR 75, Cross Currency Conversion 3.5%.`,
  },
  {
    bankName: 'Karnataka Bank',
    bankFolder: 'Karnataka-Bank',
    subFolder: 'Savings-Accounts',
    fileName: 'karnataka-bank-sb-and-salary-debit-card-charges.md',
    productName: 'Karnataka Bank SB and Salary Schemes Debit Card Features and Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.karnatakabank.bank.in/personal/cards/debit-cards',
    textContent: `Karnataka Bank — Annexure B: Revised Features & Service Charges for SB Accounts & KBL SB Salary Schemes

Money Plant Visa / RuPay Debit Card Variants & Daily Limits:
1. Classic Debit Card (Domestic/International & RuPay Classic/Kisan/Mudra):
   - Daily Cash Withdrawal Limit: ₹25,000; Daily POS/E-com Limit: ₹75,000.
   - Annual Charges (AMC): Free for 1st year; ₹200 from 2nd year onwards (Exempt: PMJDY, KBL-Vanitha, Staff, CMD/CEO).
2. Platinum International Debit Card (VISA / RuPay Platinum):
   - Daily Cash Withdrawal Limit: ₹75,000 (₹60,000/₹75,000 on SB-Prime/TASC); Daily POS/E-com Limit: ₹2,00,000 (₹1.5L/₹2L on SB-Prime/TASC).
   - Annual Charges: Free AMC on Privilege SB (Sapphire/Ruby/Platinum), SB-ILSB, SB-TASC & Salary Schemes; ₹300 + GST p.a. issuance & annual for general category accounts.
3. RuPay Select International Debit Card:
   - Daily Cash Withdrawal Limit: ₹1,00,000; Daily POS/E-com Limit: ₹5,00,000.
   - Annual Charges: Free AMC on Privilege SB-Money Ruby, SB-Money Platinum, SB-Salary Executive, KBL SAL ULTIMATE/DELIGHT; Re-issuance if lost/damaged: ₹1,000 + GST; General category issuance & annual: ₹1,000 + GST p.a.
4. KBL-Image Debit Card: Issuance charge ₹299 + GST p.a. + variant annual charges.

Salary Scheme Insurance Benefits (on Money Plant Debit Card):
- SB-Executive (Min salary ₹1,00,000/mo): Personal Accident Death Cover Rs. 10 Lakhs, Purchase Protection ₹50,000, Jewellery Insurance up to ₹50,000 (women).
- SB-Prime (Min salary ₹30,000/mo): Personal Accident Death Cover Rs. 5 Lakhs, Purchase Protection ₹50,000.
- SB-Classic (Min salary ₹5,000/mo): Purchase Protection ₹25,000.

General Service Charges (Section 7.0 ATM Debit Card):
- Card Issue: Free (1st time domestic); AMC ₹200 + GST from 2nd year; Card Lost & Replaced: ₹200 + GST.
- Karnataka Bank ATMs: 5 free txns/month (Free for Sapphire, Ruby, Platinum, ILSB, TASC & Salary), thereafter ₹21 + GST/txn.
- Other Bank ATMs (India): 3 free Metro / 5 free Non-Metro (total 5 free/mo), thereafter ₹21 + GST/txn. Other Bank ATM Insufficient Balance Rejection: 1st 3 free/mo, thereafter ₹21/rejection.
- Overseas ATMs: Financial ₹150 + GST, Non-Financial ₹25 + GST; Overseas POS/Ecommerce Cross-Currency Markup: 3.00%.`,
  },
  {
    bankName: 'RBL Bank',
    bankFolder: 'RBL-Bank',
    subFolder: 'Savings-Accounts',
    fileName: 'rbl-bank-debit-card-schedule-of-charges.md',
    productName: 'RBL Bank Savings Accounts and Debit Card Schedule of Charges',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.rbl.bank.in/personal-banking/cards/debit-cards',
    effectiveDate: '2026-02-10',
    textContent: `RBL Bank Schedule of Charges (effective February 10, 2026) — Basic & Classic Savings Accounts & Debit Cards

Debit Card Annual & Issuance Charges:
- RuPay Card (Basic Savings Account): Free
- Visa Classic Debit Card / Master Titanium Debit Card: Rs. 250 p.a. (collected in advance within 30 days of opening)
- Visa Platinum Debit Card / Master Platinum Debit Card: Rs. 500 p.a.
- Crest Debit Card: Rs. 2,000 Issuance charge & Rs. 500 Annual Fees
- Pinnacle Debit Card: Rs. 3,000 Issuance charge & Rs. 1,000 Annual Fees
- Signature + Debit Card: Rs. 5,000 Issuance charge & Rs. 1,500 Annual Fees
- Enterprise Debit Card: Rs. 7,500 Issuance charge & Rs. 2,000 Annual Fees

Daily ATM & POS Limits:
- Visa Platinum & Master Platinum: ATM Rs. 1,00,000/day & POS Rs. 2,00,000/day.
- Visa Classic & Master Titanium: ATM Rs. 50,000/day & POS Rs. 1,00,000/day.
- Basic Savings Account: ATM Rs. 50,000/day & POS Rs. 30,000/day.

ATM & Other Charges:
- RBL Bank ATMs Cash Withdrawal & Balance Enquiry: Free.
- Other Bank ATMs Domestic: Standard 4 Financial + 4 Non-Financial free/mo; Classic Savings 5 free/mo (Metro & Others). Beyond limit: Financial Rs. 23/txn, Non-Financial Rs. 9.50/txn.
- Replacement of Lost/Damaged Card: Rs. 200/instance; Insufficient Funds Decline: Rs. 20/instance.
- Other Bank ATMs International Balance Enquiry: Rs. 25; Cross-currency mark-up on foreign currency Debit Card transactions: 3.5%.`,
  },
  {
    bankName: 'Federal Bank',
    bankFolder: 'Federal-Bank',
    subFolder: 'Fees-Charges',
    fileName: 'federal-bank-standard-schedule-of-charges.md',
    productName: 'Federal Bank Standard Schedule of Charges and Debit Card Fees',
    docType: 'fee_schedule',
    sourceUrl: 'https://www.federalbank.co.in/service-charges',
    textContent: `Federal Bank Standard Schedule of Charges and Fees — Liability Products & Debit Cards

Standard Debit Card & ATM Charges:
- Debit Card Charges (Standard): Joining Fee ₹499 | Annual Maintenance Charge (AMC) ₹1,000 | Add-on / Replacement Fee ₹1,000.
- Monthly Free Transactions at Other Bank ATMs: 5. Beyond free limit: Financial ₹23/txn, Non-Financial ₹12/txn.
- Insufficient Fund Decline Charge (ATMs/ECOM/POS): ₹25 per instance.
- International ATM Transaction (Other Bank's ATM): Financial ₹125, Non-Financial ₹25.
- Physical PIN Mailers (All Cards): ₹50 per instance.
- Debit Card Mark-up Fee for International Transactions: 3.50%.
- Dynamic Currency Conversion (DCC) Fee: 1% of transaction amount plus GST.
- Surcharge for POS in Petrol Pumps & Railways: 2.50% or ₹10 whichever is higher.

Charge Structure for FI Schemes (Federal Bank):
- Physical DC Issuance Fee: ₹299 | Physical DC Annual Fee: ₹399 | Virtual DC Annual Fee: ₹399 | Replacement Card: ₹299.
- International ATM Txn Fees (Financial & Non-Financial): ₹200; Decline (Domestic/Intl): ₹25 / ₹200; Forex Markup: 3.50%; DCC: 1%.

Charge Structure for Jupiter Schemes (Federal Bank):
- DC Issuance (Plastic Card): ₹350 | Replacement (Plastic): ₹350 | DC Issuance (Metal Card): ₹9,999 | Replacement (Metal): ₹9,999.
- Physical DC Annual Fee: ₹299 | Virtual DC Annual Fee: ₹299.
- Decline Charges: Domestic ₹25, International ₹200; International ATM Enquiry ₹200, Withdrawal ₹200 + 3.5% Forex Markup; Forex Markup Online: 3.50%; DCC: 1%.

Credit Card Charges (Federal Bank Organic / Fintech Co-branded):
- Organic Credit Cards: Joining/Annual ₹3,000 (not applicable onboarded w.e.f. 03-04-2023), Add-on ₹100, Forex/DCC 3.50%, APR 45% (3.75%/mo), Late Payment ₹1,250, Rewards Redemption ₹99, Rent/Wallet 1%.
- Co-branded Fintech Credit Cards: Joining/Annual ₹2,000 (not applicable onboarded w.e.f. 03-04-2023), Add-on ₹3,000, Late Payment ₹2,000, Forex 3.50%.`,
  },
];

// Upsert verified cards from the newly provided Private Bank PDFs & URLs into banking_products
const PRIVATE_CARD_PRODUCTS: Record<string, any>[] = [
  // HDFC Debit Cards
  {
    bank_name: 'HDFC Bank',
    product_name: 'HDFC Bank Infiniti Debit Card',
    category: 'debit_card',
    sub_category: 'Premium',
    annual_fee: 2500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 0.99,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Invite-only debit card (Free for 1st year; Rs. 2,500 + GST from 2nd year onwards)',
      'Preferential 0.99% cross-currency forex markup (vs standard 3.5%)',
      '5 free txns/mo at HDFC ATMs; 3 Metro / 5 Non-Metro free at other bank ATMs',
    ],
    exclusions: ['Rs. 23 + tax beyond free ATM cash withdrawal limit (w.e.f. 1st May 2025)'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.hdfcbank.com/personal/pay/cards/debit-cards',
      annualFeeNote: 'Free 1st Yr; ₹2,500+GST',
    },
    is_active: true,
  },
  {
    bank_name: 'HDFC Bank',
    product_name: 'HDFC Bank Platinum Debit Card',
    category: 'debit_card',
    sub_category: 'Cashback',
    annual_fee: 850,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: 1.0,
    key_features: [
      'Annual / Renewal Fee Rs. 850 + GST (Free for Classic, Preferred & Imperia HNW tiers)',
      'CashBack points on utilities, telecom, groceries & apparel spends',
      'Replacement fee Rs. 200+GST (Rs. 240+GST effective 1st May 2026); 3.5% forex + 1% DCC',
    ],
    exclusions: ['Free for HNW (Classic/Preferred/Imperia); Rs. 23/txn beyond free ATM limit'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.hdfcbank.com/personal/pay/cards/debit-cards',
      annualFeeNote: '₹850+GST (Free HNW)',
    },
    is_active: true,
  },
  {
    bank_name: 'HDFC Bank',
    product_name: 'HDFC Bank Millennia / MoneyBack Debit Card',
    category: 'debit_card',
    sub_category: 'Shopping',
    annual_fee: 500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Millennia & Rewards Debit Card: Rs. 500 + GST annual fee; Times Points: Rs. 650 + GST',
      'Money Back Debit Card: Rs. 300 + GST; Woman’s Advantage & RuPay Platinum: Rs. 300 + GST (w.e.f. 1st May 2026)',
      'Free PIN generation via NetBanking/MobileBanking; 0% merchant charges (excl. IRCTC 1.8%)',
    ],
    exclusions: ['HNW (Classic/Preferred/Imperia) enjoy free annual fee; Rs. 25 insufficient balance decline'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.hdfcbank.com/personal/pay/cards/debit-cards',
      annualFeeNote: '₹300–₹650 + GST',
    },
    is_active: true,
  },
  // ICICI Debit Cards (from official URLs)
  {
    bank_name: 'ICICI Bank',
    product_name: 'ICICI Bank Coral / Rubyx / Expressions Debit Card',
    category: 'debit_card',
    sub_category: 'Travel',
    annual_fee: null,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 2,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      '2 complimentary domestic airport lounge visits/quarter upon ₹10,000 POS/E-com spend in preceding quarter (w.e.f. Oct 2024)',
      'Card replacement fee ₹300 + GST; Debit Card EMI processing fee ₹199 + GST',
      'International ATM withdrawal ₹125 + 3.5% forex markup; Balance enquiry ₹25; DCC 3.5% + GST (eff. Jun 21, 2026)',
    ],
    exclusions: ['ATM cash withdrawals excluded from ₹10,000 quarterly lounge spend criteria'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.icici.bank.in/personal-banking/cards/debit-card/upcoming-changes-debit-card-features-and-charges',
      annualFeeNote: 'Per Account/Variant T&C',
      loungeNote: '2/qtr (on ₹10k spend)',
    },
    is_active: true,
  },
  // Axis Bank Debit Cards (updated w.e.f. 1 Sep 2026 PDF)
  {
    bank_name: 'Axis Bank',
    product_name: 'Axis Bank Prestige Cashback Debit Card',
    category: 'debit_card',
    sub_category: 'Cashback',
    annual_fee: 500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: 3.0,
    key_features: [
      'Issuance & Annual Fee Rs. 500 + GST (Replacement Rs. 200 + GST, w.e.f. 1st Sep 2026)',
      'Cashback of 1% on fuel, 2% on shopping & 3% on travel spends; ATM limit up to Rs. 1,00,000',
      'Beyond free ATM limit: Rs. 23 domestic cash / Rs. 10 balance enquiry; 3.5% forex markup',
    ],
    exclusions: ['Issued exclusively to Prestige Account holders; GST extra'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.axis.bank.in/accounts/savings-account',
      dailyAtmLimit: '₹1,00,000',
    },
    is_active: true,
  },
  {
    bank_name: 'Axis Bank',
    product_name: 'Axis Bank Liberty Debit Card',
    category: 'debit_card',
    sub_category: 'Cashback',
    annual_fee: 300,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: 5.0,
    key_features: [
      'Issuance Fee Rs. 200 + GST; Annual Fee Rs. 300 + GST (Replacement Rs. 200 + GST)',
      '5% cashback on weekend spends on Axis Bank Liberty Savings Account',
    ],
    exclusions: ['Beyond free ATM limit: Rs. 23 cash / Rs. 10 balance enquiry'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.axis.bank.in/accounts/savings-account',
    },
    is_active: true,
  },
  {
    bank_name: 'Axis Bank',
    product_name: 'Axis Bank Burgundy / Priority Debit Card',
    category: 'debit_card',
    sub_category: 'Premium',
    annual_fee: 0,
    fee_waiver_spend_annual: 0,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'NIL Issuance & NIL Annual Fee for Burgundy Private, Burgundy & Priority segments (down-migration: Rs. 1,500 / Rs. 750)',
      'Burgundy ATM limit Rs. 3,00,000/day; Priority ATM limit Rs. 1,00,000/day',
      'DCC 3.5% + GST waived on Burgundy Private Debit Card',
    ],
    exclusions: ['Replacement NIL on Burgundy / Rs. 200+GST on Priority'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.axis.bank.in/accounts/savings-account',
      dailyAtmLimit: 'Up to ₹3,00,000',
    },
    is_active: true,
  },
  {
    bank_name: 'Axis Bank',
    product_name: 'Axis Bank Delight / Value Plus Debit Card',
    category: 'debit_card',
    sub_category: 'Shopping',
    annual_fee: 1500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Delight Debit Card: Issuance & Annual Fee Rs. 1,500 + GST; Value Plus: Rs. 750 + GST',
      'Online Rewards / E-Debit / Flipkart / Business Platinum: Rs. 500 + GST annual fee',
      'Virtual / Flipkart Virtual / PMJDY RuPay / Mastercard Debit Card: NIL Issuance & Annual Fee',
    ],
    exclusions: ['Beyond free ATM limit: Rs. 23 cash / Rs. 10 balance enquiry; 3.5% forex markup'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.axis.bank.in/accounts/savings-account',
      annualFeeNote: '₹750–₹1,500 + GST',
    },
    is_active: true,
  },
  // City Union Bank Debit & Credit Cards
  {
    bank_name: 'City Union Bank',
    product_name: 'CUB RuPay Select Debit Card',
    category: 'debit_card',
    sub_category: 'Travel',
    annual_fee: null,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 2,
    reward_rate_percentage: null,
    key_features: [
      'Daily Limits: ATM ₹1,00,000 (₹30,000 other bank), POS ₹2,00,000, E-com ₹1,00,000; International enabled',
      '1 domestic lounge/quarter & 2 international lounges/year (spend-based via NPCI RuPay)',
      'Amazon Prime / ZEE5 / SonyLIV (1 yr) @ ₹1, Cult.fit pass, 1 golf round, 1 health check-up & spa/yr; ₹20L PA cover',
    ],
    exclusions: ['Unlimited free withdrawals at CUB ATMs + 5 free/mo at other bank ATMs'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.cityunionbank.com/debit-card-features-and-limits',
      annualFeeNote: 'See CUB Tariff',
      dailyAtmLimit: '₹1,00,000',
      dailyPosLimit: '₹2,00,000',
      loungeNote: '1/qtr Dom + 2/yr Intl',
    },
    is_active: true,
  },
  {
    bank_name: 'City Union Bank',
    product_name: 'CUB Visa Platinum / RuPay Platinum / Master World Debit Card',
    category: 'debit_card',
    sub_category: 'UPI & Secured',
    annual_fee: null,
    fee_waiver_spend_annual: null,
    forex_markup_percent: null,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Daily Limits: ATM ₹1,00,000, POS ₹2,00,000, E-com ₹1,00,000 (Visa Platinum, RuPay Platinum/JCB/Qsparc, Master World)',
      'Unlimited withdrawals at CUB ATMs & 5 Free/month at other bank ATMs',
      'RuPay Platinum: ₹2L Personal Accidental Death & ₹10L disability cover (excl. CUB Card ₹15k ATM-only)',
    ],
    exclusions: ['1 E-com/POS txn in prior 30 days required for RuPay PA insurance'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.cityunionbank.com/debit-card-features-and-limits',
      annualFeeNote: 'See CUB Tariff',
      dailyAtmLimit: '₹1,00,000',
      dailyPosLimit: '₹2,00,000',
    },
    is_active: true,
  },
  {
    bank_name: 'City Union Bank',
    product_name: 'CUB CSK / SRH RuPay Platinum Credit Card',
    category: 'credit_card',
    sub_category: 'UPI & Secured',
    annual_fee: 500,
    fee_waiver_spend_annual: 200000,
    interest_rate_min: 42.0,
    interest_rate_max: 42.0,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: 0.67,
    key_features: [
      'Joining & Annual Fee ₹500 + GST (waived on ₹2L annual spend); UPI enabled',
      '2 pts/₹150 UPI, 1 pt/₹150 other, 2x Apparel/Dept/Food, 3x CSK/SRH Merch (1 pt = ₹0.50)',
      '1,000 Welcome Points on ₹5,000 spend in 30 days + 1% fuel waiver (₹400–₹3,000)',
    ],
    exclusions: ['Rent 1%, Wallet 1%, Fuel >= ₹50k 1%, Utility >= ₹25k 1%, Online gaming >= ₹10k 1%'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.cityunionbank.bank.in/cub-shriram-credit-card',
    },
    is_active: true,
  },
  {
    bank_name: 'City Union Bank',
    product_name: 'CUB CSK / SRH Master World Credit Card',
    category: 'credit_card',
    sub_category: 'Premium',
    annual_fee: 4000,
    fee_waiver_spend_annual: 500000,
    interest_rate_min: 42.0,
    interest_rate_max: 42.0,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: 1.0,
    key_features: [
      'Joining & Annual Fee ₹4,000 + GST (waived on ₹5L annual spend); Master Platinum variant ₹1,000+GST waived at ₹3L',
      '1 pt/₹100 Domestic, 2 pts/₹100 Intl, 2x Travel/Flights/Hotel, 3x CSK/SRH Merch (1 pt = ₹1)',
      '₹10,000 discount vouchers + Original SRH / Dhoni No. 7 Jersey on ₹50k spend in 45 days',
    ],
    exclusions: ['Rent/Wallet 1% fee; Fuel >= ₹50k / Utility >= ₹25k / Gaming >= ₹10k 1% fee'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.cityunionbank.bank.in/cub-shriram-credit-card',
    },
    is_active: true,
  },
  // Kotak Mahindra Bank Debit Cards
  {
    bank_name: 'Kotak Mahindra Bank',
    product_name: 'Kotak811 Infinity Metal Debit Card',
    category: 'debit_card',
    sub_category: 'Premium',
    annual_fee: 1999,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 0.0,
    lounge_access_domestic_per_quarter: 1,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: 5.0,
    key_features: [
      'Issuance ₹4,999 (₹999 w/ ₹81,100 funding); Annual ₹1,999 waived on 811 Super Savings A/c',
      'Zero 2% forex markup + 4 complimentary domestic lounges/year (1/qtr) + 20 free ATM txns/mo',
      'Daily limits: ATM ₹1.5L, POS/E-com ₹4L + 5% cashback (811 Super), Zomato 20% off & BookMyShow BOGO',
    ],
    exclusions: ['Offline KYC new-to-bank; ₹1 Cr Air Accident & ₹5L Personal Accident (min 2 POS/ECOM ₹500 txns/30d)'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.kotak.com/en/personal-banking/cards/debit-cards.html',
      annualFeeNote: '₹1,999 (Free w/ 811 Super)',
      dailyAtmLimit: '₹1,50,000',
      dailyPosLimit: '₹4,00,000',
      loungeNote: '1/qtr Domestic',
    },
    is_active: true,
  },
  {
    bank_name: 'Kotak Mahindra Bank',
    product_name: 'Kotak 811 Dream Different / Super Platinum Debit Card',
    category: 'debit_card',
    sub_category: 'Cashback',
    annual_fee: 399,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Annual / Renewal Fee Rs. 399 incl. GST (waived for 811 Super Savings A/c holders); Replacement Rs. 299',
      'Dream Different: 5 free Kotak ATMs; 811 Super Platinum: 10 free Kotak ATMs + 3/5 non-Kotak ATMs',
      '811 Platinum (Rs. 799) & PVR Rewards Platinum (Rs. 588.82) offer 15–20 free ATMs/mo; Virtual DC 1st free',
    ],
    exclusions: ['Beyond free ATM limit: Rs. 23 financial / Rs. 10 non-financial'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.kotak.bank.in/en/personal-banking/accounts/savings-account/811-zero-balance-digital-savings-account.html',
      annualFeeNote: '₹399 (Free w/ 811 Super)',
    },
    is_active: true,
  },
  // IDFC FIRST Debit Card (update with PDF schedule)
  {
    bank_name: 'IDFC FIRST Bank',
    product_name: 'IDFC FIRST Visa Signature / Platinum / Classic Debit Card',
    category: 'debit_card',
    sub_category: 'Shopping',
    annual_fee: 0,
    fee_waiver_spend_annual: 0,
    forex_markup_percent: 0.0,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'VISA Platinum: FREE issuance & annual fee on Silver Plus, Gold & Platinum savings accounts',
      'VISA Signature: FREE issuance & annual fee on Platinum A/c (Rs. 500 on Gold); free card replacement on Gold/Platinum',
      'Zero ATM & Zero 3.5% international markup fees on Gold & Platinum tiers (Standard: 5 free other-bank ATMs/mo)',
    ],
    exclusions: ['Standard tier: Rs. 20/Rs. 8 beyond 5 other-bank ATMs & 3.5% forex markup'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.idfcfirst.bank.in/personal-banking/accounts/savings-account',
      annualFeeNote: '₹0 (₹500 Signature Gold)',
    },
    is_active: true,
  },
  // IDBI Bank Debit Cards (new!)
  {
    bank_name: 'IDBI Bank',
    product_name: 'IDBI Bank Signature Debit Card',
    category: 'debit_card',
    sub_category: 'Premium',
    annual_fee: 799,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Annual & Add-on Fee ₹799 + taxes (Free for 1st year); Damaged card replacement NIL',
      'FREE cash withdrawal & balance enquiry at ALL IDBI, non-IDBI domestic AND international ATMs (Savings & Current)',
      'Fuel surcharge waived on ₹400–₹5,000 transactions up to max ₹500',
    ],
    exclusions: ['3.5% cross-currency markup on international transactions; ₹20 decline fee abroad'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.idbi.bank.in/debit-card.aspx',
      annualFeeNote: '₹799 (Free 1st Yr)',
    },
    is_active: true,
  },
  {
    bank_name: 'IDBI Bank',
    product_name: 'IDBI Bank Platinum / RuPay Platinum / Classic Debit Card',
    category: 'debit_card',
    sub_category: 'UPI & Secured',
    annual_fee: 300,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Free 1st year; thereafter Platinum ₹400, RuPay Platinum & Gold ₹300, Classic/Women/Kids ₹220 + taxes',
      'Savings Accounts get NIL charges at other-bank domestic ATMs on Platinum & RuPay Platinum cards',
      'Fuel surcharge waiver up to ₹400 on Platinum (₹400–₹4,000 txns)',
    ],
    exclusions: ['International ATM withdrawal ₹140 / Balance enquiry ₹30 + 3.5% forex markup'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.idbi.bank.in/debit-card.aspx',
      annualFeeNote: '₹220–₹400 (Free 1st Yr)',
    },
    is_active: true,
  },
  // Karnataka Bank Debit Cards (update with Annexure-B + General Service Charges)
  {
    bank_name: 'Karnataka Bank',
    product_name: 'KBL MoneyPlant NCMC RuPay Select / Platinum Debit Card',
    category: 'debit_card',
    sub_category: 'UPI & Secured',
    annual_fee: 0,
    fee_waiver_spend_annual: 0,
    forex_markup_percent: 3.0,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'RuPay Select: ATM ₹1,00,000 & POS/E-com ₹5,00,000/day (No AMC for Privilege Ruby/Platinum/Salary-Executive; ₹1,000+GST general)',
      'Platinum Intl: ATM ₹75,000 & POS ₹2,00,000/day (No AMC on Privilege/Salary; ₹300+GST general)',
      'Classic Debit Card: ATM ₹25,000 & POS ₹75,000/day (Free 1st yr, ₹200+GST from 2nd yr); 3.00% forex markup',
    ],
    exclusions: ['Beyond 5 KBL / 3 Metro / 5 Non-Metro ATMs: ₹21 + GST/txn (free on Privilege/Salary)'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.karnatakabank.bank.in/personal/cards/debit-cards',
      annualFeeNote: '₹0 Privilege / ₹200–₹1k',
      dailyAtmLimit: '₹1,00,000',
      dailyPosLimit: '₹5,00,000',
    },
    is_active: true,
  },
  // RBL Bank Debit Cards (updated w/ Feb 10 2026 Schedule)
  {
    bank_name: 'RBL Bank',
    product_name: 'RBL Bank Visa / Master Platinum & Classic Debit Card',
    category: 'debit_card',
    sub_category: 'Shopping',
    annual_fee: 500,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Visa/Master Platinum: Rs. 500 p.a. (ATM Rs. 1,00,000 & POS Rs. 2,00,000/day)',
      'Visa Classic / Master Titanium: Rs. 250 p.a. (ATM Rs. 50,000 & POS Rs. 1,00,000/day); BSA RuPay Card: Free',
      'Free unlimited withdrawals at RBL ATMs + 5 free/mo at other bank ATMs (Classic Savings); 3.5% forex markup',
    ],
    exclusions: ['Beyond free ATM limit: Rs. 23 financial / Rs. 9.50 non-financial; Lost card Rs. 200'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.rbl.bank.in/personal-banking/cards/debit-cards',
      annualFeeNote: '₹250–₹500 (RuPay BSA Free)',
      dailyAtmLimit: '₹1,00,000',
      dailyPosLimit: '₹2,00,000',
    },
    is_active: true,
  },
  {
    bank_name: 'RBL Bank',
    product_name: 'RBL Bank Signature+ / Pinnacle / Crest Debit Card',
    category: 'debit_card',
    sub_category: 'Premium',
    annual_fee: 1000,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Crest: Rs. 2,000 issuance / Rs. 500 annual; Pinnacle: Rs. 3,000 issuance / Rs. 1,000 annual',
      'Signature+: Rs. 5,000 issuance / Rs. 1,500 annual; Enterprise: Rs. 7,500 issuance / Rs. 2,000 annual',
      '3.5% cross-currency markup on foreign currency spends; Rs. 25 international balance enquiry',
    ],
    exclusions: ['Issuance & annual fees apply per variant across Standard/Classic Savings'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.rbl.bank.in/personal-banking/cards/debit-cards',
      annualFeeNote: '₹500–₹2,000 p.a.',
    },
    is_active: true,
  },
  // Federal Bank Debit Cards (new!)
  {
    bank_name: 'Federal Bank',
    product_name: 'Federal Bank Standard Debit Card',
    category: 'debit_card',
    sub_category: 'Shopping',
    annual_fee: 1000,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Joining Fee ₹499 | Annual Maintenance Charge (AMC) ₹1,000 | Add-on / Replacement ₹1,000',
      '5 monthly free transactions at other bank ATMs (thereafter ₹23 financial, ₹12 non-financial)',
      'International ATM ₹125 financial / ₹25 non-financial; 3.50% forex markup & 1% + GST DCC fee',
    ],
    exclusions: ['Petrol/Railway POS surcharge: 2.50% or ₹10 min; Insufficient balance decline ₹25'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.federalbank.co.in/service-charges',
      annualFeeNote: '₹1,000 AMC (₹499 Join)',
    },
    is_active: true,
  },
  {
    bank_name: 'Federal Bank',
    product_name: 'Federal Bank Jupiter / FI Schemes Debit Card',
    category: 'debit_card',
    sub_category: 'UPI & Secured',
    annual_fee: 299,
    fee_waiver_spend_annual: null,
    forex_markup_percent: 3.5,
    lounge_access_domestic_per_quarter: 0,
    lounge_access_international_per_year: 0,
    reward_rate_percentage: null,
    key_features: [
      'Jupiter Co-branded Debit Card: Physical/Virtual AMC ₹299 (Plastic issuance ₹350; Metal Card issuance ₹9,999)',
      'FI Co-branded Debit Card: Physical issuance ₹299, Physical/Virtual Annual Fee ₹399',
      'International ATM withdrawal ₹200 + 3.50% forex markup (0% on select tiers per scheme) & 1% DCC',
    ],
    exclusions: ['ATM/Purchase decline charge ₹25 domestic / ₹200 international'],
    fee_details: {
      bankSector: 'Private Bank',
      sourceUrl: 'https://www.federalbank.co.in/service-charges',
      annualFeeNote: '₹299 (Jupiter) / ₹399 (FI)',
    },
    is_active: true,
  },
];

async function run() {
  console.log('=== Step 1: Fetching live ICICI & City Union Bank official Debit Card pages ===');
  const liveDocs: PrivateDocSpec[] = [];

  try {
    const iciciSchedule = await fetchLiveUrlText(
      'https://www.icici.bank.in/personal-banking/cards/debit-card/schedule-charges',
      /Schedule Charges of ICICI bank Debit card/i,
      /To enhance your experience/i
    );
    liveDocs.push({
      bankName: 'ICICI Bank',
      bankFolder: 'ICICI',
      subFolder: 'Savings-Accounts',
      fileName: 'icici-debit-card-schedule-of-charges.md',
      productName: 'ICICI Bank Debit Card Schedule of Charges and Service Fees',
      docType: 'fee_schedule',
      sourceUrl: 'https://www.icici.bank.in/personal-banking/cards/debit-card/schedule-charges',
      effectiveDate: '2026-06-21',
      textContent: iciciSchedule,
    });
    console.log(`✅ Fetched ICICI Schedule of Charges (${iciciSchedule.length} chars)`);
  } catch (e: any) {
    console.error('❌ ICICI Schedule fetch failed:', e.message);
  }

  try {
    const iciciLounge = await fetchLiveUrlText(
      'https://www.icici.bank.in/personal-banking/cards/debit-card/upcoming-changes-debit-card-features-and-charges',
      /Airport Lounge Access:/i,
      /To enhance your experience/i
    );
    liveDocs.push({
      bankName: 'ICICI Bank',
      bankFolder: 'ICICI',
      subFolder: 'Savings-Accounts',
      fileName: 'icici-debit-card-lounge-access-updates.md',
      productName: 'ICICI Bank Debit Card Airport Lounge Access Updates',
      docType: 'policy',
      sourceUrl: 'https://www.icici.bank.in/personal-banking/cards/debit-card/upcoming-changes-debit-card-features-and-charges',
      effectiveDate: '2024-10-01',
      textContent: iciciLounge,
    });
    console.log(`✅ Fetched ICICI Lounge Updates (${iciciLounge.length} chars)`);
  } catch (e: any) {
    console.error('❌ ICICI Lounge fetch failed:', e.message);
  }

  try {
    const cubDebit = await fetchLiveUrlText(
      'https://www.cityunionbank.com/debit-card-features-and-limits',
      /Debit Card Features and Limits/i,
      /Last Updated on:/i
    );
    liveDocs.push({
      bankName: 'City Union Bank',
      bankFolder: 'City-Union-Bank',
      subFolder: 'Savings-Accounts',
      fileName: 'cub-debit-card-features-and-limits.md',
      productName: 'City Union Bank Debit Card Features and Limits',
      docType: 'fee_schedule',
      sourceUrl: 'https://www.cityunionbank.bank.in/debit-card-features-and-limits',
      effectiveDate: '2026-09-16',
      textContent: cubDebit,
    });
    console.log(`✅ Fetched City Union Bank Debit Card Features (${cubDebit.length} chars)`);
  } catch (e: any) {
    console.error('❌ CUB Debit Card fetch failed:', e.message);
  }

  const allDocs = [...PDF_DOCS, ...liveDocs];
  console.log(`\n=== Step 2: Writing ${allDocs.length} markdown files & ingesting into Supabase pgvector ===`);

  for (const doc of allDocs) {
    const dir = path.join(KB_ROOT, 'Private-Banks', doc.bankFolder, doc.subFolder);
    fs.mkdirSync(dir, { recursive: true });
    const mdPath = path.join(dir, doc.fileName);
    const frontmatter = [
      '---',
      `title: "${doc.productName}"`,
      `bankName: "${doc.bankName}"`,
      `sector: "Private-Banks"`,
      `collection: "${doc.subFolder}"`,
      `sourceUrl: "${doc.sourceUrl}"`,
      `publicationDate: ${doc.effectiveDate ? `"${doc.effectiveDate}"` : 'null'}`,
      `effectiveDate: ${doc.effectiveDate ? `"${doc.effectiveDate}"` : 'null'}`,
      '---',
    ].join('\n');
    fs.writeFileSync(mdPath, `${frontmatter}\n${doc.textContent}\n`, 'utf8');

    try {
      const res = await IngestionService.ingestTextDocument({
        textContent: doc.textContent.slice(0, 45000),
        fileName: doc.fileName,
        bankName: doc.bankName,
        productName: doc.productName,
        docType: doc.docType,
        effectiveDate: doc.effectiveDate,
        sourceUrl: doc.sourceUrl,
      });
      console.log(`✅ [${doc.bankName}] ${doc.productName} -> chunks=${res.totalChunks} dup=${res.isDuplicate}`);
    } catch (err: any) {
      console.error(`❌ [${doc.bankName}] ${doc.productName}:`, err.message);
    }
  }

  console.log(`\n=== Step 3: Upserting ${PRIVATE_CARD_PRODUCTS.length} verified Private Bank cards into banking_products ===`);
  for (const card of PRIVATE_CARD_PRODUCTS) {
    const { error } = await supabase
      .from('banking_products')
      .upsert(card, { onConflict: 'bank_name,product_name' });
    if (error) {
      console.error(`❌ [${card.bank_name}] ${card.product_name}:`, error.message);
    } else {
      console.log(`✅ Upserted [${card.category}] ${card.bank_name} — ${card.product_name}`);
    }
  }

  console.log('\n🎉 Private Bank Debit Cards & CUB CSK/SRH ingestion completed!');
}

run();
