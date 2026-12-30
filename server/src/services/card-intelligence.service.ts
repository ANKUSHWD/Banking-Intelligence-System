import fs from 'fs';
import path from 'path';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { getEnv } from '../config/runtime-env.js';
import { supabase } from '../config/supabase.js';
import { CacheService } from './cache.service.js';
import { RetrievalService } from './retrieval.service.js';
import { PromptGuardService, SAFE_PROMPT_GUARD_REFUSAL } from './prompt-guard.service.js';
import { HybridSearchResult } from '../types/index.js';

function getGeminiKey(): string | undefined {
  const key = getEnv('GEMINI_API_KEY');
  return key && key !== 'MISSING_API_KEY' ? key : undefined;
}

function getGenAI(): GoogleGenerativeAI {
  return new GoogleGenerativeAI(getGeminiKey() || 'MISSING_API_KEY');
}

const INTEL_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3-flash-preview'];
const intelModelCooldownUntil = new Map<string, number>();
const GEMINI_PROFILE_TIMEOUT_MS = 9000;

function isDailyQuota429(err: any): boolean {
  const msg = String(err?.message || '');
  return (err?.status === 429 || /429|Too Many Requests/i.test(msg)) && /PerDay|retryDelay":"[0-9]{3,}s/i.test(msg);
}

function isTransientModelError(err: any): boolean {
  const msg = String(err?.message || '');
  return err?.status === 503 || err?.status === 429 || /503|Service Unavailable|429|Too Many Requests|high demand/i.test(msg);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
const CACHE_FILE = path.resolve(process.cwd(), 'data/card-intel-cache.json');
let cacheWriteLock = Promise.resolve();

export interface BenefitItem360 {
  id: string;
  title: string;
  summary: string;
  hasKnowledge: boolean;
  conditions: string;
  sourceDocTitle: string | null;
  pageNumber: number | null;
  effectiveDate: string | null;
}

export interface FeeItem360 {
  charge: string;
  details: string;
}

export interface MitcClause360 {
  topic: string;
  originalClause: string;
  simpleEnglishExplanation: string;
  hinglishExplanation: string;
  sourcePdf: string;
  pageNumber: number | null;
  lastUpdatedDate: string | null;
}

export interface DocumentLibraryEntry360 {
  category: string;
  documentId: string | null;
  title: string;
  actionType: 'view_pdf' | 'open_website';
  url: string | null;
  effectiveDate: string | null;
  lastVerifiedDate: string | null;
  totalPages: number | null;
}

export interface CardProfile360Payload {
  hero: {
    network: string;
    cardClassification: 'Secured' | 'Unsecured' | 'Debit Card' | 'Not specified';
    joiningFee: string;
    annualFee: string;
    applyUrl: string | null;
  };
  benefits: BenefitItem360[];
  feesAtoZ: FeeItem360[];
  mitcClauses: MitcClause360[];
  eligibility: {
    minimumAge: string;
    employmentRequirements: string;
    incomeRequirements: string;
    creditScoreRequirements: string;
    kycRequirements: string;
    classification: string;
    applicationProcess: string;
    requiredDocuments: string;
  };
  gallery: Array<{
    slot: 'front' | 'alternate' | 'app' | 'networkDesign';
    label: string;
    imageUrl: string | null;
    sourceUrl: string | null;
    usageRights: string | null;
  }>;
  rewardCalculatorRules: {
    baseRatePercent: number;
    pointValueInr: number;
    categoryEligibility: string;
    monthlyCap: string;
    exclusionsText: string;
    roundingRule: string;
    cardSpecificTerms: string;
  };
  documentLibrary: DocumentLibraryEntry360[];
  knowledgeGaps: string[];
  disclaimer: string;
}

const MITC_TOPICS = [
  'Card usage conditions',
  'Reward earning conditions',
  'Reward redemption conditions',
  'Excluded transactions',
  'Interest calculation',
  'Billing and payment rules',
  'Late payment rules',
  'Card cancellation',
  'Liability and customer protection',
  'Dispute resolution',
  'Changes to benefits',
  'Other applicable conditions',
];

const BENEFIT_SLOTS = [
  { id: 'card_rewards', title: 'Card rewards' },
  { id: 'shopping_rewards', title: 'Shopping rewards' },
  { id: 'upi_rewards', title: 'UPI rewards' },
  { id: 'travel', title: 'Travel' },
  { id: 'fuel', title: 'Fuel' },
  { id: 'milestones', title: 'Milestones' },
];

const OFFICIAL_BANK_URLS: Record<string, string> = {
  'Reserve Bank of India': 'https://www.rbi.org.in/',
  'State Bank of India': 'https://sbi.bank.in/',
  'Bank of Baroda': 'https://bankofbaroda.bank.in/',
  'Punjab National Bank': 'https://pnb.bank.in/',
  'Canara Bank': 'https://canarabank.com/',
  'Union Bank of India': 'https://www.unionbankofindia.bank.in/',
  'Bank of India': 'https://bankofindia.bank.in/',
  'Indian Bank': 'https://indianbank.bank.in/',
  'Bank of Maharashtra': 'https://bankofmaharashtra.bank.in/',
  'Central Bank of India': 'https://centralbank.bank.in/',
  'Indian Overseas Bank': 'https://www.iob.bank.in/',
  'UCO Bank': 'https://uco.bank.in/',
  'Punjab & Sind Bank': 'https://punjabandsind.bank.in/',
  'HDFC Bank': 'https://www.hdfcbank.com/',
  'ICICI Bank': 'https://www.icici.bank.in/',
  'Axis Bank': 'https://www.axis.bank.in/',
  'Kotak Mahindra Bank': 'https://www.kotak.com/',
  'IDFC FIRST Bank': 'https://www.idfcfirstbank.com/',
  'IndusInd Bank': 'https://www.indusind.bank.in/',
  'YES BANK': 'https://www.yesbank.in/',
  'Federal Bank': 'https://www.federalbank.co.in/',
  'RBL Bank': 'https://www.rblbank.com/',
  'Bandhan Bank': 'https://www.bandhan.bank.in/',
  'IDBI Bank': 'https://www.idbi.bank.in/',
  'South Indian Bank': 'https://www.southindianbank.com/',
  'Karnataka Bank': 'https://karnatakabank.com/',
  'City Union Bank': 'https://www.cityunionbank.com/',
};

let memProfileCache: Record<string, { sig: string; profile: CardProfile360Payload }> | null = null;

function readCache(): Record<string, { sig: string; profile: CardProfile360Payload }> {
  if (memProfileCache) return memProfileCache;
  try {
    if (!fs.existsSync(CACHE_FILE)) {
      memProfileCache = {};
      return memProfileCache;
    }
    memProfileCache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {};
    return memProfileCache!;
  } catch {
    memProfileCache = {};
    return memProfileCache;
  }
}

function writeCacheEntry(cardId: string, sig: string, profile: CardProfile360Payload) {
  const current = readCache();
  current[cardId] = { sig, profile };
  cacheWriteLock = cacheWriteLock.then(() => {
    try {
      fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      const tmp = `${CACHE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(current), 'utf8');
      fs.renameSync(tmp, CACHE_FILE);
    } catch (err: any) {
      console.warn('[CardIntelligence] Cache write skipped:', err.message);
    }
  });
}

function detectNetwork(card: any): string {
  const hay = `${card.product_name} ${(card.key_features || []).join(' ')} ${card.fee_details?.network || ''}`.toLowerCase();
  const nets: string[] = [];
  if (hay.includes('rupay') || card.sub_category?.toLowerCase().includes('upi')) nets.push('RuPay');
  if (hay.includes('visa')) nets.push('Visa');
  if (hay.includes('mastercard') || hay.includes('master card')) nets.push('Mastercard');
  if (hay.includes('amex') || hay.includes('american express')) nets.push('American Express');
  if (nets.length === 0) return card.category === 'debit_card' ? 'Visa / Mastercard / RuPay' : 'Not specified';
  return Array.from(new Set(nets)).join(' / ');
}

function detectClassification(card: any): 'Secured' | 'Unsecured' | 'Debit Card' | 'Not specified' {
  if (card.category === 'debit_card') return 'Debit Card';
  const hay = `${card.product_name} ${card.sub_category || ''} ${(card.key_features || []).join(' ')}`.toLowerCase();
  if (hay.includes('fixed deposit') || hay.includes('against fd') || hay.includes('swadhan') || hay.includes('secured')) {
    return 'Secured';
  }
  return 'Unsecured';
}

function formatAnnualFeeText(card: any): string {
  if (card.annual_fee === 0) return '₹0 (Lifetime Free)';
  if (card.annual_fee !== null && card.annual_fee !== undefined) {
    return `₹${Number(card.annual_fee).toLocaleString('en-IN')}${card.fee_details?.annualFeeNote ? ` (${card.fee_details.annualFeeNote})` : ' + applicable GST'}`;
  }
  return card.fee_details?.annualFeeNote || 'Not specified in structured catalog';
}

function buildDocumentLibrary(card: any, bankDocs: any[], rbiDocs: any[]): DocumentLibraryEntry360[] {
  const allRelevant = [...bankDocs, ...rbiDocs.slice(0, 3)];
  const findDoc = (matcher: RegExp) =>
    bankDocs.find((d) => matcher.test(`${d.product_name} ${d.doc_type}`)) || bankDocs[0] || null;

  const brochureDoc = findDoc(/feature|guide|policy|overview|catalog|card/i);
  const mitcDoc = findDoc(/mitc|most important|credit card/i);
  const feesDoc = findDoc(/fee|schedule|charge|tariff/i);
  const tncDoc = findDoc(/tnc|terms|condition|policy|rbi/i) || rbiDocs[0] || null;
  const rewardDoc = findDoc(/reward|loyalty|benefit|cashback|miles|lounge/i);

  const toEntry = (category: string, doc: any | null): DocumentLibraryEntry360 => ({
    category,
    documentId: doc?.id || null,
    title: doc ? `${doc.bank_name} — ${doc.product_name}` : 'Not ingested for this card yet',
    actionType: 'view_pdf',
    url: doc?.source_url || card.fee_details?.sourceUrl || OFFICIAL_BANK_URLS[card.bank_name] || null,
    effectiveDate: doc?.effective_date || null,
    lastVerifiedDate: doc?.updated_at ? String(doc.updated_at).slice(0, 10) : null,
    totalPages: doc?.total_pages || null,
  });

  const applyUrl = card.fee_details?.sourceUrl || OFFICIAL_BANK_URLS[card.bank_name] || null;
  const entries: DocumentLibraryEntry360[] = [
    toEntry('Product brochure', brochureDoc),
    toEntry('MITC', mitcDoc),
    toEntry('Fees and charges', feesDoc),
    toEntry('Terms and conditions', tncDoc),
    toEntry('Reward program terms', rewardDoc),
    {
      category: 'Application page',
      documentId: null,
      title: `${card.bank_name} — Official Card / Product Page`,
      actionType: 'open_website',
      url: applyUrl,
      effectiveDate: allRelevant[0]?.effective_date || null,
      lastVerifiedDate: card.updated_at ? String(card.updated_at).slice(0, 10) : null,
      totalPages: null,
    },
  ];
  return entries;
}

function buildDeterministicFallbackProfile(
  card: any,
  bankDocs: any[],
  rbiDocs: any[],
  chunks: HybridSearchResult[]
): CardProfile360Payload {
  const isDebit = card.category === 'debit_card';
  const network = detectNetwork(card);
  const classification = detectClassification(card);
  const features: string[] = Array.isArray(card.key_features) ? card.key_features : [];
  const exclusions: string[] = Array.isArray(card.exclusions) ? card.exclusions : [];
  const fd = card.fee_details || {};

  const firstChunk = chunks.find((c) => c.bank_name === card.bank_name) || chunks[0] || null;
  const srcName = firstChunk?.product_name || bankDocs[0]?.product_name || null;
  const srcDate = firstChunk?.metadata?.effectiveDate || bankDocs[0]?.effective_date || null;

  const findFeature = (re: RegExp) => features.filter((f) => re.test(f));
  const rewardFeats = findFeature(/reward|point|cashback|miles|edge|pt/i);
  const shopFeats = findFeature(/shop|amazon|flipkart|myntra|merchant|e-com|pos|partner/i);
  const upiFeats = findFeature(/upi|rupay|ncmc|scan|tap/i);
  const travelFeats = findFeature(/lounge|travel|flight|hotel|priority pass|airport|railway/i);
  const fuelFeats = findFeature(/fuel|petrol|surcharge|irctc/i);
  const milestoneFeats = findFeature(/milestone|waiv|voucher|spend|anniversary/i);

  const benefits: BenefitItem360[] = [
    {
      id: 'card_rewards',
      title: 'Card rewards',
      summary: card.reward_rate_percentage != null
        ? `~${card.reward_rate_percentage}% effective reward rate`
        : rewardFeats[0] || 'Not specified in currently ingested documents',
      hasKnowledge: rewardFeats.length > 0 || card.reward_rate_percentage != null,
      conditions: rewardFeats.length > 0 ? rewardFeats.join(' | ') : 'No verified reward earning terms ingested for this card yet.',
      sourceDocTitle: srcName,
      pageNumber: firstChunk?.page_number ?? null,
      effectiveDate: srcDate,
    },
    {
      id: 'shopping_rewards',
      title: 'Shopping rewards',
      summary: shopFeats[0] || 'No card-specific shopping partner offer ingested yet',
      hasKnowledge: shopFeats.length > 0,
      conditions: shopFeats.length > 0 ? shopFeats.join(' | ') : 'No verified shopping reward conditions ingested for this card yet.',
      sourceDocTitle: srcName,
      pageNumber: firstChunk?.page_number ?? null,
      effectiveDate: srcDate,
    },
    {
      id: 'upi_rewards',
      title: 'UPI rewards',
      summary: upiFeats[0] || (network.includes('RuPay') ? 'RuPay network compatible (check bank terms for UPI points)' : 'Not applicable / not specified for this card'),
      hasKnowledge: upiFeats.length > 0,
      conditions: upiFeats.length > 0 ? upiFeats.join(' | ') : 'No UPI reward schedule ingested for this card.',
      sourceDocTitle: srcName,
      pageNumber: firstChunk?.page_number ?? null,
      effectiveDate: srcDate,
    },
    {
      id: 'travel',
      title: 'Travel',
      summary:
        card.lounge_access_domestic_per_quarter > 0 || card.lounge_access_international_per_year > 0
          ? `Domestic: ${card.lounge_access_domestic_per_quarter || 0}/qtr · Intl: ${card.lounge_access_international_per_year || 0}/yr`
          : travelFeats[0] || 'No complimentary lounge access recorded',
      hasKnowledge: card.lounge_access_domestic_per_quarter > 0 || card.lounge_access_international_per_year > 0 || travelFeats.length > 0,
      conditions: travelFeats.length > 0 ? travelFeats.join(' | ') : fd.loungeNote || 'Subject to quarterly/spend eligibility where applicable.',
      sourceDocTitle: srcName,
      pageNumber: firstChunk?.page_number ?? null,
      effectiveDate: srcDate,
    },
    {
      id: 'fuel',
      title: 'Fuel',
      summary: fuelFeats[0] || 'Not specified in currently ingested documents',
      hasKnowledge: fuelFeats.length > 0,
      conditions: fuelFeats.length > 0 ? fuelFeats.join(' | ') : 'No fuel surcharge waiver terms ingested for this card yet.',
      sourceDocTitle: srcName,
      pageNumber: firstChunk?.page_number ?? null,
      effectiveDate: srcDate,
    },
    {
      id: 'milestones',
      title: 'Milestones',
      summary: card.fee_waiver_spend_annual
        ? `Annual fee waived at ₹${Number(card.fee_waiver_spend_annual).toLocaleString('en-IN')} spend`
        : milestoneFeats[0] || 'Not specified in currently ingested documents',
      hasKnowledge: Boolean(card.fee_waiver_spend_annual) || milestoneFeats.length > 0,
      conditions: milestoneFeats.length > 0
        ? milestoneFeats.join(' | ')
        : card.fee_waiver_spend_annual
        ? `Spend ₹${Number(card.fee_waiver_spend_annual).toLocaleString('en-IN')} in a card anniversary year for renewal fee waiver.`
        : 'No spending milestone benefits ingested for this card yet.',
      sourceDocTitle: srcName,
      pageNumber: firstChunk?.page_number ?? null,
      effectiveDate: srcDate,
    },
  ];

  const feesAtoZ: FeeItem360[] = [
    { charge: 'Joining fee', details: fd.joiningFee || fd.issuance_fee || fd.issuanceFee || 'Not specified in currently ingested documents' },
    { charge: 'Annual fee', details: formatAnnualFeeText(card) },
    {
      charge: 'Renewal fee',
      details: card.fee_waiver_spend_annual
        ? `${formatAnnualFeeText(card)} (Waived on ₹${Number(card.fee_waiver_spend_annual).toLocaleString('en-IN')} annual spend)`
        : fd.annualFeeNote || formatAnnualFeeText(card),
    },
    {
      charge: 'Finance charges',
      details: isDebit
        ? 'Not applicable (Debit card debits linked account directly)'
        : card.interest_rate_min != null
        ? `${card.interest_rate_min}%${card.interest_rate_max && card.interest_rate_max !== card.interest_rate_min ? ` – ${card.interest_rate_max}%` : ''} p.a. on revolving balance`
        : 'Not specified in currently ingested documents',
    },
    { charge: 'Late payment fee', details: isDebit ? 'Not applicable (Debit Card)' : fd.latePaymentFee || 'Not specified in currently ingested documents' },
    { charge: 'Cash advance fee', details: isDebit ? (fd.beyond_free_charge || 'ATM cash withdrawal fee per monthly free limit') : fd.cashAdvanceFee || 'Not specified in currently ingested documents' },
    { charge: 'Foreign currency markup', details: card.forex_markup_percent != null ? `${card.forex_markup_percent}% + applicable GST` : fd.forex_markup || 'Not specified in currently ingested documents' },
    { charge: 'Fuel surcharge', details: fuelFeats[0] || 'Not specified in currently ingested documents' },
    { charge: 'Over-limit fee', details: isDebit ? 'Not applicable (Debit Card)' : fd.overLimitFee || 'Not specified in currently ingested documents' },
    { charge: 'Card replacement', details: fd.replacementFee || 'Not specified in currently ingested documents' },
    { charge: 'EMI processing', details: fd.emiProcessingFee || 'Not specified in currently ingested documents' },
  ];

  const rbiChunk = chunks.find((c) => c.bank_name === 'Reserve Bank of India');
  const mitcClauses: MitcClause360[] = [
    {
      topic: 'Card usage conditions',
      originalClause: features.join('; ') || 'Refer to bank MITC for channel enablement and domestic/international defaults.',
      simpleEnglishExplanation: isDebit
        ? 'Card transactions debit directly from your linked bank account within daily ATM and POS/e-commerce limits.'
        : 'Card purchases draw against your sanctioned credit limit and must be repaid by the statement due date.',
      hinglishExplanation: isDebit
        ? 'Yeh debit card aapke bank account se seedha paisa katta hai, daily ATM aur POS limit ke andar.'
        : 'Credit limit ke andar kharch karein aur due date tak bill pay karein.',
      sourcePdf: srcName || `${card.bank_name} Official Terms`,
      pageNumber: firstChunk?.page_number ?? null,
      lastUpdatedDate: srcDate,
    },
    {
      topic: 'Excluded transactions',
      originalClause: exclusions.length > 0 ? exclusions.join(', ') : 'Refer to bank MITC reward exclusions list.',
      simpleEnglishExplanation: exclusions.length > 0
        ? `The following transaction categories do not earn rewards or count toward spend waivers: ${exclusions.join(', ')}.`
        : 'Standard excluded categories such as wallet loads, rent, fuel, or cash advances may apply per bank terms.',
      hinglishExplanation: exclusions.length > 0
        ? `In categories par reward points ya fee waiver count nahi hote: ${exclusions.join(', ')}.`
        : 'Wallet load, rent aur fuel jaisi categories par aam taur par reward points nahi milte.',
      sourcePdf: srcName || `${card.bank_name} Official Terms`,
      pageNumber: firstChunk?.page_number ?? null,
      lastUpdatedDate: srcDate,
    },
    ...(rbiChunk
      ? [
          {
            topic: 'Liability and customer protection',
            originalClause: rbiChunk.content.slice(0, 320),
            simpleEnglishExplanation:
              'Under RBI Master Directions on Credit Card and Debit Card issuance and conduct, banks must provide zero/limited liability protection upon prompt reporting of unauthorized transactions and follow strict billing/closure rules.',
            hinglishExplanation:
              'RBI rules ke hisaab se agar fraud transaction turant report karein toh customer liability limited ya zero hoti hai.',
            sourcePdf: `${rbiChunk.bank_name} — ${rbiChunk.product_name}`,
            pageNumber: rbiChunk.page_number,
            lastUpdatedDate: rbiChunk.metadata?.effectiveDate || null,
          },
        ]
      : []),
  ];

  const imgs = fd.images || {};
  const gallery = [
    { slot: 'front' as const, label: 'Front View', imageUrl: imgs.front?.url || null, sourceUrl: imgs.front?.sourceUrl || fd.sourceUrl || null, usageRights: imgs.front?.usageRights || null },
    { slot: 'alternate' as const, label: 'Alternate View', imageUrl: imgs.alternate?.url || null, sourceUrl: imgs.alternate?.sourceUrl || null, usageRights: imgs.alternate?.usageRights || null },
    { slot: 'app' as const, label: 'App Experience', imageUrl: imgs.app?.url || null, sourceUrl: imgs.app?.sourceUrl || null, usageRights: imgs.app?.usageRights || null },
    { slot: 'networkDesign' as const, label: 'Network & Card Design', imageUrl: imgs.networkDesign?.url || null, sourceUrl: imgs.networkDesign?.sourceUrl || null, usageRights: imgs.networkDesign?.usageRights || null },
  ];

  const gaps: string[] = [];
  if (chunks.filter((c) => c.bank_name === card.bank_name).length === 0) {
    gaps.push(`No card-specific MITC or tariff chunks are indexed in pgvector for ${card.bank_name} ${card.product_name}.`);
  }
  if (!fd.images?.front?.url) {
    gaps.push('Official card artwork image URLs are not yet attached in the database.');
  }

  return {
    hero: {
      network,
      cardClassification: classification,
      joiningFee: fd.joiningFee || fd.issuance_fee || fd.issuanceFee || 'Not specified',
      annualFee: formatAnnualFeeText(card),
      applyUrl: fd.sourceUrl || OFFICIAL_BANK_URLS[card.bank_name] || null,
    },
    benefits,
    feesAtoZ,
    mitcClauses,
    eligibility: {
      minimumAge: card.eligibility_criteria?.minimumAge || (isDebit ? 'Savings/Current account holder (10+ yrs for select minor cards)' : 'Not officially specified in ingested documents'),
      employmentRequirements: card.eligibility_criteria?.employment || 'Not officially specified in ingested documents',
      incomeRequirements: card.min_income_annual != null
        ? `₹${Number(card.min_income_annual).toLocaleString('en-IN')} / annum`
        : card.eligibility_criteria?.income || 'Not officially specified in ingested documents',
      creditScoreRequirements: isDebit
        ? 'Not required (Debit card is linked to bank account)'
        : card.eligibility_criteria?.creditScore || 'Not officially specified in ingested documents',
      kycRequirements: card.eligibility_criteria?.kyc || 'Standard RBI KYC verification (PAN, Aadhaar / OVD)',
      classification,
      applicationProcess: isDebit
        ? 'Apply while opening an eligible Savings/Current account or request via Internet/Mobile Banking or branch.'
        : 'Apply online via the official bank product portal or branch with KYC & income verification.',
      requiredDocuments: isDebit
        ? 'Active account KYC (PAN & Aadhaar / Officially Valid Document)'
        : 'Identity proof, Address proof, PAN Card, and Income proof (if required by bank)',
    },
    gallery,
    rewardCalculatorRules: {
      baseRatePercent: card.reward_rate_percentage != null ? Number(card.reward_rate_percentage) : 0,
      pointValueInr: isDebit ? 0.25 : card.reward_rate_percentage && card.reward_rate_percentage >= 2 ? 0.5 : 0.25,
      categoryEligibility: shopFeats[0] || rewardFeats[0] || 'Retail eligible merchant spends per bank terms',
      monthlyCap: fd.monthlyRewardCap || 'Per official bank monthly capping policy (see MITC)',
      exclusionsText: exclusions.length > 0 ? exclusions.join(', ') : 'Fuel, wallet loads, rent, government payments & EMI per bank MITC',
      roundingRule: 'Truncated / rounded down per transaction threshold specified by issuing bank',
      cardSpecificTerms: rewardFeats.join(' · ') || 'Subject to card-specific reward rules in MITC.',
    },
    documentLibrary: buildDocumentLibrary(card, bankDocs, rbiDocs),
    knowledgeGaps: gaps,
    disclaimer: 'AI explanation is not a replacement for the bank’s original terms.',
  };
}

async function generateGeminiStructuredProfile(
  card: any,
  fallback: CardProfile360Payload,
  chunks: HybridSearchResult[]
): Promise<CardProfile360Payload> {
  if (!getGeminiKey() || chunks.length === 0) return fallback;

  const chunksContext = chunks
    .slice(0, 12)
    .map(
      (c, idx) =>
        `[Doc #${idx + 1}] Bank: ${c.bank_name} | Product: ${c.product_name} | Page: ${c.page_number} | Effective: ${c.metadata?.effectiveDate || 'Verified'}\n${c.content}`
    )
    .join('\n\n---\n\n');

  const prompt = `
You are structuring a 360-degree banking research profile for ONE specific card strictly from verified data below.
STRICT ANTI-HALLUCINATION RULES:
- Use ONLY the Structured Catalog Record and Retrieved Official Chunks below.
- If a fee slab, minimum income, credit score, age, UPI reward, or monthly cap is NOT explicitly stated in the chunks or structured record, write "Not specified in currently ingested documents" (for eligibility/income/creditScore: "Not officially specified in ingested documents"). NEVER invent numbers like 750 CIBIL or ₹25,000 income!
- Distinguish bank-specific card terms from general RBI circulars.
- Keep "simpleEnglishExplanation" in clear, plain English (NO Hinglish words). Put Hindi/Hinglish ONLY inside "hinglishExplanation".

STRUCTURED CATALOG RECORD:
${JSON.stringify({
  bank_name: card.bank_name,
  product_name: card.product_name,
  category: card.category,
  sub_category: card.sub_category,
  annual_fee: card.annual_fee,
  fee_waiver_spend_annual: card.fee_waiver_spend_annual,
  interest_rate_min: card.interest_rate_min,
  interest_rate_max: card.interest_rate_max,
  forex_markup_percent: card.forex_markup_percent,
  lounge_access_domestic_per_quarter: card.lounge_access_domestic_per_quarter,
  lounge_access_international_per_year: card.lounge_access_international_per_year,
  reward_rate_percentage: card.reward_rate_percentage,
  min_income_annual: card.min_income_annual,
  key_features: card.key_features,
  exclusions: card.exclusions,
  fee_details: card.fee_details,
  eligibility_criteria: card.eligibility_criteria,
})}

RETRIEVED OFFICIAL KNOWLEDGE CHUNKS:
${chunksContext}

Output ONE valid raw JSON object (no markdown fences) with these exact keys:
{
  "hero": {
    "joiningFee": string,
    "cardClassification": "Secured" | "Unsecured" | "Debit Card" | "Not specified",
    "network": string
  },
  "benefits": [
    { "id": "card_rewards"|"shopping_rewards"|"upi_rewards"|"travel"|"fuel"|"milestones", "title": string, "summary": string, "hasKnowledge": boolean, "conditions": string, "sourceDocTitle": string|null, "pageNumber": number|null, "effectiveDate": string|null }
  ],
  "feesAtoZ": [
    { "charge": "Joining fee"|"Annual fee"|"Renewal fee"|"Finance charges"|"Late payment fee"|"Cash advance fee"|"Foreign currency markup"|"Fuel surcharge"|"Over-limit fee"|"Card replacement"|"EMI processing", "details": string }
  ],
  "mitcClauses": [
    { "topic": one of ${JSON.stringify(MITC_TOPICS)}, "originalClause": string, "simpleEnglishExplanation": string, "hinglishExplanation": string, "sourcePdf": string, "pageNumber": number|null, "lastUpdatedDate": string|null }
  ],
  "eligibility": {
    "minimumAge": string,
    "employmentRequirements": string,
    "incomeRequirements": string,
    "creditScoreRequirements": string,
    "kycRequirements": string,
    "classification": string,
    "applicationProcess": string,
    "requiredDocuments": string
  },
  "rewardCalculatorRules": {
    "baseRatePercent": number,
    "pointValueInr": number,
    "categoryEligibility": string,
    "monthlyCap": string,
    "exclusionsText": string,
    "roundingRule": string,
    "cardSpecificTerms": string
  }
}
Ensure "benefits" has all 6 slots (${BENEFIT_SLOTS.map((b) => b.id).join(', ')}), "feesAtoZ" has all 11 charges, and "mitcClauses" includes only topics supported by the retrieved chunks/record (minimum 4, up to 12).`;

  const now = Date.now();
  // Cap background structured extraction to at most 2 fast models with a bounded timeout so it never hangs
  for (const modelName of INTEL_MODELS.slice(0, 2)) {
    if ((intelModelCooldownUntil.get(modelName) || 0) > now) continue;
    try {
      const model = getGenAI().getGenerativeModel({ model: modelName });
      const res = await withTimeout(
        model.generateContent(prompt),
        GEMINI_PROFILE_TIMEOUT_MS,
        `CardIntelligence ${modelName}`
      );
      const raw = res.response.text().replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(raw);

      return {
        ...fallback,
        hero: {
          ...fallback.hero,
          joiningFee: parsed?.hero?.joiningFee || fallback.hero.joiningFee,
          network: parsed?.hero?.network || fallback.hero.network,
          cardClassification: parsed?.hero?.cardClassification || fallback.hero.cardClassification,
        },
        benefits: Array.isArray(parsed?.benefits) && parsed.benefits.length >= 6 ? parsed.benefits : fallback.benefits,
        feesAtoZ: Array.isArray(parsed?.feesAtoZ) && parsed.feesAtoZ.length >= 8 ? parsed.feesAtoZ : fallback.feesAtoZ,
        mitcClauses: Array.isArray(parsed?.mitcClauses) && parsed.mitcClauses.length > 0 ? parsed.mitcClauses : fallback.mitcClauses,
        eligibility: parsed?.eligibility ? { ...fallback.eligibility, ...parsed.eligibility } : fallback.eligibility,
        rewardCalculatorRules: parsed?.rewardCalculatorRules
          ? { ...fallback.rewardCalculatorRules, ...parsed.rewardCalculatorRules }
          : fallback.rewardCalculatorRules,
      };
    } catch (err: any) {
      if (isDailyQuota429(err)) {
        intelModelCooldownUntil.set(modelName, Date.now() + 10 * 60_000);
      } else if (isTransientModelError(err)) {
        // Brief cooldown avoids repeatedly stalling on an overloaded Gemini model
        intelModelCooldownUntil.set(modelName, Date.now() + 90_000);
      }
      console.warn(`[CardIntelligence] Model ${modelName} structured extraction failed (${err.message})`);
    }
  }

  return fallback;
}

const CARD_PROFILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h (auto-invalidated by `sig`)

export class CardIntelligenceService {
  private static findFamilyVariants(card: any, sameBankCards: any[]) {
    const cleanTokens = (name: string) =>
      name
        .toLowerCase()
        .replace(/credit card|debit card|bank|rupay|visa|mastercard|platinum|select/gi, ' ')
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3);

    const targetFamily = (card.fee_details?.variantFamily || '').toLowerCase();
    const myTokens = new Set(cleanTokens(card.product_name));

    const scored = sameBankCards.map((other) => {
      if (other.id === card.id) return { other, score: 1000 };
      let score = other.category === card.category ? 10 : 0;
      const otherFamily = (other.fee_details?.variantFamily || '').toLowerCase();
      if (targetFamily && otherFamily === targetFamily) score += 100;
      for (const tok of cleanTokens(other.product_name)) {
        if (myTokens.has(tok)) score += 20;
      }
      return { other, score };
    });

    return scored
      .filter((s) => s.score > 0 || s.other.id === card.id)
      .sort((a, b) => b.score - a.score || a.other.product_name.localeCompare(b.other.product_name))
      .slice(0, 6)
      .map((s) => s.other);
  }

  static async getCardProfile360(cardId: string, options: { enrich?: boolean } = {}) {
    const wantsEnrich = Boolean(options.enrich);
    const sharedCacheKey = `card_profile360:v1:${cardId}`;

    // Batch 1 (parallel): Layer 1 card row + RBI doc list + distributed AI-enriched cache check
    const [{ data: card, error }, { data: rbiDocs }, sharedHit] = await Promise.all([
      supabase
        .from('banking_products')
        .select('*')
        .in('category', ['credit_card', 'debit_card'])
        .eq('id', cardId)
        .maybeSingle(),
      supabase
        .from('documents')
        .select('id, bank_name, product_name, doc_type, source_url, effective_date, publication_date, version, total_pages, updated_at')
        .eq('bank_name', 'Reserve Bank of India')
        .order('updated_at', { ascending: false })
        .limit(5),
      CacheService.getJson<{ sig: string; profile: CardProfile360Payload }>(sharedCacheKey),
    ]);

    if (error) throw new Error(error.message);
    if (!card) return null;

    // Fast Layer 2 lookup via Postgres FTS + local KB runs in parallel with sibling cards & bank docs
    const chunks: HybridSearchResult[] = [];
    const seenIds = new Set<string>();
    const addChunks = (items: HybridSearchResult[]) => {
      for (const item of items) {
        const key = item.id || `${item.document_id}_${item.page_number}`;
        if (!seenIds.has(key)) {
          seenIds.add(key);
          chunks.push(item);
        }
      }
    };

    // Batch 2 (parallel): sibling variants + bank docs + fast keyword/FTS chunks
    const [{ data: sameBankCards }, { data: bankDocs }, kwBank, kwRbi] = await Promise.all([
      supabase
        .from('banking_products')
        .select('id, bank_name, product_name, category, sub_category, annual_fee, reward_rate_percentage, is_active')
        .eq('bank_name', card.bank_name)
        .in('category', ['credit_card', 'debit_card'])
        .eq('is_active', true),
      supabase
        .from('documents')
        .select('id, bank_name, product_name, doc_type, source_url, effective_date, publication_date, version, total_pages, updated_at')
        .eq('bank_name', card.bank_name)
        .order('updated_at', { ascending: false }),
      RetrievalService.searchKeywordFallback(
        `${card.bank_name} ${card.product_name} fees rewards lounge fuel exclusions eligibility`,
        { bankName: card.bank_name, matchCount: 6 }
      ).catch((err: any) => {
        console.warn('[CardIntelligence] Bank keyword chunk lookup warning:', err.message);
        return [] as HybridSearchResult[];
      }),
      RetrievalService.searchKeywordFallback(
        `credit card debit card issuance billing dispute liability protection`,
        { bankName: 'Reserve Bank of India', matchCount: 2 }
      ).catch(() => [] as HybridSearchResult[]),
    ]);

    const variants = this.findFamilyVariants(card, sameBankCards || [card]);
    const latestDocStamp = (bankDocs || [])[0]?.updated_at || 'none';
    const sig = `${card.id}:${card.updated_at}:${latestDocStamp}`;

    if (sharedHit.hit && sharedHit.value?.sig === sig && sharedHit.value?.profile) {
      return {
        card,
        variants,
        profile: sharedHit.value.profile,
        enriched: true,
        canEnrich: false,
      };
    }

    const cache = readCache();
    if (cache[card.id] && cache[card.id].sig === sig) {
      void CacheService.setJson(sharedCacheKey, cache[card.id], CARD_PROFILE_CACHE_TTL_MS);
      return {
        card,
        variants,
        profile: cache[card.id].profile,
        enriched: true,
        canEnrich: false,
      };
    }

    addChunks([...kwBank, ...kwRbi]);

    // Default initial open: return instant deterministic 360° profile without blocking on Gemini LLM
    if (!wantsEnrich) {
      const fastProfile = buildDeterministicFallbackProfile(card, bankDocs || [], rbiDocs || [], chunks);
      const canEnrich = Boolean(getGeminiKey() && chunks.length > 0);
      return {
        card,
        variants,
        profile: fastProfile,
        enriched: false,
        canEnrich,
      };
    }

    // Background ?enrich=1: supplement with dense hybrid search only if keyword hits are sparse
    if (chunks.filter((c) => c.bank_name === card.bank_name).length < 3) {
      try {
        const hybridRes = await withTimeout(
          RetrievalService.inspectHybridSearch(
            `${card.bank_name} ${card.product_name} fees charges rewards eligibility exclusions`,
            { bankName: card.bank_name, matchCount: 6 }
          ),
          4500,
          'Hybrid retrieval'
        );
        addChunks(hybridRes.results);
      } catch (err: any) {
        console.warn('[CardIntelligence] Hybrid retrieval fallback:', err.message);
      }
    }

    const fallback = buildDeterministicFallbackProfile(card, bankDocs || [], rbiDocs || [], chunks);
    const profile = await generateGeminiStructuredProfile(card, fallback, chunks);
    const didEnrich = profile !== fallback;

    if (didEnrich) {
      writeCacheEntry(card.id, sig, profile);
      await CacheService.setJson(sharedCacheKey, { sig, profile }, CARD_PROFILE_CACHE_TTL_MS);
    }
    return {
      card,
      variants,
      profile,
      enriched: didEnrich,
      canEnrich: false,
    };
  }

  static async getBenefitConditions(cardId: string, benefitTitle: string, preferredLanguage?: string) {
    const inputGuard = await PromptGuardService.inspectInput(benefitTitle);
    if (inputGuard.blocked) {
      return {
        benefitTitle,
        found: false,
        conditionsSummary: SAFE_PROMPT_GUARD_REFUSAL,
        citations: [],
      };
    }

    const { data: card, error } = await supabase
      .from('banking_products')
      .select('*')
      .in('category', ['credit_card', 'debit_card'])
      .eq('id', cardId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!card) return null;

    let chunks: HybridSearchResult[] = [];
    try {
      const searchRes = await RetrievalService.inspectHybridSearch(
        `${card.bank_name} ${card.product_name} ${benefitTitle} conditions caps eligibility exclusions`,
        { bankName: card.bank_name, matchCount: 5 }
      );
      chunks = searchRes.results || [];
    } catch (err: any) {
      chunks = RetrievalService.searchLocalKnowledgeBase(
        `${card.bank_name} ${card.product_name} ${benefitTitle} conditions`,
        { bankName: card.bank_name, matchCount: 5 }
      );
    }

    const citations = chunks.slice(0, 4).map((c) => ({
      bankName: c.bank_name,
      productName: c.product_name,
      pageNumber: c.page_number,
      sectionTitle: c.section_title,
      effectiveDate: c.metadata?.effectiveDate || null,
      sourceUrl: c.metadata?.sourceUrl || OFFICIAL_BANK_URLS[c.bank_name] || null,
      excerpt: c.content,
    }));

    const hasCardData =
      chunks.length > 0 ||
      (Array.isArray(card.key_features) &&
        card.key_features.some((f: string) =>
          f.toLowerCase().includes(benefitTitle.split(' ')[0].toLowerCase())
        ));

    const effectiveLang =
      preferredLanguage === 'Hindi'
        ? 'Hindi'
        : preferredLanguage === 'Hinglish'
        ? 'Hinglish'
        : 'English';

    if (!hasCardData) {
      const missingMsg =
        effectiveLang === 'Hindi'
          ? `${card.bank_name} ${card.product_name} के "${benefitTitle}" के लिए कोई सत्यापित आधिकारिक दस्तावेज़ अभी उपलब्ध नहीं है। कृपया सटीक शर्तों के लिए कार्ड का आधिकारिक ब्रोशर या एमआईटीसी (MITC) अपलोड करें।`
          : effectiveLang === 'Hinglish'
          ? `${card.bank_name} ${card.product_name} ke "${benefitTitle}" ke liye abhi koi verified official document database mein nahi hai. Exact shartein nikalne ke liye kripya official brochure ya MITC upload karein.`
          : `No verified official documentation is currently ingested for "${benefitTitle}" on ${card.bank_name} ${card.product_name}. Please upload the card's official brochure or MITC so BankIQ can extract exact conditions.`;
      return {
        benefitTitle,
        found: false,
        conditionsSummary: missingMsg,
        citations: [],
      };
    }

    let conditionsSummary = '';
    if (getGeminiKey() && chunks.length > 0) {
      const langDirective =
        effectiveLang === 'Hindi'
          ? 'Write your ENTIRE explanation strictly in pure Hindi (Devanagari script — शुद्ध हिन्दी).'
          : effectiveLang === 'Hinglish'
          ? 'Write your ENTIRE explanation strictly in natural conversational Hinglish (Roman script).'
          : 'Keep the explanation concise, accurate, and in clear English.';
      const prompt = `
Extract the EXACT conditions, caps, eligibility rules, and exclusions for "${benefitTitle}" on [${card.bank_name}] ${card.product_name}.
Use ONLY the verified excerpts and structured features below. If the excerpts do not actually mention "${benefitTitle}" for this card, state clearly that no verified conditions for this benefit exist in the retrieved excerpts.
${langDirective}

Structured Key Features: ${(card.key_features || []).join(' | ')}
Structured Exclusions: ${(card.exclusions || []).join(' | ')}

Retrieved Excerpts:
${chunks.map((c, i) => `[Page ${c.page_number} - ${c.product_name}]\n${c.content}`).join('\n\n---\n\n')}`;

      const now = Date.now();
      for (const modelName of INTEL_MODELS) {
        if ((intelModelCooldownUntil.get(modelName) || 0) > now) continue;
        try {
          const model = getGenAI().getGenerativeModel({ model: modelName });
          const r = await model.generateContent(prompt);
          conditionsSummary = r.response.text().trim();
          break;
        } catch (err: any) {
          if (isDailyQuota429(err)) {
            intelModelCooldownUntil.set(modelName, Date.now() + 10 * 60_000);
          }
        }
      }
    }

    if (!conditionsSummary) {
      conditionsSummary =
        chunks.length > 0
          ? chunks.map((c) => `[Page ${c.page_number} · ${c.product_name}] ${c.content.slice(0, 320)}`).join('\n\n')
          : (card.key_features || []).join('\n');
    }

    const outputGuard = await PromptGuardService.inspectOutput(conditionsSummary, benefitTitle);
    if (outputGuard.blocked) {
      return {
        benefitTitle,
        found: false,
        conditionsSummary: SAFE_PROMPT_GUARD_REFUSAL,
        citations: [],
      };
    }

    return {
      benefitTitle,
      found: true,
      conditionsSummary,
      citations,
    };
  }
}
