import fs from 'fs';
import path from 'path';
import { IngestionService } from '../services/ingestion.service.js';
import { supabase } from '../config/supabase.js';
import { BankingDocType } from '../types/index.js';

interface SeedDocConfig {
  fileName: string;
  bankName: string;
  productName: string;
  docType: BankingDocType;
  effectiveDate: string;
  version: string;
}

const DOCUMENTS_TO_SEED: SeedDocConfig[] = [
  {
    fileName: 'hdfc_regalia_gold_mitc.pdf',
    bankName: 'HDFC Bank',
    productName: 'Regalia Gold Credit Card',
    docType: 'mitc',
    effectiveDate: '2024-04-01',
    version: '2024.1',
  },
  {
    fileName: 'sbi_simplyclick_mitc.pdf',
    bankName: 'State Bank of India',
    productName: 'SimplyCLICK Credit Card',
    docType: 'mitc',
    effectiveDate: '2024-05-15',
    version: '2024.2',
  },
  {
    fileName: 'icici_amazon_pay_mitc.pdf',
    bankName: 'ICICI Bank',
    productName: 'Amazon Pay ICICI Credit Card',
    docType: 'mitc',
    effectiveDate: '2024-01-01',
    version: '2024.1',
  },
  {
    fileName: 'rbi_foreclosure_charges_circular.pdf',
    bankName: 'Reserve Bank of India',
    productName: 'Foreclosure Charges & Floating Rate Loan Regulation',
    docType: 'policy',
    effectiveDate: '2023-08-18',
    version: 'RBI/2023-24/102',
  },
];

async function seedStructuredProducts() {
  console.log('📦 Seeding structured banking products catalog into Supabase...');

  const products = [
    {
      bank_name: 'HDFC Bank',
      product_name: 'Regalia Gold Credit Card',
      category: 'credit_card',
      sub_category: 'travel_lifestyle',
      annual_fee: 2500,
      fee_waiver_spend_annual: 400000,
      interest_rate_min: 45.0,
      interest_rate_max: 45.0,
      forex_markup_percent: 2.0,
      lounge_access_domestic_per_quarter: 3,
      lounge_access_international_per_year: 6,
      reward_rate_percentage: 2.67,
      exclusions: ['Rent payments', 'Wallet top-ups', 'Government taxes', 'Fuel transactions'],
      key_features: [
        '4 Reward Points per Rs. 150 retail spend',
        '5X Reward Points on Marks & Spencer, Myntra, Nykaa, Reliance Digital',
        '12 domestic lounge visits per year',
        '6 international Priority Pass lounge visits',
      ],
    },
    {
      bank_name: 'State Bank of India',
      product_name: 'SimplyCLICK Credit Card',
      category: 'credit_card',
      sub_category: 'shopping_cashback',
      annual_fee: 499,
      fee_waiver_spend_annual: 100000,
      interest_rate_min: 42.0,
      interest_rate_max: 42.0,
      forex_markup_percent: 3.5,
      lounge_access_domestic_per_quarter: 0,
      lounge_access_international_per_year: 0,
      reward_rate_percentage: 1.25,
      exclusions: ['Fuel purchases', 'Wallet loads', 'Property rent payments', 'Utility bills'],
      key_features: [
        '10X Reward Points on Apollo 24/7, BookMyShow, Cleartrip, Domino’s, Myntra, Netmeds, Yatra',
        '5X Reward Points on all other online spends',
        'Rs. 500 Amazon.in voucher welcome benefit',
      ],
    },
    {
      bank_name: 'ICICI Bank',
      product_name: 'Amazon Pay ICICI Credit Card',
      category: 'credit_card',
      sub_category: 'cashback',
      annual_fee: 0,
      fee_waiver_spend_annual: 0,
      interest_rate_min: 42.0,
      interest_rate_max: 45.6,
      forex_markup_percent: 3.5,
      lounge_access_domestic_per_quarter: 0,
      lounge_access_international_per_year: 0,
      reward_rate_percentage: 5.0,
      exclusions: ['Gold/silver bullion', 'EMI purchases on Amazon', 'Fuel surcharge', 'Wallet reloads'],
      key_features: [
        'Lifetime Free card (No joining or annual renewal fee)',
        '5% unlimited cashback on Amazon.in for Prime members',
        '3% unlimited cashback on Amazon.in for non-Prime members',
        '2% cashback on 100+ partner merchants paying via Amazon Pay',
        '1% cashback on all other spends',
      ],
    },
  ];

  for (const prod of products) {
    const { error } = await supabase
      .from('banking_products')
      .upsert(prod, { onConflict: 'bank_name,product_name' });

    if (error) {
      console.warn(`[Seed Products] Warning for ${prod.product_name}:`, error.message);
    } else {
      console.log(`✅ Upserted ${prod.bank_name} - ${prod.product_name}`);
    }
  }
}

async function runSeed() {
  console.log('\n=============================================================');
  console.log('🚀 BankIQ Ingestion Pipeline: Seeding Official Banking Documents');
  console.log('=============================================================\n');

  const apiKey = process.env.GEMINI_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;

  if (!apiKey || !supabaseUrl || apiKey === 'your_gemini_api_key_here') {
    console.error('❌ Cannot run live embedding/vector indexing without real API credentials.');
    console.error('👉 Please configure your GEMINI_API_KEY and SUPABASE_URL in .env before running this script.');
    process.exit(1);
  }

  // 1. Seed structured product catalog
  await seedStructuredProducts();

  // 2. Ingest PDFs
  const baseDir = path.resolve(process.cwd(), '../data/sample_documents');

  for (const docConfig of DOCUMENTS_TO_SEED) {
    const fullPath = path.join(baseDir, docConfig.fileName);
    if (!fs.existsSync(fullPath)) {
      console.warn(`⚠️ File not found: ${fullPath}`);
      continue;
    }

    console.log(`\n📄 Processing: ${docConfig.fileName} (${docConfig.bankName})...`);
    const buffer = fs.readFileSync(fullPath);

    try {
      const result = await IngestionService.ingestDocument({
        fileBuffer: buffer,
        fileName: docConfig.fileName,
        bankName: docConfig.bankName,
        productName: docConfig.productName,
        docType: docConfig.docType,
        effectiveDate: docConfig.effectiveDate,
        version: docConfig.version,
      });

      console.log(`✅ ${result.message}`);
      console.log(`   Document ID: ${result.documentId}`);
      console.log(`   Pages: ${result.totalPages} | Chunks: ${result.totalChunks}`);
      console.log(`   Deduplicated: ${result.isDuplicate ? 'Yes (Skipped duplicate)' : 'No (Freshly indexed)'}`);
    } catch (err: any) {
      console.error(`❌ Ingestion failed for ${docConfig.fileName}:`, err.message);
    }
  }

  console.log('\n🎉 ALL OFFICIAL DOCUMENTS PROCESSED AND INDEXED INTO PGVECTOR!');
}

runSeed();
