import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { IngestionService } from '../services/ingestion.service.js';
import { supabase } from '../config/supabase.js';
import { BankingDocType } from '../types/index.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const KB_ROOT = path.resolve(process.cwd(), '../BankIQ-Knowledge-Base');

interface BankTarget {
  name: string;
  folder: string;
  sector: 'Public-Banks' | 'Private-Banks';
  url: string;
}

const BANK_TARGETS: BankTarget[] = [
  // Public Sector Banks (12)
  { name: 'State Bank of India', folder: 'SBI', sector: 'Public-Banks', url: 'https://sbi.co.in/' },
  { name: 'Bank of Baroda', folder: 'Bank-of-Baroda', sector: 'Public-Banks', url: 'https://bankofbaroda.bank.in/' },
  { name: 'Punjab National Bank', folder: 'PNB', sector: 'Public-Banks', url: 'https://www.pnbindia.in/' },
  { name: 'Canara Bank', folder: 'Canara-Bank', sector: 'Public-Banks', url: 'https://canarabank.com/' },
  { name: 'Union Bank of India', folder: 'Union-Bank-of-India', sector: 'Public-Banks', url: 'https://www.unionbankofindia.bank.in/' },
  { name: 'Bank of India', folder: 'Bank-of-India', sector: 'Public-Banks', url: 'https://bankofindia.bank.in/' },
  { name: 'Indian Bank', folder: 'Indian-Bank', sector: 'Public-Banks', url: 'https://indianbank.bank.in/' },
  { name: 'Bank of Maharashtra', folder: 'Bank-of-Maharashtra', sector: 'Public-Banks', url: 'https://bankofmaharashtra.bank.in/' },
  { name: 'Central Bank of India', folder: 'Central-Bank-of-India', sector: 'Public-Banks', url: 'https://centralbank.bank.in/' },
  { name: 'Indian Overseas Bank', folder: 'Indian-Overseas-Bank', sector: 'Public-Banks', url: 'https://www.iob.bank.in/' },
  { name: 'UCO Bank', folder: 'UCO-Bank', sector: 'Public-Banks', url: 'https://ucobank.com/' },
  { name: 'Punjab & Sind Bank', folder: 'Punjab-and-Sind-Bank', sector: 'Public-Banks', url: 'https://punjabandsind.bank.in/' },

  // Private Sector Banks (14)
  { name: 'HDFC Bank', folder: 'HDFC', sector: 'Private-Banks', url: 'https://www.hdfcbank.com/' },
  { name: 'ICICI Bank', folder: 'ICICI', sector: 'Private-Banks', url: 'https://www.icicibank.com/' },
  { name: 'Axis Bank', folder: 'Axis', sector: 'Private-Banks', url: 'https://www.axisbank.com/' },
  { name: 'Kotak Mahindra Bank', folder: 'Kotak', sector: 'Private-Banks', url: 'https://www.kotak.com/' },
  { name: 'IDFC FIRST Bank', folder: 'IDFC-FIRST', sector: 'Private-Banks', url: 'https://www.idfcfirstbank.com/' },
  { name: 'IndusInd Bank', folder: 'IndusInd', sector: 'Private-Banks', url: 'https://www.indusind.bank.in/' },
  { name: 'YES BANK', folder: 'YES-BANK', sector: 'Private-Banks', url: 'https://www.yesbank.in/' },
  { name: 'Federal Bank', folder: 'Federal-Bank', sector: 'Private-Banks', url: 'https://www.federalbank.co.in/' },
  { name: 'RBL Bank', folder: 'RBL-Bank', sector: 'Private-Banks', url: 'https://www.rbl.bank.in/' },
  { name: 'Bandhan Bank', folder: 'Bandhan-Bank', sector: 'Private-Banks', url: 'https://www.bandhanbank.com/' },
  { name: 'IDBI Bank', folder: 'IDBI-Bank', sector: 'Private-Banks', url: 'https://www.idbibank.in/' },
  { name: 'South Indian Bank', folder: 'South-Indian-Bank', sector: 'Private-Banks', url: 'https://www.southindianbank.com/' },
  { name: 'Karnataka Bank', folder: 'Karnataka-Bank', sector: 'Private-Banks', url: 'https://karnatakabank.com/' },
  { name: 'City Union Bank', folder: 'City-Union-Bank', sector: 'Private-Banks', url: 'https://www.cityunionbank.com/' },
];

interface RbiDocSource {
  title: string;
  subFolder: string;
  fileName: string;
  url: string;
  docType: BankingDocType;
  version: string;
}

const RBI_SOURCES: RbiDocSource[] = [
  {
    title: 'RBI Commercial Banks – Credit Cards and Debit Cards: Issuance and Conduct Directions, 2025',
    subFolder: 'Credit-Card-Regulations',
    fileName: 'rbi-credit-debit-cards-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13155',
    docType: 'policy',
    version: 'RBI/DOR/2025-26/155',
  },
  {
    title: 'RBI Commercial Banks – Credit Facilities Directions, 2025 (Loans, Digital Lending & KFS)',
    subFolder: 'Loan-Regulations',
    fileName: 'rbi-credit-facilities-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/FS_Notification.aspx?Id=13156',
    docType: 'policy',
    version: 'RBI/DOR/2025-26/154',
  },
  {
    title: 'RBI Commercial Banks – Responsible Business Conduct Directions, 2025 (Fair Practices, KFS & Customer Protection)',
    subFolder: 'Customer-Protection',
    fileName: 'rbi-responsible-business-conduct-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13140',
    docType: 'policy',
    version: 'RBI/2025-26/170',
  },
  {
    title: 'RBI Commercial Banks – Know Your Customer (KYC) Directions, 2025',
    subFolder: 'KYC-Guidelines',
    fileName: 'rbi-kyc-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13141',
    docType: 'policy',
    version: 'RBI/DOR/2025-26/169',
  },
  {
    title: 'RBI Commercial Banks – Credit Information Reporting Directions, 2025',
    subFolder: 'Credit-Reporting',
    fileName: 'rbi-credit-information-reporting-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13154',
    docType: 'policy',
    version: 'RBI/DOR/2025-26/156',
  },
  {
    title: 'RBI Commercial Banks – Interest Rates on Advances Directions, 2025',
    subFolder: 'Loan-Regulations',
    fileName: 'rbi-interest-rates-on-advances-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13149',
    docType: 'policy',
    version: 'RBI/DOR/2025-26/161',
  },
  {
    title: 'RBI Commercial Banks – Interest Rate on Deposits Directions, 2025',
    subFolder: 'Interest-Rate-Regulations',
    fileName: 'rbi-interest-rate-on-deposits-directions-2025.md',
    url: 'https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13157',
    docType: 'policy',
    version: 'RBI/DOR/2025-26/153',
  },
  {
    title: 'RBI Regulatory Measures Annex 3 (Internal Ombudsman & Domestic Regulatory Measures)',
    subFolder: 'Ombudsman-Grievance',
    fileName: 'rbi-regulatory-measures-annex3-june-2024.md',
    url: 'https://www.rbi.org.in/Scripts/PublicationReportDetails.aspx?ID=1274',
    docType: 'policy',
    version: 'RBI-Report-ID-1274',
  },
];

interface CollectionRule {
  folder: string;
  docType: BankingDocType;
  regex: RegExp;
  excludeRegex?: RegExp;
  maxLinks: number;
}

const BANK_COLLECTION_RULES: CollectionRule[] = [
  {
    folder: 'Credit-Cards',
    docType: 'brochure',
    regex: /\b(credit[\s-]?cards?|card-offers|regalia|infinia|millennia|simplyclick|simplysave|platinum-card|cashback-card|coral|rubyx|sapphiro|aurum|magnus|atlas|select-credit)\b/i,
    excludeRegex: /debit[\s-]?card|prepaid|forex[\s-]?card|gift[\s-]?card|login|apply-now|netbanking/i,
    maxLinks: 2,
  },
  {
    folder: 'Loans',
    docType: 'brochure',
    regex: /\b(home[\s-]?loan|personal[\s-]?loan|car[\s-]?loan|auto[\s-]?loan|vehicle[\s-]?loan|education[\s-]?loan|gold[\s-]?loan|loan[\s-]?against[\s-]?property|business[\s-]?loan|msme[\s-]?loan|loans)\b/i,
    excludeRegex: /login|calculator|emi|apply|track|status/i,
    maxLinks: 2,
  },
  {
    folder: 'Interest-Rates',
    docType: 'fee_schedule',
    regex: /\b(interest[\s-]?rate|deposit[\s-]?rate|fd[\s-]?rate|fixed[\s-]?deposit|recurring[\s-]?deposit|mclr|repo[\s-]?linked|eblr|savings[\s-]?rate)\b/i,
    excludeRegex: /login|calculator/i,
    maxLinks: 2,
  },
  {
    folder: 'Fees-Charges',
    docType: 'fee_schedule',
    regex: /\b(service[\s-]?charge|schedule[\s-]?of[\s-]?charge|fees?[\s-]?(?:and|&)?[\s-]?charges?|tariff|mitc|most[\s-]?important[\s-]?terms)\b/i,
    excludeRegex: /login|apply/i,
    maxLinks: 2,
  },
  {
    folder: 'Savings-Accounts',
    docType: 'brochure',
    regex: /\b(savings[\s-]?account|salary[\s-]?account|current[\s-]?account|debit[\s-]?card|zero[\s-]?balance|bsbda)\b/i,
    excludeRegex: /login|apply|netbanking/i,
    maxLinks: 2,
  },
  {
    folder: 'Offers-Perks',
    docType: 'brochure',
    regex: /\b(offers?|cashback|rewards?|lounge|dining|deals|perks)\b/i,
    excludeRegex: /login|apply/i,
    maxLinks: 1,
  },
  {
    folder: 'Terms-Conditions',
    docType: 'terms_conditions',
    regex: /\b(grievance|ombudsman|fair[\s-]?practice|customer[\s-]?care|kyc|know[\s-]?your[\s-]?customer|terms[\s-]?(?:and|&)?[\s-]?conditions?|faq|key[\s-]?fact|kfs|citizen[\s-]?charter|policy|unauthorised)\b/i,
    excludeRegex: /cookie|privacy|sitemap|career|tender|login/i,
    maxLinks: 2,
  },
];

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

function parseHumanDateToIso(raw: string): string | null {
  const cleaned = raw.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  // Match "November 28, 2025" or "Nov 28 2025"
  let m = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2})\s+(\d{4})$/);
  if (m && MONTHS[m[1].toLowerCase()]) {
    return `${m[3]}-${MONTHS[m[1].toLowerCase()]}-${m[2].padStart(2, '0')}`;
  }
  // Match "27 Jun 2024" or "01 October 2026"
  m = cleaned.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    return `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  }
  // Match "2025-11-28"
  m = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return cleaned;
  // Match "01/10/2026" or "01-10-2026" (DD/MM/YYYY)
  m = cleaned.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

function extractDatesFromText(text: string): { publicationDate: string | null; effectiveDate: string | null } {
  const sample = text.slice(0, 5000);
  let publicationDate: string | null = null;
  let effectiveDate: string | null = null;

  const pubMatch = sample.match(/(?:Date\s*:\s*|Published\s*(?:on)?\s*:?\s*)([A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/i);
  if (pubMatch) publicationDate = parseHumanDateToIso(pubMatch[1]);

  const effMatch = sample.match(/(?:Updated\s+as\s+on|Effective\s+(?:from|date)?|w\.e\.f\.?)\s*:?\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/i);
  if (effMatch) effectiveDate = parseHumanDateToIso(effMatch[1]);

  if (!publicationDate) {
    const anyDate = sample.match(/\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+202\d|\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+202\d)\b/i);
    if (anyDate) publicationDate = parseHumanDateToIso(anyDate[1]);
  }

  return {
    publicationDate,
    effectiveDate: effectiveDate || publicationDate,
  };
}

function htmlToCleanText(html: string, isRbi = false): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();

  let targetHtml = html;
  if (isRbi) {
    const dsIdx = html.indexOf('<div id="doublescroll"');
    if (dsIdx > -1) {
      targetHtml = html.slice(dsIdx);
    } else {
      const altIdx = html.search(/RBI\/DOR\/202|Reserve Bank of India \(Commercial Banks/i);
      if (altIdx > -1) targetHtml = html.slice(Math.max(0, altIdx - 400));
    }
    const footerIdx = targetHtml.search(/<div[^>]+class=["'][^"']*footer/i);
    if (footerIdx > -1) targetHtml = targetHtml.slice(0, footerIdx);
  } else {
    const mainMatch = html.match(/<main[\s\S]*?<\/main>/i);
    if (mainMatch && mainMatch[0].length > 800) {
      targetHtml = mainMatch[0];
    }
  }

  const cleaned = targetHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<\/(?:p|div|li|tr|h1|h2|h3|h4|h5|h6|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<td[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&ndash;/gi, '-')
    .replace(/&mdash;/gi, '—')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&#8377;|&#x20b9;/gi, '₹')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text: cleaned };
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'page';
}

function writeKbMarkdown(relPath: string, metadata: Record<string, any>, body: string): string {
  const fullPath = path.join(KB_ROOT, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const frontmatter = [
    '---',
    ...Object.entries(metadata).map(([k, v]) => `${k}: ${JSON.stringify(v)}`),
    '---',
    '',
  ].join('\n');
  fs.writeFileSync(fullPath, `${frontmatter}${body}\n`, 'utf8');
  return fullPath;
}

async function fetchHtml(url: string, timeoutMs = 15000): Promise<{ status: number; finalUrl: string; html: string }> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = await res.text();
  const finalUrl = res.url || url;

  // Follow client meta-refresh redirects (e.g., sbi.co.in -> sbi.bank.in)
  if (res.status < 400 && html.length < 15000) {
    const refreshMatch = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'\s>]+)/i);
    if (refreshMatch?.[1]) {
      const nextUrl = new URL(refreshMatch[1].trim(), finalUrl).toString();
      if (nextUrl !== finalUrl) {
        const res2 = await fetch(nextUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        return { status: res2.status, finalUrl: res2.url || nextUrl, html: await res2.text() };
      }
    }
  }

  return { status: res.status, finalUrl, html };
}

function getBrandRoot(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')[0];
}

function extractInternalLinks(html: string, baseUrl: string): Array<{ url: string; label: string }> {
  const base = new URL(baseUrl);
  const baseHost = base.hostname.replace(/^www\./i, '');
  const baseBrand = getBrandRoot(baseHost);
  const seen = new Set<string>();
  const out: Array<{ url: string; label: string }> = [];

  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi)) {
    const rawHref = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
      continue;
    }
    let resolved: URL;
    try {
      resolved = new URL(rawHref, base);
    } catch {
      continue;
    }
    const targetHost = resolved.hostname.replace(/^www\./i, '');
    if (targetHost !== baseHost && getBrandRoot(targetHost) !== baseBrand) continue;
    if (/\.(?:jpg|jpeg|png|gif|webp|svg|css|js|ico|mp4|zip)$/i.test(resolved.pathname)) continue;
    resolved.hash = '';
    const cleanUrl = resolved.toString();
    if (seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);

    const label = (m[4] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    out.push({ url: cleanUrl, label });
  }
  return out;
}

interface ExtractedDocRecord {
  relPath: string;
  bankName: string;
  sector: string;
  collection: string;
  productName: string;
  docType: BankingDocType;
  sourceUrl: string;
  publicationDate: string | null;
  effectiveDate: string | null;
  version: string;
  textContent: string;
}

function extractVerifiedNumbersFromBankText(
  bankName: string,
  collection: string,
  productName: string,
  sourceUrl: string,
  effectiveDate: string | null,
  text: string
) {
  const rates = [...text.matchAll(/(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:p\.?a\.?|per annum|interest|apr|cashback)?/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => n > 0 && n <= 55);

  const fees = [...text.matchAll(/(?:₹|Rs\.?|INR)\s*([\d,]{2,8})(?:\s*(?:\+\s*GST|per annum|p\.a\.|joining|annual))?/gi)]
    .map((m) => Number(m[1].replace(/,/g, '')))
    .filter((n) => n >= 50 && n <= 10000000);

  return {
    bankName,
    collection,
    productName,
    sourceUrl,
    effectiveDate,
    observedRatesPercent: [...new Set(rates)].slice(0, 12),
    observedInrAmounts: [...new Set(fees)].slice(0, 12),
  };
}

function loadDocsFromDisk(): ExtractedDocRecord[] {
  const loaded: ExtractedDocRecord[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'Structured-Data') walk(full);
      } else if (entry.name.endsWith('.md') && entry.name !== 'overview.md') {
        const raw = fs.readFileSync(full, 'utf8');
        const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
        if (!fmMatch) continue;
        const meta: Record<string, any> = {};
        for (const line of fmMatch[1].split(/\r?\n/)) {
          const colon = line.indexOf(':');
          if (colon === -1) continue;
          const k = line.slice(0, colon).trim();
          try {
            meta[k] = JSON.parse(line.slice(colon + 1).trim());
          } catch {
            meta[k] = line.slice(colon + 1).trim();
          }
        }
        const relPath = path.relative(KB_ROOT, full).replace(/\\/g, '/');
        const sector = relPath.split('/')[0] || 'Other';
        const collection = meta.collection || relPath.split('/')[2] || 'General';
        const docType: BankingDocType =
          sector === 'RBI' || collection === 'Terms-Conditions'
            ? 'policy'
            : collection === 'Fees-Charges' || collection === 'Interest-Rates'
            ? 'fee_schedule'
            : 'brochure';

        loaded.push({
          relPath,
          bankName: meta.bankName === 'Department of Financial Services (Ministry of Finance)'
            ? 'Reserve Bank of India'
            : meta.bankName || 'Unknown Bank',
          sector,
          collection,
          productName: (meta.title || path.basename(full, '.md')).replace(/&amp;/gi, '&'),
          docType,
          sourceUrl: meta.sourceUrl || '',
          publicationDate: meta.publicationDate || null,
          effectiveDate: meta.effectiveDate || null,
          version: meta.version || (sector === 'RBI' ? 'RBI-2026' : 'web-2026'),
          textContent: fmMatch[2].trim(),
        });
      }
    }
  }
  walk(KB_ROOT);
  return loaded;
}

async function runCrawlAndIngest() {
  const args = new Set(process.argv.slice(2));
  const crawlOnly = args.has('--crawl-only');
  const ingestFromDisk = args.has('--ingest-from-disk');
  const maxIngestDocs = Number(process.env.KB_MAX_INGEST_DOCS || '250');

  console.log(`\n=============================================================`);
  console.log(`🏛️  BankIQ Knowledge Base Crawler & Ingestor`);
  console.log(`   Root: ${KB_ROOT}`);
  console.log(`   Mode: ${ingestFromDisk ? 'Ingest Existing KB From Disk -> Supabase' : crawlOnly ? 'Crawl & Organize Only' : 'Crawl + Organize + Ingest to Supabase'}`);
  console.log(`=============================================================\n`);

  if (ingestFromDisk) {
    const diskDocs = loadDocsFromDisk();
    console.log(`📂 Loaded ${diskDocs.length} organized Knowledge Base documents from disk.`);
    await ingestDocsList(diskDocs, maxIngestDocs);
    return;
  }

  fs.mkdirSync(KB_ROOT, { recursive: true });
  fs.mkdirSync(path.join(KB_ROOT, 'Structured-Data'), { recursive: true });

  const docsToIngest: ExtractedDocRecord[] = [];
  const report: any = {
    crawledAt: new Date().toISOString(),
    rbiSources: [],
    dfsSources: [],
    banks: [],
  };

  // 1. Crawl Official RBI Sources
  console.log('--- [1/3] Fetching Official RBI Regulatory Directions ---');
  for (const rbi of RBI_SOURCES) {
    try {
      const { status, html } = await fetchHtml(rbi.url, 20000);
      if (status >= 400) throw new Error(`HTTP ${status}`);
      const { text } = htmlToCleanText(html, true);
      if (text.length < 300) throw new Error(`Too little text extracted (${text.length} chars)`);

      const dates = extractDatesFromText(text);
      const relPath = `RBI/${rbi.subFolder}/${rbi.fileName}`;
      writeKbMarkdown(relPath, {
        title: rbi.title,
        bankName: 'Reserve Bank of India',
        collection: rbi.subFolder,
        sourceUrl: rbi.url,
        version: rbi.version,
        publicationDate: dates.publicationDate,
        effectiveDate: dates.effectiveDate,
      }, text);

      docsToIngest.push({
        relPath,
        bankName: 'Reserve Bank of India',
        sector: 'RBI',
        collection: rbi.subFolder,
        productName: rbi.title,
        docType: rbi.docType,
        sourceUrl: rbi.url,
        publicationDate: dates.publicationDate,
        effectiveDate: dates.effectiveDate,
        version: rbi.version,
        textContent: text,
      });

      report.rbiSources.push({ title: rbi.title, url: rbi.url, status: 'ok', chars: text.length, ...dates, relPath });
      console.log(`✅ [RBI] ${rbi.subFolder}/${rbi.fileName} (${text.length.toLocaleString()} chars, date=${dates.effectiveDate || 'N/A'})`);
    } catch (err: any) {
      report.rbiSources.push({ title: rbi.title, url: rbi.url, status: 'failed', error: err.message });
      console.warn(`⚠️ [RBI] Failed ${rbi.url}: ${err.message}`);
    }
  }

  // 2. Crawl Department of Financial Services (Ministry of Finance)
  console.log('\n--- [2/3] Fetching Department of Financial Services (financialservices.gov.in) ---');
  try {
    const dfsRootUrl = 'https://financialservices.gov.in/banking';
    const { status, html } = await fetchHtml(dfsRootUrl, 15000);
    if (status < 400) {
      const { title, text } = htmlToCleanText(html, false);
      const dates = extractDatesFromText(text);
      const relPath = 'RBI/DFS-Government-Policy/dfs-banking-overview.md';
      writeKbMarkdown(relPath, {
        title: title || 'Department of Financial Services - Banking',
        bankName: 'Department of Financial Services (Ministry of Finance)',
        collection: 'DFS-Government-Policy',
        sourceUrl: dfsRootUrl,
        publicationDate: dates.publicationDate,
        effectiveDate: dates.effectiveDate,
      }, text);
      docsToIngest.push({
        relPath,
        bankName: 'Reserve Bank of India',
        sector: 'RBI',
        collection: 'DFS-Government-Policy',
        productName: 'DFS Ministry of Finance Banking Policy & Schemes',
        docType: 'policy',
        sourceUrl: dfsRootUrl,
        publicationDate: dates.publicationDate,
        effectiveDate: dates.effectiveDate,
        version: 'DFS-Gov-In',
        textContent: text,
      });
      report.dfsSources.push({ url: dfsRootUrl, status: 'ok', chars: text.length, relPath });
      console.log(`✅ [DFS] dfs-banking-overview.md (${text.length.toLocaleString()} chars)`);

      const subLinks = extractInternalLinks(html, dfsRootUrl)
        .filter((l) => /banking|scheme|financial-inclusion|acts-and-policies|kisan|jan-dhan|mudra|ombudsman/i.test(l.url + ' ' + l.label))
        .slice(0, 4);
      for (const sl of subLinks) {
        try {
          const subRes = await fetchHtml(sl.url, 12000);
          if (subRes.status >= 400) continue;
          const parsedSub = htmlToCleanText(subRes.html, false);
          if (parsedSub.text.length < 200) continue;
          const subDates = extractDatesFromText(parsedSub.text);
          const subFile = `${slugify(sl.label || parsedSub.title)}.md`;
          const subRel = `RBI/DFS-Government-Policy/${subFile}`;
          writeKbMarkdown(subRel, {
            title: parsedSub.title || sl.label,
            bankName: 'Department of Financial Services (Ministry of Finance)',
            collection: 'DFS-Government-Policy',
            sourceUrl: sl.url,
            publicationDate: subDates.publicationDate,
            effectiveDate: subDates.effectiveDate,
          }, parsedSub.text);
          docsToIngest.push({
            relPath: subRel,
            bankName: 'Reserve Bank of India',
            sector: 'RBI',
            collection: 'DFS-Government-Policy',
            productName: parsedSub.title || sl.label || 'DFS Banking Policy',
            docType: 'policy',
            sourceUrl: sl.url,
            publicationDate: subDates.publicationDate,
            effectiveDate: subDates.effectiveDate,
            version: 'DFS-Gov-In',
            textContent: parsedSub.text,
          });
          report.dfsSources.push({ url: sl.url, status: 'ok', chars: parsedSub.text.length, relPath: subRel });
        } catch {
          // skip failed subpage
        }
      }
    }
  } catch (dfsErr: any) {
    report.dfsSources.push({ url: 'https://financialservices.gov.in/banking', status: 'failed', error: dfsErr.message });
    console.warn(`⚠️ [DFS] Failed: ${dfsErr.message}`);
  }

  // 3. Crawl all 26 Public & Private Sector Banks
  console.log('\n--- [3/3] Crawling Public & Private Sector Banks ---');
  const structuredObservations: any[] = [];
  const banksCatalog: any[] = [];

  for (const bank of BANK_TARGETS) {
    const bankSummary: any = {
      name: bank.name,
      sector: bank.sector,
      folder: bank.folder,
      url: bank.url,
      status: 'unknown',
      discoveredCollections: {},
      ingestedFiles: [],
      note: '',
    };

    try {
      const home = await fetchHtml(bank.url, 15000);
      const isAntiBotPage =
        home.status === 403 ||
        (home.html.length < 40000 &&
          /just a moment|cloudflare|radware block page|botmanager|attention required|verify you are human/i.test(home.html));
      if (isAntiBotPage) {
        bankSummary.status = 'blocked_antibot';
        bankSummary.note = `HTTP ${home.status} anti-bot protection encountered; skipped without bypassing.`;
        report.banks.push(bankSummary);
        banksCatalog.push(bankSummary);
        console.warn(`🚫 [${bank.name}] ${bankSummary.note}`);
        continue;
      }
      if (home.status >= 400) {
        bankSummary.status = `http_${home.status}`;
        bankSummary.note = `Homepage returned HTTP ${home.status}`;
        report.banks.push(bankSummary);
        banksCatalog.push(bankSummary);
        console.warn(`⚠️ [${bank.name}] ${bankSummary.note}`);
        continue;
      }

      const links = extractInternalLinks(home.html, home.finalUrl);
      if (links.length < 5) {
        bankSummary.status = 'js_rendered_shell';
        bankSummary.note = `Static HTML returned only ${links.length} links (client-side SPA shell); cannot extract static product pages via HTTP fetch alone.`;
        report.banks.push(bankSummary);
        banksCatalog.push(bankSummary);
        console.warn(`⚠️ [${bank.name}] ${bankSummary.note}`);
        continue;
      }

      bankSummary.status = 'accessible';

      // Save clean homepage overview
      const homeClean = htmlToCleanText(home.html, false);
      if (homeClean.text.length >= 200) {
        const homeDates = extractDatesFromText(homeClean.text);
        const relHome = `${bank.sector}/${bank.folder}/overview.md`;
        writeKbMarkdown(relHome, {
          title: homeClean.title || `${bank.name} Official Overview`,
          bankName: bank.name,
          sector: bank.sector,
          collection: 'Overview',
          sourceUrl: home.finalUrl,
          publicationDate: homeDates.publicationDate,
          effectiveDate: homeDates.effectiveDate,
        }, homeClean.text.slice(0, 25000));
        bankSummary.ingestedFiles.push(relHome);
      }

      // Discover & fetch real pages per collection (only collections that actually exist!)
      const seenUrls = new Set<string>();
      for (const rule of BANK_COLLECTION_RULES) {
        const matched = links
          .filter((l) => {
            if (seenUrls.has(l.url)) return false;
            const hay = `${l.url} ${l.label}`;
            if (rule.excludeRegex && rule.excludeRegex.test(hay)) return false;
            return rule.regex.test(hay);
          })
          .slice(0, rule.maxLinks);

        if (matched.length === 0) continue;
        bankSummary.discoveredCollections[rule.folder] = matched.map((m) => m.url);

        for (const target of matched) {
          seenUrls.add(target.url);
          try {
            const sub = await fetchHtml(target.url, 12000);
            if (sub.status >= 400) continue;
            const parsed = htmlToCleanText(sub.html, false);
            if (parsed.text.length < 250) continue;

            const dates = extractDatesFromText(parsed.text);
            const productTitle = (target.label && target.label.length > 3 ? target.label : parsed.title || rule.folder).slice(0, 120);
            const fileName = `${slugify(productTitle)}.md`;
            const relPath = `${bank.sector}/${bank.folder}/${rule.folder}/${fileName}`;

            writeKbMarkdown(relPath, {
              title: productTitle,
              bankName: bank.name,
              sector: bank.sector,
              collection: rule.folder,
              sourceUrl: sub.finalUrl,
              publicationDate: dates.publicationDate,
              effectiveDate: dates.effectiveDate,
            }, parsed.text.slice(0, 45000));

            docsToIngest.push({
              relPath,
              bankName: bank.name,
              sector: bank.sector,
              collection: rule.folder,
              productName: productTitle,
              docType: rule.docType,
              sourceUrl: sub.finalUrl,
              publicationDate: dates.publicationDate,
              effectiveDate: dates.effectiveDate,
              version: 'web-2026',
              textContent: parsed.text.slice(0, 45000),
            });

            structuredObservations.push(
              extractVerifiedNumbersFromBankText(
                bank.name,
                rule.folder,
                productTitle,
                sub.finalUrl,
                dates.effectiveDate,
                parsed.text
              )
            );
            bankSummary.ingestedFiles.push(relPath);
          } catch {
            // skip individual timed-out subpage
          }
        }
      }

      report.banks.push(bankSummary);
      banksCatalog.push(bankSummary);
      console.log(`✅ [${bank.name}] Collections: ${Object.keys(bankSummary.discoveredCollections).join(', ') || 'Overview only'} (${bankSummary.ingestedFiles.length} files)`);
    } catch (err: any) {
      bankSummary.status = 'unreachable';
      bankSummary.note = `${err.message} ${err.cause?.message || ''}`.trim();
      report.banks.push(bankSummary);
      banksCatalog.push(bankSummary);
      console.warn(`⚠️ [${bank.name}] Unreachable: ${bankSummary.note}`);
    }
  }

  // 4. Write Structured-Data JSON files from strictly observed/extracted data
  const structuredDir = path.join(KB_ROOT, 'Structured-Data');
  const writeJson = (name: string, data: any) => {
    fs.writeFileSync(path.join(structuredDir, name), JSON.stringify(data, null, 2), 'utf8');
  };

  // Load any existing structured rows from Supabase `banking_products` so verified cards are preserved in JSON too
  const { data: existingProducts } = await supabase
    .from('banking_products')
    .select('*')
    .eq('is_active', true);

  writeJson('credit-cards.json', {
    generatedAt: new Date().toISOString(),
    verifiedStructuredProducts: (existingProducts || []).filter((p: any) => p.category === 'credit_card'),
    crawledCardPages: structuredObservations.filter((o) => o.collection === 'Credit-Cards'),
  });
  writeJson('loans.json', {
    generatedAt: new Date().toISOString(),
    verifiedStructuredProducts: (existingProducts || []).filter((p: any) => p.category === 'loan'),
    crawledLoanPages: structuredObservations.filter((o) => o.collection === 'Loans'),
  });
  writeJson('fees.json', {
    generatedAt: new Date().toISOString(),
    crawledFeePages: structuredObservations.filter((o) => o.collection === 'Fees-Charges'),
  });
  writeJson('interest-rates.json', {
    generatedAt: new Date().toISOString(),
    crawledRatePages: structuredObservations.filter((o) => o.collection === 'Interest-Rates'),
  });
  writeJson('rewards.json', {
    generatedAt: new Date().toISOString(),
    crawledOfferPages: structuredObservations.filter((o) => o.collection === 'Offers-Perks'),
    verifiedCardRewards: (existingProducts || [])
      .filter((p: any) => p.category === 'credit_card')
      .map((p: any) => ({
        bankName: p.bank_name,
        productName: p.product_name,
        rewardRatePercent: p.reward_rate_percentage,
        keyFeatures: p.key_features,
        exclusions: p.exclusions,
      })),
  });
  writeJson('banks-catalog.json', banksCatalog);
  writeJson('ingestion-report.json', {
    ...report,
    totalDocumentsPrepared: docsToIngest.length,
  });

  console.log(`\n📁 Knowledge Base written to: ${KB_ROOT}`);
  console.log(`   Total documents prepared: ${docsToIngest.length}`);

  if (crawlOnly) {
    console.log('ℹ️ --crawl-only specified; skipping pgvector embedding ingestion.');
    return;
  }

  await ingestDocsList(docsToIngest, maxIngestDocs);
}

function interleaveByBank(docs: ExtractedDocRecord[]): ExtractedDocRecord[] {
  const priorityScore = (c: string) =>
    c === 'Credit-Cards' ? 0 : c === 'Loans' ? 1 : c === 'Interest-Rates' ? 2 : c === 'Fees-Charges' ? 3 : c === 'Savings-Accounts' ? 4 : 5;

  const groups = new Map<string, ExtractedDocRecord[]>();
  for (const d of docs) {
    const arr = groups.get(d.bankName) || [];
    arr.push(d);
    groups.set(d.bankName, arr);
  }
  for (const arr of groups.values()) {
    arr.sort((a, b) => priorityScore(a.collection) - priorityScore(b.collection));
  }

  const out: ExtractedDocRecord[] = [];
  let added = true;
  let round = 0;
  while (added) {
    added = false;
    for (const arr of groups.values()) {
      if (round < arr.length) {
        out.push(arr[round]);
        added = true;
      }
    }
    round++;
  }
  return out;
}

async function ingestDocsList(docsToIngest: ExtractedDocRecord[], maxIngestDocs: number) {
  // 5. Ingest Knowledge Base documents into Supabase pgvector (RBI first, then round-robin across all banks)
  const rbiDocs = docsToIngest.filter((d) => d.sector === 'RBI');
  const bankDocs = interleaveByBank(docsToIngest.filter((d) => d.sector !== 'RBI'));
  const prioritized = [...rbiDocs, ...bankDocs].slice(0, maxIngestDocs);

  const maxChunksPerRun = Number(process.env.KB_MAX_CHUNKS || '850');
  console.log(`\n--- Ingesting up to ${prioritized.length} KB documents into Supabase pgvector (chunk budget: ${maxChunksPerRun}) ---`);
  let indexedCount = 0;
  let duplicateCount = 0;
  let failedCount = 0;
  let chunksEmbeddedThisRun = 0;

  for (let i = 0; i < prioritized.length; i++) {
    if (chunksEmbeddedThisRun >= maxChunksPerRun) {
      console.log(`⏸️ Reached per-run chunk budget (${chunksEmbeddedThisRun}/${maxChunksPerRun}) to preserve daily quota headroom for live search & tests.`);
      break;
    }
    const doc = prioritized[i];
    // Cap individual oversized RBI docs to 60k chars so chunk counts stay practical for free-tier embeddings while preserving full files on disk
    const textForEmbedding = doc.textContent.slice(0, 60000);
    try {
      const res = await IngestionService.ingestTextDocument({
        textContent: textForEmbedding,
        fileName: path.basename(doc.relPath),
        bankName: doc.bankName,
        productName: doc.productName,
        docType: doc.docType,
        publicationDate: doc.publicationDate || undefined,
        effectiveDate: doc.effectiveDate || undefined,
        version: doc.version,
        sourceUrl: doc.sourceUrl,
        chunkSize: 2000,
        chunkOverlap: 200,
        extraMetadata: {
          sector: doc.sector,
          collection: doc.collection,
          kbPath: doc.relPath,
        },
      });
      if (res.isDuplicate) duplicateCount++;
      else {
        indexedCount++;
        chunksEmbeddedThisRun += res.totalChunks;
      }
      console.log(`[${i + 1}/${prioritized.length}] ${res.isDuplicate ? '⏭️ Dup' : '✅ Indexed'} [${doc.bankName}] ${doc.productName.slice(0, 50)} (${res.totalChunks} chunks, run=${chunksEmbeddedThisRun})`);
      // Brief pause to respect Gemini embedding rate limits
      await new Promise((r) => setTimeout(r, 350));
    } catch (err: any) {
      failedCount++;
      console.warn(`[${i + 1}/${prioritized.length}] ❌ Failed [${doc.bankName}] ${doc.productName}: ${err.message}`);
      if (/daily quota exceeded/i.test(String(err?.message || ''))) {
        console.warn('🛑 Stopping run immediately due to daily embedding quota.');
        break;
      }
    }
  }

  console.log(`\n🎉 KB Ingestion Summary: ${indexedCount} newly indexed (${chunksEmbeddedThisRun} chunks), ${duplicateCount} deduplicated, ${failedCount} failed.`);
}

runCrawlAndIngest().catch((err) => {
  console.error('❌ KB Crawl/Ingest failed:', err);
  process.exit(1);
});
