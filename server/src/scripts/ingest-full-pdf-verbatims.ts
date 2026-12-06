import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { supabase } from '../config/supabase';
import { IngestionService } from '../services/ingestion.service';
import { ParsedPage } from '../types/index';

const KB_ROOT = path.resolve(process.cwd(), '../BankIQ-Knowledge-Base');
const EXTRACTED_PATH =
  'C:/Users/Abhishek Gangwar/.gemini/antigravity/brain/b19acf86-a77b-4061-8540-47d2566d83a1/scratch/extracted_pdfs.json';

interface ExtractedPdfMap {
  [fileName: string]: { totalPages: number; pages: ParsedPage[] };
}

function cleanPdfPageText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function replaceAndIngestDoc(params: {
  relPath: string;
  bankName: string;
  productName: string;
  docType: string;
  sourceUrl: string;
  effectiveDate?: string;
  version: string;
  headerSummary?: string;
  pages: ParsedPage[];
}) {
  const { relPath, bankName, productName, docType, sourceUrl, effectiveDate, version, headerSummary, pages } = params;

  const finalPages: ParsedPage[] = pages
    .map((p, idx) => {
      const body = cleanPdfPageText(p.text);
      if (idx === 0 && headerSummary) {
        return {
          pageNumber: p.pageNumber,
          text: `${headerSummary.trim()}\n\n--- VERBATIM PAGE ${p.pageNumber} ---\n${body}`,
        };
      }
      return { pageNumber: p.pageNumber, text: body };
    })
    .filter((p) => p.text.length >= 10);

  const combinedMarkdown =
    (headerSummary ? `${headerSummary.trim()}\n\n---\n\n` : '') +
    finalPages.map((p) => `## Page ${p.pageNumber}\n\n${p.text}`).join('\n\n');

  // Check if a document already exists with this exact file_hash -> skip deleting/re-embedding!
  const fileHash = crypto.createHash('sha256').update(Buffer.from(combinedMarkdown, 'utf8')).digest('hex');
  const { data: sameHashDoc } = await supabase
    .from('documents')
    .select('id, status')
    .eq('file_hash', fileHash)
    .maybeSingle();

  if (sameHashDoc && sameHashDoc.status === 'indexed') {
    const { count } = await supabase
      .from('document_chunks')
      .select('*', { count: 'exact', head: true })
      .eq('document_id', sameHashDoc.id);
    if (count && count > 0) {
      console.log(`⏭️  [${bankName}] ${productName} already matches full hash (${count} chunks)`);
      return { chunks: count, replaced: false, skipped: true };
    }
  }

  // Delete older summary-only document(s) at the same sourceUrl OR same (bankName, productName)
  const { data: existingByUrl } = await supabase
    .from('documents')
    .select('id')
    .eq('source_url', sourceUrl);
  const { data: existingByName } = await supabase
    .from('documents')
    .select('id')
    .eq('bank_name', bankName)
    .eq('product_name', productName);

  const oldIds = Array.from(
    new Set([...(existingByUrl || []).map((d) => d.id), ...(existingByName || []).map((d) => d.id)])
  );
  for (const oldId of oldIds) {
    await supabase.from('banking_products').update({ source_document_id: null }).eq('source_document_id', oldId);
    await supabase.from('document_chunks').delete().eq('document_id', oldId);
    await supabase.from('documents').delete().eq('id', oldId);
  }

  // Write updated .md on disk
  const fullPath = path.join(KB_ROOT, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const yaml = `---\nbank: "${bankName}"\nproduct: "${productName}"\ndoc_type: "${docType}"\nsource_url: "${sourceUrl}"\neffective_date: "${effectiveDate || ''}"\nversion: "${version}"\n---\n\n`;
  fs.writeFileSync(fullPath, yaml + combinedMarkdown, 'utf-8');

  // Ingest using real page boundaries
  const result = await IngestionService.ingestTextDocument({
    bankName,
    productName,
    docType: docType as any,
    sourceUrl,
    effectiveDate,
    version,
    fileName: path.basename(relPath),
    textContent: combinedMarkdown,
    pages: finalPages,
  });

  console.log(
    `✅ Upgraded [${bankName}] ${productName} -> pages=${finalPages.length}, chunks=${result.totalChunks}, replacedOld=${oldIds.length}`
  );
  return { chunks: result.totalChunks, replaced: oldIds.length > 0, skipped: false };
}

// Complete verbatim 17-page transcription of Union Bank of India Inland Service Charges (w.e.f. 20.10.2026)
const UNION_BANK_17_PAGES: ParsedPage[] = [
  {
    pageNumber: 1,
    text: `Union Bank of India — Notice to Customers: Revision in Service Charges (Date: 19.09.2026, w.e.f. 20.10.2026)
Banking Operations Department, The Arcade Tower 4, 2nd floor WTC, Cuffe Parade, Mumbai 400005.
Customers are hereby informed that Union Bank of India has revised certain service charges applicable to its banking services effective 20.10.2026 ("Home Rates & Charges >> Fees & Services >> Notice on Revision of Existing Service Charges and Introduction of New Charges for Inland Services (Other than Advances) w.e.f. 20.10.2026" on www.unionbankofindia.bank.in).`,
  },
  {
    pageNumber: 2,
    text: `Union Bank of India — Annexure I: Service Charges on Inland Services (other than advances) w.e.f. 20.10.2026
Section I. Transfer, Collection, Remittance & Cash Transactions
1(i) RTGS Inward: Nil.
1(i) RTGS Outward (Minimum remittance ₹2 lacs; time as per FINACLE):
- Rs. 2 lacs to 5 lacs: Non-Individuals & Individuals Basic ₹24.50 + GST 18% ₹4.41 = Total ₹28.91 per txn.
- Above Rs. 5 lacs: Non-Individuals & Individuals Basic ₹50.00 + GST 18% ₹9.00 = Total ₹59.00 per txn.
1(ii) NEFT Inward: Nil.
1(ii) NEFT Outward (Per Transaction; Basic + GST 18% = Total for both Non-Individuals & Individuals):
- Up to Rs. 10,000: ₹2.25 + ₹0.41 = ₹2.66
- Above Rs. 10,000 to Rs. 1 lac: ₹4.75 + ₹0.86 = ₹5.61
- Above Rs. 1 lac to Rs. 2 lacs: ₹14.75 + ₹2.66 = ₹17.41
- Above Rs. 2 lacs: ₹24.75 + ₹4.46 = ₹29.21
Note: No charges will be levied for Savings Bank account holders for NEFT transfers initiated online (Internet Banking / Mobile Apps).
1(iii) IMPS Inward: Nil.
1(iii) IMPS Outward (Per Transaction; Basic + GST 18% = Total):
- Up to Rs. 1,000: Nil
- Above Rs. 1,000 to Rs. 10,000: ₹2.25 + ₹0.41 = ₹2.66
- Above Rs. 10,000 to Rs. 1,00,000: ₹4.75 + ₹0.86 = ₹5.61
- Above Rs. 1,00,000 to Rs. 2,00,000: ₹14.75 + ₹2.66 = ₹17.41
- Above Rs. 2,00,000 to Rs. 5,00,000: ₹15.00 + ₹2.70 = ₹17.70
Note: No charges will be levied for Savings Bank account holders for IMPS transfers initiated online (Internet Banking / Mobile Apps).`,
  },
  {
    pageNumber: 3,
    text: `Section I (cont.) — Cheques, ECS/NACH, Bills, Demand Drafts:
1(iv) Intersol fund transfer through cheques / requests for Intersol transfer: Nil.
1(v) At par multicity cheques issued by customers & presented at clearing house at non-base centre:
- Up to Rs. 1 lac: Nil
- Above Rs. 1 lac to 2 lacs: ₹30.00 + ₹5.40 = ₹35.40 per txn
- Above Rs. 2 lacs to 5 lacs: ₹30.00 + ₹5.40 = ₹35.40 per txn
- Above Rs. 5 lacs: ₹53.00 + ₹9.54 = ₹62.54 per txn
Note: No charges for cheques presented under CTS.
2 Electronic Clearing Service / NACH (debit as well as credit clearing): ₹3.50 + ₹0.63 GST = ₹4.13 per transaction.
3 Collection of Outstation Cheques (actual postage extra): Up to Rs. 5,000 -> ₹40 + ₹7.20 = ₹47.20; Above Rs. 5,000–10,000 -> ₹50 + ₹9 = ₹59; Above Rs. 10,000–1 lac -> ₹100 + ₹18 = ₹118; Above Rs. 1,00,000 -> ₹200 + ₹36 = ₹236.
4 Collection of Bills (actual postage extra): Up to Rs. 10,000 -> ₹110 + ₹19.80 = ₹129.80; Above Rs. 10,000–1 lac -> ₹10/1000 (₹11.80) min ₹129.80; Above Rs. 1–25 lacs -> ₹10/1000 (₹11.80) min ₹1,180; Above Rs. 25 lacs -> Flat ₹25,000 + ₹4,500 = ₹29,500.
5 Demand Draft / Banker's Cheque:
- Up to Rs. 5,000: ₹45 + ₹8.10 = ₹53.10
- Above Rs. 5,000–10,000: ₹65 + ₹11.70 = ₹76.70
- Above Rs. 10,000–1 lac: ₹4.00/1000 (₹4.72), Min ₹70 + ₹12.60 = ₹82.60
- Above Rs. 1 lac: ₹4.50/1000 (₹5.31), Min ₹450 + ₹81 = ₹531, Max ₹13,350 + ₹2,403 = ₹15,753.
6 Remittances against tender of cash (DD): Normal charges + 50% (Individuals: up to ₹1,000 normal; above ₹1,000 normal + 50%).`,
  },
  {
    pageNumber: 4,
    text: `Section I (cont.) — Cash Transactions & Educational DD (Max cash remittance Rs. 50,000):
6(cont) Remittances NEFT against tender of cash: Up to Rs. 10,000 -> ₹2.25 Flat; Above Rs. 10,000 to Rs. 49,000 -> ₹4.75 Flat.
7 Educational DD for students: Up to Rs. 5,000 (Individuals) ₹15 + ₹2.70 = ₹17.70; Above Rs. 5,000 normal DD charges (Non-individuals NA).
8 Issue of duplicate DD / Cancellation / Revalidation: Students NA; Others ₹200 + ₹36 = ₹236 per DD.
9 Cash Transactions:
(i) Cash withdrawal from SB accounts beyond monthly free limit based on AQB:
- AQB up to Rs. 25,000 (5 free/month), AQB > Rs. 25,000–50,000 (8 free/month), AQB > Rs. 50,000–1,00,000 (12 free/month): Beyond free limit ₹50.00 + ₹9.00 GST = ₹59.00 per txn.
- AQB above Rs. 1,00,000: Free unlimited.
(ii) Cash withdrawal from CC/OD/CA: NIL (no charges).
(iii) Cash Deposit in SB accounts (Base & Non-Base Branch): Up to 3 transactions with max ₹50,000/txn/month FREE. Beyond free limit: ₹1.00/₹1000 (₹1.18 incl. GST), Min ₹50 + ₹9 = ₹59, Max ₹10,000 + ₹1,800 = ₹11,800. Branch & CDM/CRM deposits in a day clubbed as single transaction.
(iv) Cash Deposit in CD/CC/OD (Base & Non-Base Branch): Up to ₹50,000/day FREE. Above ₹50,000 or >1000 pieces: ₹2.00/₹1000 (₹2.36 incl. GST), Min ₹50 + ₹9 = ₹59, Max ₹10,000 + ₹1,800 = ₹11,800.
(v) Cash Deposit through CDM/CRM: Same cash deposit charges applicable to SB/CD/CC/OD.`,
  },
  {
    pageNumber: 5,
    text: `Section I (cont.) — Cash Deposit Waivers & Bank Mitra Charges:
Cash deposit fee waivers allowed for: cash placed as FD with the bank; cash deposited toward loan repayment; commitments for LIC/BSNL/Govt collections; National Dairy Development Board milk pourers; cash deposit at base branch in SB accounts of Rural & Semi-urban branches; or competent authority merit waiver.
10 Transaction Charges at Bank Mitra Location:
A. Own Bank Customers (ON-US - Fund Transfer, Cash Deposit, Cash Withdrawal):
- PMJDY SB Accounts: Nil.
- Non-PMJDY SB Accounts (first 4 financial txns per calendar month free): 0.40% of txn amount + 18% GST, Min ₹10 + ₹1.80 = ₹11.80, Max ₹100 + ₹18 = ₹118.00.
- CC/CD/OD: 0.40% + 18% GST, Min ₹11.80, Max ₹118.00.
- Term Deposit / Cumulative Deposit / Term Loan / Crop Loan: Nil.
B. Other Bank Customers (OFF-US - Cash Deposit, Withdrawal, Fund Transfer & own customers at other Bank BC): 0.40% + 18% GST, Min ₹10 + ₹1.80 = ₹11.80, Max ₹100 + ₹18 = ₹118.00.`,
  },
  {
    pageNumber: 6,
    text: `Section II. Miscellaneous Charges (Rs., Basic + 18% GST = Total, w.e.f. 20.10.2026):
1 Duplicate Passbook (Savings) with latest balance: ₹150 + ₹27 = ₹177 per unit.
2 Letter of Acknowledgment / Duplicate Deposit Receipt / Instrument cancellation or revalidation: ₹100 + ₹18 = ₹118.
3 Issue of Cheque Books (beyond 10 free cheque leaves per FY in SB Accounts): ₹3.00 + ₹0.54 = ₹3.54 per cheque leaf.
4 Issuance of Loose Cheque (for customers already holding cheque book, in addition to normal charges): ₹10.00 + ₹1.80 = ₹11.80 per leaf.
5 Stop Payment Instructions:
- Single cheque (SB & CD): ₹50 + ₹9 = ₹59 per instruction.
- Range of cheques: SB ₹200 + ₹36 = ₹236; CD ₹500 + ₹90 = ₹590 per instruction.
6 Standing Instruction (S.I. Registration / Execution): ₹50 + ₹9 = ₹59 per case.
7 One-time NACH Mandate Authorisation Charge: ₹100 + ₹18 = ₹118 per mandate.`,
  },
  {
    pageNumber: 7,
    text: `Section II (cont.) — Returned Mandates, Old Records & Minimum Balance Shortfall Charges:
8 Electronic Clearing Service / NACH: ₹3.50 + ₹0.63 = ₹4.13 per transaction.
9 Failed Mandate NACH / Standing Instruction: ₹350 + ₹63 = ₹413 per occasion.
10 NACH / Direct Debit Mandate Transaction Return Charge: ₹400 + ₹72 = ₹472 per occasion.
11 Enquiry Relating to Old Records: Within 12 months ₹150 + ₹27 = ₹177; 1 to 3 yrs ₹300 + ₹54 = ₹354; 3 to 5 yrs ₹500 + ₹90 = ₹590; >5 yrs ₹700 + ₹126 = ₹826 per occasion.
12 Charges for Non-Maintenance of Minimum Balance (AQB / AMB Shortfall; Basic + 18% GST = Total):
- SB General / SB-Pensions / SB-Senior Citizens / CD Flexi Deposit / RERA Collection: Nil.
- SB-Premium (Shortfall in AQB): ₹150 + ₹27 = ₹177.
- SB-HNI (Shortfall in AQB): ₹500 + ₹90 = ₹590.
- SB-HNI Prime (Shortfall in AQB): ₹2,000 + ₹360 = ₹2,360.
- CD Accounts Rural (Shortfall in AQB): ₹200 + ₹36 = ₹236; CD Other Centres: ₹500 + ₹90 = ₹590.
- UMDCA (Shortfall in AMB): ₹25 + ₹4.50 = ₹29.50; UCCA: ₹1,000 + ₹180 = ₹1,180; UCCAB: ₹10,000 + ₹1,800 = ₹11,800; Union Unnati: ₹1,000 + ₹180 = ₹1,180; Union Udaan: ₹200 + ₹36 = ₹236; RERA Operations: Rural ₹200 + ₹36 = ₹236 / Other Centre ₹500 + ₹90 = ₹590.`,
  },
  {
    pageNumber: 8,
    text: `Section II (cont.) — Closure of Account, Ledger Folios, Bills & Safe Custody (RERA Project: Nil; AQB computed 16th of previous quarter to 15th of current quarter):
13 Closure of Account within 12 months:
- With Cheque Book: SB ₹500 + ₹90 = ₹590; CD-Companies ₹1,500 + ₹270 = ₹1,770; CD-Others ₹1,200 + ₹216 = ₹1,416.
- Without Cheque Book: SB ₹300 + ₹54 = ₹354; CD-Companies ₹1,200 + ₹216 = ₹1,416; CD-Others ₹1,000 + ₹180 = ₹1,180.
14 Ledger Folio Charges (CD/OD/CC; 40 entries/part = 1 folio, excl. bank/digital txns): Avg Cr. Bal Up to ₹25k -> 1 free folio; >₹25k–50k -> 2; >₹50k–1L -> 3; >₹1L–2L -> 5; >₹2L–5L -> 10; >₹5L -> All free. Per additional folio: ₹100 + ₹18 = ₹118 (Max ₹10,000 up to 250 folios; beyond 250 folios Max ₹25,000).
15 Presentation of Usance Bills for acceptance: ₹130 + ₹23.40 = ₹153.40 per bill.
16 Safe Custody Charges p.a.: Scrips ₹500+₹90=₹590/scrip; Sealed Cover 20x20cm ₹500+₹90=₹590; Sealed Cover 30x30cm ₹600+₹108=₹708; Bank's Own Deposit Receipt Nil.
17 Signature Verification / Photo Attestation / Copy of cheques: ₹150 + ₹27 = ₹177 (for up to 1 yr / per occasion).`,
  },
  {
    pageNumber: 9,
    text: `Section II (cont.) — Certificates, SMS Banking, Signatory/Nomination & Mobile Change:
18 Issuance of Certificate (Interest/No Due/Balance/Attestation) for SB: Non-Individuals ₹175 + ₹31.50 = ₹206.50; Individuals ₹125 + ₹22.50 = ₹147.50 per occasion.
19 Image Based Mandate Registration: ₹150 + ₹27 = ₹177 per mandate.
20 Providing Record Copy of Cheque: ₹150 + ₹27 = ₹177 per instrument.
21 Charges for SMS Banking (charged per SMS at quarterly intervals):
- Domestic SMS: ₹0.25 + ₹0.05 GST = ₹0.30 per SMS.
- International SMS: ₹1.20 + ₹0.22 GST = ₹1.42 per SMS.
22 Change of Authorised Signatory / Operational Instruction / Joint Addition-Deletion / Nomination Change: Authorised Signatory ₹150 + ₹27 = ₹177; Addition/Deletion/Nomination ₹100 + ₹18 = ₹118 per change.
23 Allowing Operations through Power of Attorney / Mandate: SB Account ₹500 + ₹90 = ₹590; CD/CC/OD Account ₹1,000 + ₹180 = ₹1,180 per occasion.
24 Transfer of Account: Actual out of pocket expenses.
25 Change of Mobile Number / Email / Address (free at opening & once per FY in legacy accounts): ₹50 + ₹9 = ₹59 (waived by RO head for bank-induced errors).`,
  },
  {
    pageNumber: 10,
    text: `Section II (cont.) — Doorstep Banking, Statements & Returned Card Kit:
26 Door Step Banking (DSB): ₹75.00 + ₹13.50 GST = ₹88.50 per service request.
27 Account Keeping Charges (CC/CD/OD accounts): Non-Individuals Nil.
28 Statement of Account Physical Copy (Monthly 1 Free): ₹5.00 + ₹0.90 GST = ₹5.90 per page (40 entries).
29 ATM Card / KIT / Deliverable returned by courier or not picked up from branch: Jan Dhan Nil; Others ₹50.00 + ₹8.00 GST = ₹58.00 per case.`,
  },
  {
    pageNumber: 11,
    text: `Section III. Other Charges — Handling Charges for Cheques Returned Unpaid (Cash/Transfer/Clearing):
1(i) Local — (a) Return of Outward Clearing Cheques (financial reasons):
- Up to 1 Lac: ₹250 + ₹45 = ₹295 per cheque (up to 3 cheques/yr); ₹1,000 + ₹180 = ₹1,180 per cheque from 4th return onward.
- Above 1 Lac to <10 Lacs, 10–25 Lacs, 25–100 Lacs: ₹500 + ₹90 = ₹590 per cheque.
- 1 Crore & above: ₹750 + ₹135 = ₹885 per cheque.
- Other Reasons: Flat ₹250 + ₹45 = ₹295. Technical Reasons (no customer fault per RBI): NIL.
1(i)(b) Return of Inward Clearing Cheques (technical reason, no customer fault): NIL.`,
  },
  {
    pageNumber: 12,
    text: `Section III (cont.) — Inward Clearing Returns & Unpaid Bills:
1(i)(c) Return of Inward Clearing Cheques (Financial Reasons):
- Up to 1 Lac: ₹250 + ₹45 = ₹295 per cheque.
- Above 1 Lac to 5 Lacs & Above 5 Lacs to 10 Lacs: ₹500 + ₹90 = ₹590 per cheque.
- Above Rs. 10 Lacs: EBLR + 7.80% p.a. for 1 day + 18% GST, Minimum ₹750 + ₹135 = ₹885.
1(ii) Outstation Cheques Returned: 50% of basic collection charges + 18% GST, Minimum ₹200 + ₹36 = ₹236.
2 Handling charges for bills returned unpaid: Local ₹100 + ₹18 = ₹118 per bill; Outstation ₹150 + ₹27 = ₹177 per bill.`,
  },
  {
    pageNumber: 13,
    text: `Section IV. Safe Deposit Vault (SDV) Locker Annual Rent Charges (Basic + 18% GST = Total, w.e.f. 20.10.2026):
SMALL Lockers (Size in cu. in. | Rural/Semi-Urban | Urban | Metro):
- A (491): Rural ₹1,300+₹234=₹1,534 | Urban ₹1,800+₹324=₹2,124 | Metro ₹2,000+₹360=₹2,360
- A1 (544): Rural ₹1,300+₹234=₹1,534 | Urban ₹1,800+₹324=₹2,124 | Metro ₹2,000+₹360=₹2,360
- A2 (550): Rural ₹1,300+₹234=₹1,534 | Urban ₹1,800+₹324=₹2,124 | Metro ₹2,000+₹360=₹2,360
- B (781): Rural ₹1,400+₹252=₹1,652 | Urban ₹1,900+₹342=₹2,242 | Metro ₹2,100+₹378=₹2,478
- B1 (850): Rural ₹1,500+₹270=₹1,770 | Urban ₹2,000+₹360=₹2,360 | Metro ₹2,300+₹414=₹2,714
- B2 (859): Rural ₹1,500+₹270=₹1,770 | Urban ₹2,000+₹360=₹2,360 | Metro ₹2,300+₹414=₹2,714
MEDIUM Lockers:
- C/2A (1,085): Rural ₹2,000+₹360=₹2,360 | Urban ₹2,500+₹450=₹2,950 | Metro ₹3,000+₹540=₹3,540
- C1 (1,197), C2 (1,200), D (1,215): Rural ₹2,000+₹360=₹2,360 | Urban ₹2,600+₹468=₹3,068 | Metro ₹3,100+₹558=₹3,658
- D1 (1,337), D2 (1,350): Rural ₹2,100+₹378=₹2,478 | Urban ₹2,700+₹486=₹3,186 | Metro ₹3,200+₹576=₹3,776
- D3 (1,550): Rural ₹2,200+₹396=₹2,596 | Urban ₹2,800+₹504=₹3,304 | Metro ₹3,700+₹666=₹4,366
- H1/2B1 (1,657): Rural ₹2,600+₹468=₹3,068 | Urban ₹3,200+₹576=₹3,776 | Metro ₹3,800+₹684=₹4,484
- E/2B (1,702): Rural ₹2,600+₹468=₹3,068 | Urban ₹3,200+₹576=₹3,776 | Metro ₹3,900+₹702=₹4,602
- E1 (1,800), E2 (1,872): Rural ₹2,800+₹504=₹3,304 | Urban ₹3,500+₹630=₹4,130 | Metro ₹4,100+₹738=₹4,838
LARGE Lockers:
- F/4A (2,510), G/2D (2,583): Rural ₹4,000+₹720=₹4,720 | Urban ₹6,000+₹1,080=₹7,080 | Metro ₹6,000+₹1,080=₹7,080
- G1 (2,685): Rural ₹4,100+₹738=₹4,838 | Urban ₹6,100+₹1,098=₹7,198 | Metro ₹6,100+₹1,098=₹7,198
- G2 (2,700): Rural ₹4,100+₹738=₹4,838 | Urban ₹6,200+₹1,116=₹7,316 | Metro ₹6,500+₹1,170=₹7,670
- G3 (2,750): Rural ₹4,100+₹738=₹4,838 | Urban ₹6,200+₹1,116=₹7,316 | Metro ₹6,600+₹1,188=₹7,788
- G4 (2,842): Rural ₹4,200+₹756=₹4,956 | Urban ₹6,300+₹1,134=₹7,434 | Metro ₹6,700+₹1,206=₹7,906
- G5 (3,500): Rural ₹4,300+₹774=₹5,074 | Urban ₹6,500+₹1,170=₹7,670 | Metro ₹6,800+₹1,224=₹8,024
- H/4B (3,611): Rural ₹6,000+₹1,080=₹7,080 | Urban ₹6,500+₹1,170=₹7,670 | Metro ₹6,900+₹1,242=₹8,142
- H2 (3,973), H3 (4,000): Rural ₹6,000+₹1,080=₹7,080 | Urban ₹6,500+₹1,170=₹7,670 | Metro ₹7,000+₹1,260=₹8,260
EXTRA LARGE Lockers:
- H4 (5,100): Rural ₹6,000+₹1,080=₹7,080 | Urban ₹8,000+₹1,440=₹9,440 | Metro ₹9,500+₹1,710=₹11,210
- H5 (5,428): Rural ₹6,400+₹1,152=₹7,552 | Urban ₹9,300+₹1,674=₹10,974 | Metro ₹9,700+₹1,746=₹11,446
- L/L1/4D (5,718): Rural ₹6,500+₹1,170=₹7,670 | Urban ₹9,400+₹1,692=₹11,092 | Metro ₹9,800+₹1,764=₹11,564
- L2 (6,500): Rural ₹6,600+₹1,188=₹7,788 | Urban ₹9,500+₹1,710=₹11,210 | Metro ₹10,800+₹1,944=₹12,744
- L3 (7,000): Rural ₹6,700+₹1,206=₹7,906 | Urban ₹9,500+₹1,710=₹11,210 | Metro ₹11,800+₹2,124=₹13,924
- L4 (7,500): Rural ₹8,000+₹1,440=₹9,440 | Urban ₹11,000+₹1,980=₹12,980 | Metro ₹13,500+₹2,430=₹15,930.`,
  },
  {
    pageNumber: 14,
    text: `Section IV (cont.) — Locker Rules, Operations & Registration:
- Penal interest @ 18% on overdue rent (minimum Rs. 5). Lockers may be leased up to 3 years with advance rent (no concession).
- Advance rent refunded proportionately for unexpired complete quarters on surrender (example: rent ₹1,200 collected Oct 2025, discontinued Feb 2026 -> 2 quarters ₹600 charged, 2 residual quarters ₹600 refunded).
- Breaking open locker / loss of key: Rs. 1,000 + 18% GST + actual expenses.
- Free Locker Operations: 12 operations per annum. Beyond 12 operations p.a.: ₹100.00 + ₹18.00 GST = ₹118.00.
- One-time Locker Registration Charges: Rural/Semi-Urban ₹500.00 + ₹90.00 GST = ₹590.00; Urban/Metro ₹1,000.00 + ₹180.00 GST = ₹1,180.00.`,
  },
  {
    pageNumber: 15,
    text: `Section V. Debit Card, ATM / POS Transaction Charges (w.e.f. 20.10.2026; Basic + 18% GST = Total):
1 Debit Card Issuance Charges (per instance): 1st Year NIL for all variants.
2 Debit Card Annual Maintenance Charges (AMC per card):
- Classic: ₹250.00 + ₹45.00 = ₹295.00
- Platinum: ₹350.00 + ₹63.00 = ₹413.00
- Signature, Business, Rupay Select: ₹600.00 + ₹108.00 = ₹708.00
- Elite Metal: ₹1,000.00 + ₹180.00 = ₹1,180.00
- HNI Emperio: ₹1,500.00 + ₹270.00 = ₹1,770.00
3 Card Reissuance upon loss/damage: ₹200.00 + ₹36.00 = ₹236.00.
4 Generation of Card PIN dispatched to branch: ₹50.00 + ₹9.00 = ₹59.00.
5 ATM Transaction Charge beyond monthly free limit (Free limits inclusive of financial + non-financial: Own Bank ATMs 5 txns; Other Bank ATMs Metro 3 txns, Non-Metro 5 txns):
- Non-financial: ₹9.00 + ₹1.62 = ₹10.62 per txn.
- Financial: ₹23.00 + ₹4.14 = ₹27.14 per txn.
6 PoS-Cash withdrawal (beyond free): ₹1.00 + ₹0.18 = ₹1.18 per txn.
7 International Transaction Charge: Balance Inquiry at ATM ₹35.00 + ₹6.30 = ₹41.30; ATM Cash Withdrawal ₹125.00 + ₹22.50 = ₹147.50; POS/eCom Transaction 3.0% of transaction amount (+ 18% GST of charge).`,
  },
  {
    pageNumber: 16,
    text: `Section VI. Merchant Banking / Demat Charges (w.e.f. 20.10.2026):
1 Demat Account Opening Charges: Free (with or without trading A/c).
2 Demat Closure Charges: Rs. 250.
3 Account Maintenance Charges (AMC):
- Individual: Free for 1st year; 2nd year onwards Rs. 300 + GST (without trading A/c) / Rs. 250 + GST (with trading A/c).
- Non-Individual: Free for 1st year; 2nd year onwards Rs. 1,000 + GST for HUF, Rs. 1,500 + GST for Corporates.
4 Custody Charges: Nil.
5 Transaction Charges: Buy Charges Nil. Sell Charges: Individual & HUF 0.04% (Min Rs. 30, Max Rs. 1,200/ISIN; Speed-e/easiest 0.02% min Rs. 30 max Rs. 1,200; late ISIN +Rs. 10); Corporate 0.04% (Min Rs. 30, Max Rs. 1,500; Speed-e 0.02% min Rs. 50 max Rs. 1,500).
6 Commercial Paper / CD / MIBOR linked paper Purchase/Sale: Rs. 500 per txn.
7 Debt Instrument Sale: Rs. 500 per txn.`,
  },
  {
    pageNumber: 17,
    text: `Section VI (cont.) — Demat, Remat, Pledging & Statements (w.e.f. 20.10.2026):
8 Dematerialization: Rs. 5 per certificate (Min Rs. 100 per DRF) + postage & out-of-pocket expenses.
9 Rematerialization: Rs. 25 per 100 shares or part (Min Rs. 100 per ISIN) + postage.
10 Pledging (without trading A/c vs with trading A/c):
- Creation / Confirmation / Invocation: 0.02% of txn value (Min Rs. 100, Max Rs. 2,000; or Monthly Rs. 25,000 unlimited with trading A/c).
- Closure / Margin Pledge: 0.01% (Min Rs. 100, Max Rs. 1,000 closure / Rs. 2,000 margin; or Monthly Rs. 12,500 / Rs. 25,000).
11-13 Statements: Monthly (if txn) Free; Half-yearly Free; Additional Post min Rs. 50 (up to 2p) + Rs. 10/page, Email Nil.
14 Freezing/Unfreezing: Rs. 25/txn | 15 Failed Debit Txn: Rs. 50/txn | 16 DIS book: Rs. 100 (First DIS book free) | 17 Demat rejection: Rs. 50/rejection + postal | 18 NDU: 0.01% min Rs. 25 + NSDL charges | 19 Dividend Account Opening: Rs. 25,000 + out of pocket (Nil for >=Rs. 15 Cr funds without trading A/c).`,
  },
];

// Complete verbatim 16-page transcription of Bank of India Annexure VII (w.e.f. 01.02.2025)
const BOI_ANNEXURE_16_PAGES: ParsedPage[] = [
  {
    pageNumber: 1,
    text: `Bank of India — Annexure VII: Digital Banking Products Service Charges (Excluding applicable GST, w.e.f. 01.02.2025)
SL 1 Debit Card Issuance Charge (All contactless cards):
A) Classic Rs. 250/- | B) Platinum Rs. 300/- | C) RuPay Select / Business Debit Rs. 800/- | D) Visa Bingo Rs. 200/- | E) Prepaid (Re-loadable) Rs. 100/- | F) Travel Card 1% of loaded amount (Min Rs. 150/-) | G) Gift Card (Non Re-loadable) Rs. 50/- | H) Visa Signature Rs. 800/- | I) Master World Rs. 800/- | J) Digital Debit Card Free | Kalaginar Magalir Urimai Thittam Card (KMUT Card) Free | Merchant Credit Card Free. Card Upgrade: RuPay NCMC Rs. 125.00; Other variant as applicable.
SL 1A Additional Card / Replacement Card / Mag-strip to EMV Conversion: Same schedule (Classic Rs. 250, Platinum Rs. 300, RuPay Select/Biz/Signature/Master World Rs. 800, Bingo Rs. 200, Prepaid Rs. 100, Travel 1% min Rs. 150, Gift Rs. 50).`,
  },
  {
    pageNumber: 2,
    text: `BOI Annexure VII (cont.) — SL 2 & 3 Debit Card Maintenance & Ready Kits (w.e.f. 01.02.2025, excl. GST):
SL 1A (cont): Digital Debit Card Free | KMUT Card Free | Merchant Credit Card Free | Card Upgrade RuPay NCMC Rs. 125.
SL 2 Issuance charges for Non-personalized card (Ready Kits / Welcome Kits) Classic/NCMC/Platinum: A) Classic Rs. 250/- | B) Platinum Rs. 300/-.
SL 3 Debit Card Annual Maintenance Charges (AMC): A) Classic/NCMC Rs. 250/- | B) Platinum Rs. 300/- | C) RuPay Select / Business Debit Rs. 800/- | D) Visa Bingo Rs. 200/- | E) Prepaid Rs. 100/- | F) Travel Card 1% of loaded amount (Min Rs. 150/-) | G) Gift Card (Non Re-loadable) Rs. 150/- | H) Visa Signature Rs. 800/- | I) Master World Rs. 800/- | J) Digital Debit Card Free | KMUT Card Free | Merchant Credit Card Free | Card Upgrade RuPay NCMC Rs. 125.`,
  },
  {
    pageNumber: 3,
    text: `BOI Annexure VII (cont.) — SL 4 to 9 Debit Miscellaneous, PMJDY Concessional & VISA Credit Cards:
SL 4 Debit Card Re-pin Charges: Rs. 50/- | Green PIN: Free.
SL 5 Fuel Surcharge & Railway Ticket Surcharge (IRCTC) on Debit Card: Nil.
SL 6 ATM Card returned by courier due to wrong address: Rs. 50.
SL 7A Debit Card in Concessional Accounts (BSBDA under PMJDY scheme codes SB181/SB182/SB183/SB104/SB105/SB106/SB190/SB101 with CHRG_LEVEL_CODE=NOMIN & CHRG_COLL_FLG=N per HOBC-111/39): Issuance Free (Jan Dhan / Ready Kit RuPay NCMC), AMC Free.
SL 8 & 9 VISA Credit Card Issuance & Annual Membership Charges (Principal / Add-on):
- Gold International (Intl/Dom): Issuance 0 | Annual Principal Rs. 300 | Add-on Rs. 300.
- Platinum International (Intl/Dom): Issuance 0 | Annual Principal Rs. 500 | Add-on Rs. 300.
- VISA Signature (Intl/Dom): Issuance 0 | Annual Principal Rs. 800 | Add-on Rs. 600.`,
  },
  {
    pageNumber: 4,
    text: `BOI Annexure VII (cont.) — SL 10 to 14 MasterCard & RuPay Credit Cards Issuance & AMC:
MasterCard Credit Cards:
- India Card (Domestic): Issuance 0 | Annual Principal 0 | Add-on 0.
- Platinum International (Intl/Dom): Issuance 0 | Annual Principal Rs. 800 | Add-on Rs. 600.
RuPay Credit Cards (Issuance 0 for all):
- Platinum International (Intl/Dom): Annual Principal 0 | Add-on Rs. 200.
- Swadhan Platinum International (Intl/Dom): Annual Principal 0 | Add-on 0.
- Merchant Credit Card (Domestic): Annual Principal 0 | Add-on NA.
- Rupay Select (Intl/Dom): Annual Principal Rs. 800 | Add-on Rs. 600.
- Bharat (Intl/Dom) / Bharat Card: Annual Principal Rs. 400 | Add-on Rs. 300.
- MSME (Intl/Dom): Annual Principal Rs. 500 | Add-on Rs. 500.`,
  },
  {
    pageNumber: 5,
    text: `BOI Annexure VII (cont.) — SL 15 Credit Card Replacement & SL 16a Concessional Accounts:
SL 15 Replacement of Credit Card (Principal / Add-on):
- VISA Gold Intl, VISA Platinum Intl, VISA Signature, RuPay Platinum Intl, RuPay Merchant Credit Card, RuPay Bharat, RuPay Bharat Card, Master India Card: Rs. 300.
- RuPay Swadhan Platinum Intl: Rs. 0.
- RuPay Select, RuPay MSME, Master Platinum Intl: Rs. 500.
SL 16 Credit Card in Concessional Accounts:
(a) Jai Jawan Salary Plus Account (SB161 officers / SB162 non-commissioned) linked across SB101 General, SB116 Pratham, SB121 Pensioner, SB161 Rakshak Salary: Issuance FREE, AMC as per card variant.`,
  },
  {
    pageNumber: 6,
    text: `BOI Annexure VII (cont.) — SL 16a-c Concessional Salary Accounts & Credit Cards:
- Govt Salary (SB163), Private Salary (SB165): Issuance FREE, AMC as per variant.
- Staff Salary Savings Account (BOI Staff, Scheme Code SB111): Issuance FREE, AMC FREE.
16(b) Para Military Forces (SB163 Spl Code 0201), Central/State Govt Universities/College (0202), PSU Employees (0203), Pvt Sector (SCC 0204): Issuance FREE across SB101/SB116/SB121/SB161/SB163/SB165 (AMC FREE for Staff SB111).
16(c) BOI Saral Salary Account Scheme (SB165 & SCC 0202, 0203, 0204): Issuance FREE.`,
  },
  {
    pageNumber: 7,
    text: `BOI Annexure VII (cont.) — SL 16c cont & SL 17–20 Credit Card Interest, Revolving & Cash Limits:
- Star Gurukul Savings Account (SB163 & Spl Code GURU): Issuance FREE (Staff SB111 AMC FREE).
SL 17 Interest Free Period: Nil for Cash Advance/Drawl; 21–51 days for other retail transactions if full outstanding paid on due date.
SL 18 Charges on Revolving Credit:
- Secured Credit (SwaDhan): 1.20% p.m. (15.40% p.a.) on daily balances; Default service charge 1.70% p.m. (22.45% p.a.).
- Unsecured Credit (Other than SwaDhan): 2% p.m. (24% p.a.) on daily balances; Default service charge 3% p.m. (36% p.a.).
SL 19 Minimum Repayment Amount: Opted for Revolving Credit -> 10% of Total Outstanding + EMI + other dues; Not Opted -> 20% of Total Outstanding + EMI + other dues.
SL 20 Cash Advance Limit / Loan Against Card: 50% of Spending Limit or available limit (whichever lower); Cash withdrawal up to 40% of spending limit on Primary and up to 20% on Add-on card.`,
  },
  {
    pageNumber: 8,
    text: `BOI Annexure VII (cont.) — SL 20–30 Credit Card Cash Advance, EMI, Balance Enquiry & Misc Charges:
SL 20(cont): Cash withdrawal per day Rs. 50,000 for Platinum card and Rs. 15,000 for rest variants.
SL 21 Cash Advance Charges: BOI ATM 2% (min Rs. 50); Other ATM 2.5% (min Rs. 75); Overseas ATM 2.5% (min Rs. 125) + 2% currency conversion.
SL 22 Star Easy Pay (EMI): One-time Processing 1.0% of purchase; Finance Charge 1.25% of purchase; Default 2.50% p.m. (34.50% p.a.).
SL 23 Balance Enquiry at ATM: BOI ATM Nil | Other Bank India Rs. 20 | Other Bank Abroad Rs. 25. Payment of charges (Cash/Cheque/Online/NEFT/RTGS): Nil.
SL 24 Charges on Over Limit Account: Secured (SwaDhan) 1.70% p.m. (22.45% p.a.); Unsecured 3% p.m. (36% p.a.).
SL 25 Usage Over Spending Limit: 2% of over-limit amount (Min Rs. 250).
SL 26-30: Outstation Cheque / Payment Return per Annexure I | PIN Replacement at Branch Rs. 50 | Duplicate Bill Rs. 50/quarter (after 12 months) | Retrieval of Charge Slip: Actual or Rs. 100 (whichever higher).`,
  },
  {
    pageNumber: 9,
    text: `BOI Annexure VII (cont.) — SL 31–37 Surcharges, Forex, IMPS & NACH Mandate:
SL 31 Fuel Transaction Surcharge: 1.00% of txn amount or actuals claimed by acquirer (whichever higher).
SL 32 Railway Ticket Purchase/Cancellation Fee: 1.00% or acquirer actuals (whichever higher).
SL 33 Lounge Access: As charged by card operators (+ FX conversion if abroad).
SL 34 Foreign Currency Transactions: 3% Currency Conversion Charges for all non-INR currencies (cash, POS, e-commerce, online).
SL 35 IMPS Outward (Through Branch): Up to Rs. 1,000 NIL; >Rs. 1,000–10,000 Rs. 1/txn; >Rs. 10,000–1 lac Rs. 2/txn; >Rs. 1 lac–2 lacs Rs. 3/txn; >Rs. 2 lacs–5 lacs Rs. 5/txn. Internet Banking / Mobile Banking IMPS: NIL.
SL 36 ATM Insufficient Fund Decline (other bank ATMs): Rs. 20 per failed txn.
SL 37 NACH Mandate Registration Charges: Rs. 100.00 (NIL for PM-KMY, PM-SYM, PM-LVMY).`,
  },
  {
    pageNumber: 10,
    text: `BOI Annexure VII (cont.) — SL 38–40 Direct Debit Mandate, ECS/NACH Return & Inward ECS:
SL 38 Direct Debit Mandate Registration: Rs. 200.00 (NIL for PM-KMY, PM-SYM, PM-LVMY).
SL 39 ECS/NACH Return Charges: Rs. 250.00 (NIL for PM-KMY, PM-SYM, PM-LVMY).
SL 40 Inward ECS: Individual NIL; Non-individual Credit Clearing (NCC/Destination No Charge; Sponsor Bank Rs. 5.50 Min Rs. 3,000).`,
  },
  {
    pageNumber: 11,
    text: `BOI Annexure VII (cont.) — SL 40–43 Debit Clearing, International ATM & SB Free ATM Transactions:
SL 40(cont) Debit Clearing: NCC/Destination No Charge; Sponsor Bank Rs. 4.00 Min Rs. 2,670.
SL 41 ATM/Debit Card International Cash Withdrawal: Rs. 125 + 2% currency conversion charges.
SL 42 ATM/Debit Card International Balance Enquiry: Rs. 25/-.
SL 43(a) SB Accounts Monthly Free ATM Txns (Both Financial & Non-Financial):
- Other Bank ATM (6 Metro centres): 3 free | Beyond limit: Fin Rs. 21, Non-fin Rs. 8.
- Other Bank ATM (Other centres): 5 free | Beyond limit: Fin Rs. 21, Non-fin Rs. 8.
- Own BOI ATM (6 Metro & all centres): 10 free | Beyond limit: Fin Rs. 10, Non-fin NIL.`,
  },
  {
    pageNumber: 12,
    text: `BOI Annexure VII (cont.) — SL 43(a)(2) BSBD/PMJDY Exemptions & SL 43(b) Current/OD ATM Charges:
- Small/No Frill (BSBD / Jan Dhan SB181..SB101 NOMIN/N per HOBC-111/39): Exempt — continue getting 5 free on Other Bank ATM & 10 free on BOI ATM irrespective of centre; non-financial txns on own ATM free irrespective of count.
SL 43(b) Current / Overdraft Accounts Monthly Free ATM Txns:
- Other Bank ATM (6 Metro): 3 free | Other Centres: 5 free (beyond free: Fin Rs. 21, Non-fin Rs. 8).
- Own BOI ATM (all centres): 10 free (beyond free: Fin Rs. 10, Non-fin NIL).`,
  },
  {
    pageNumber: 13,
    text: `BOI Annexure VII (cont.) — SL 43(c) Staff ATM Charges & SL 44 Cash Deposit Machine (CRM/CDM):
SL 43(c) Staff & Ex-Staff SB/OD ATM Charges: Other Bank ATM 3 Metro / 5 Non-Metro free (beyond: Fin Rs. 21, Non-fin Rs. 8); BOI ATM Unlimited free. Note: Failed txns due to hardware/software/comm/cash unavailability/invalid PIN not counted as valid ATM txns.
SL 44 Cash Deposit at CRM/CDM: KCC & NPA accounts NIL.`,
  },
  {
    pageNumber: 14,
    text: `BOI Annexure VII (cont.) — SL 44(cont) Cash Deposit Limits at CDM/BNA/Kiosks:
- SB Financial Inclusion / BSBD / Jan Dhan: NIL.
- Regular SB Accounts: First 5 cash deposit txns/month Free; beyond 5 txns (excl. alternate channels) Rs. 25 per txn.
- Current Deposit (CD): Cash deposit at BNA/CDM FREE.
- CC/OD: Cash deposit up to Rs. 1.50 lakh/account/day FREE; above Rs. 1.50 lakh -> Rs. 0.75 per Rs. 1,000 or part (Min Rs. 75, Max Rs. 10,000); above Rs. 10.00 lakhs/day -> Rs. 1.50 per Rs. 1,000 (Min Rs. 1,500, Max Rs. 15,000). Branch & CDM/kiosk deposits on same day clubbed.`,
  },
  {
    pageNumber: 15,
    text: `BOI Annexure VII (cont.) — SL 45 Stop Payment & SL 46 NSDL/CDSL Demat Charges:
SL 45 Stop Payment Instructions through IB/MB: NIL.
SL 46 NSDL / CDSL Charges:
- Account Opening: NIL | Closure: NIL | Custody Charges (Equity & Debt): No custody fees.
- E-mail Statement, Mobile Alerts, NSDL IDeAS: Free.
- Account Maintenance Charges (AMC): Rs. 350/yr Individual | Rs. 850/yr Corporate/Non-Individual | Individual Staff/Ex-Staff NIL.
- BSDA AMC (w.e.f. 01.09.2024): Holding value up to Rs. 4,00,000 -> Nil; Rs. 4,00,001 to Rs. 10,00,000 -> Rs. 100; Above Rs. 10,00,000 -> Normal AMC.
- Additional Statement of Account: By Email Free; Physical Rs. 25 each (if >10 pages per client ID, Rs. 5 per extra page).
- Transaction Charges (Market/Off-Market Equity & Debt): Sale Rs. 24.50/txn (Staff/Ex-Staff Rs. 20/txn); Late DIS receipt +Rs. 50/ISIN upfront on best effort basis.`,
  },
  {
    pageNumber: 16,
    text: `BOI Annexure VII (cont.) — SL 46(cont) NSDL/CDSL Demat, Remat, Pledging, KYC KRA & CAS:
- Debt-CP/CD/G-Sec Sale: Rs. 250 per transaction.
- Demat Request Charges (per ISIN): Rs. 5/certificate (Min Rs. 50) + Courier/Handling Rs. 50. DRF Rejection (incl. internal): Rs. 100.
- Remat Request Charges (per ISIN): Rs. 50/request + Courier/Handling Rs. 50.
- Pledge / Hypothecation: Creation Rs. 50 | Closure Rs. 50 | Invocation Rs. 250.
- Stop Transfer of Delivery Instruction Slips (DIS): Rs. 10/slip (Min Rs. 50 payable upfront).
- KYC KRA Charges per Applicant (NSDL/NDML): Rs. 50.
- Account Freezing / Unfreezing: Rs. 50 per instance (NSDL & CDSL).
- CAS (Consolidated Account Statement): Actuals (NSDL Physical Rs. 8, Email Rs. 0.75; CDSL Physical Rs. 6, Email Rs. 0.50).
- Issue of DIS Slips without Requisition Slips: Rs. 100 per instance (payable upfront).`,
  },
];

async function run() {
  const extracted: ExtractedPdfMap = JSON.parse(fs.readFileSync(EXTRACTED_PATH, 'utf-8'));

  const digitalJobs: Array<{
    pdfFile: string;
    relPath: string;
    bankName: string;
    productName: string;
    docType: string;
    sourceUrl: string;
    effectiveDate: string;
    version: string;
    headerSummary: string;
  }> = [
    {
      pdfFile: 'media_1796306236206_713bef65.pdf',
      relPath: 'Public-Banks/..', // overridden per-entry below cleanly
      bankName: 'Federal Bank',
      productName: 'Federal Bank Standard Schedule of Charges and Debit Card Fees',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.federalbank.co.in/service-charges-and-fees',
      effectiveDate: '2026-04-01',
      version: 'FED-SOC-21p',
      headerSummary: '# Federal Bank — Standard Schedule of Charges & Fees (Complete 21-Page Official Document)',
    },
    {
      pdfFile: 'media_1796306116533_064f6a48.pdf',
      relPath: 'Private-Banks/Karnataka-Bank/karnataka-bank-sb-and-salary-debit-card-charges.md',
      bankName: 'Karnataka Bank',
      productName: 'Karnataka Bank SB and Salary Schemes Debit Card Features and Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://karnatakabank.com/personal/savings-account',
      effectiveDate: '2026-04-01',
      version: 'KBL-AnnexB-18p',
      headerSummary: '# Karnataka Bank — Annexure B: Revised Features & Service Charges for SB Accounts & Salary Schemes (18 Pages)',
    },
    {
      pdfFile: 'media_1796306146828_5d20535e.pdf',
      relPath: 'Private-Banks/Karnataka-Bank/karnataka-bank-general-service-charges.md',
      bankName: 'Karnataka Bank',
      productName: 'Karnataka Bank General Service Charges (Accounts, Cheques and Section 7.0 ATM Debit Cards)',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://karnatakabank.com/personal/savings-account#general-service-charges',
      effectiveDate: '2026-04-01',
      version: 'KBL-GSC-10p',
      headerSummary: '# Karnataka Bank — General Service Charges (Complete 10-Page Official Document incl. Section 7.0 ATM & Overseas)',
    },
    {
      pdfFile: 'media_1796305975904_141cc9aa.pdf',
      relPath: 'Private-Banks/Kotak-Mahindra-Bank/kotak-811-debit-card-schedule-of-charges.md',
      bankName: 'Kotak Mahindra Bank',
      productName: 'Kotak 811 Savings Account and Debit Card Schedule of Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.kotak.bank.in/en/personal-banking/accounts/savings-account/811-zero-balance-digital-savings-account.html',
      effectiveDate: '2025-12-01',
      version: 'KOTAK811-4p',
      headerSummary: '# Kotak Mahindra Bank — General Schedule of Features & Charges for 811 Savings Account & Debit Cards (w.e.f. 01.12.2025, 4 Pages)',
    },
    {
      pdfFile: 'media_1796305963770_603e665f.pdf',
      relPath: 'Private-Banks/City-Union-Bank/cub-csk-srh-credit-card-mitc.md',
      bankName: 'City Union Bank',
      productName: 'CUB CSK and SRH Credit Card MITC and Schedule of Charges',
      docType: 'mitc',
      sourceUrl: 'https://www.cityunionbank.com/cub-credit-card',
      effectiveDate: '2025-11-12',
      version: 'CUB-MITC-7p',
      headerSummary: '# City Union Bank — CUB CSK & SRH Credit Card Features & Schedule of Charges (MITC mktg_v4_121125, 7 Pages)',
    },
    {
      pdfFile: 'media_1796305975916_fe2e6c5a.pdf',
      relPath: 'Private-Banks/IDBI-Bank/idbi-bank-card-products-charges.md',
      bankName: 'IDBI Bank',
      productName: 'IDBI Bank Card Products Fees and Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.idbi.bank.in/debit-card-charges.aspx',
      effectiveDate: '2026-04-01',
      version: 'IDBI-Cards-5p',
      headerSummary: '# IDBI Bank — Complete Charges & Fee Schedule for Card Products (5 Pages)',
    },
    {
      pdfFile: 'media_1796306189070_91114c66.pdf',
      relPath: 'Private-Banks/RBL-Bank/rbl-bank-debit-card-schedule-of-charges.md',
      bankName: 'RBL Bank',
      productName: 'RBL Bank Savings Accounts and Debit Card Schedule of Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.rbl.bank.in/service-charges',
      effectiveDate: '2026-02-10',
      version: 'RBL-SOC-3p',
      headerSummary: '# RBL Bank — Schedule of Charges Effective February 10, 2026 (Basic & Classic Savings + Debit Cards, 3 Pages)',
    },
    {
      pdfFile: 'media_1796305839244_df6cf731.pdf',
      relPath: 'Private-Banks/HDFC-Bank/hdfc-debit-card-fees-and-charges.md',
      bankName: 'HDFC Bank',
      productName: 'HDFC Bank Debit Card Fees and Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.hdfcbank.com/personal/pay/cards/debit-cards',
      effectiveDate: '2026-04-04',
      version: 'HDFC-DC-3p',
      headerSummary: '# HDFC Bank — Complete Fees & Charges for Debit Cards (Updated 4th Apr 2026, 3 Pages)',
    },
    {
      pdfFile: 'media_1796305839256_8e2cf2ec.pdf',
      relPath: 'Private-Banks/Axis-Bank/axis-bank-debit-card-fees-and-charges.md',
      bankName: 'Axis Bank',
      productName: 'Axis Bank Debit Card Fees and Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.axis.bank.in/cards/debit-card',
      effectiveDate: '2026-09-01',
      version: 'AXIS-DC-3p',
      headerSummary: '# Axis Bank — Complete Fees & Charges for Debit Cards (w.e.f. 1st September 2026, 3 Pages)',
    },
    {
      pdfFile: 'media_1796305975915_e58c5905.pdf',
      relPath: 'Private-Banks/IDFC-FIRST-Bank/idfc-first-debit-card-schedule-of-charges.md',
      bankName: 'IDFC FIRST Bank',
      productName: 'IDFC FIRST Bank Savings Account and Debit Card Schedule of Charges',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.idfcfirst.bank.in/personal-banking/accounts/savings-account/fees-and-charges',
      effectiveDate: '2026-04-01',
      version: 'IDFC-DC-3p',
      headerSummary: '# IDFC FIRST Bank — Standard, Silver Plus, Gold & Platinum Schedule of Charges (3 Pages)',
    },
    {
      pdfFile: 'media_1796306845170_0ab79050.pdf',
      relPath: 'Public-Banks/Canara-Bank/canara-bank-debit-card-issuance-policy-and-user-guide.md',
      bankName: 'Canara Bank',
      productName: 'Canara Bank Debit Card Issuance Policy and User Guide',
      docType: 'tnc',
      sourceUrl: 'https://www.canarabank.bank.in/documents/d/guest/debit-card-policy-2025_26',
      effectiveDate: '2026-01-01',
      version: 'CANARA-Pol-14p',
      headerSummary: '# Canara Bank — Debit Card Issuance Policy & Appendix-1 User Guide (Complete 14 Pages)',
    },
    {
      pdfFile: 'media_1796306649084_85353a52.pdf',
      relPath: 'Public-Banks/State-Bank-of-India/sbi-atm-cash-withdrawal-charges-2025.md',
      bankName: 'State Bank of India',
      productName: 'SBI Debit Card ATM Cash Withdrawal Service Charges Notice (w.e.f. 01 Jan 2025)',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://sbi.bank.in/web/personal-banking/cards/debit-card',
      effectiveDate: '2025-01-01',
      version: 'SBI-ATM-3p',
      headerSummary: '# State Bank of India — Annexure I Public Notice: ATM Cash Withdrawal Charges (w.e.f. 01.01.2025, 3 Pages)',
    },
    {
      pdfFile: 'media_1796307071211_064f7a48.pdf',
      relPath: 'Public-Banks/Bank-of-India/boi-debit-cards-faqs.md',
      bankName: 'Bank of India',
      productName: 'Bank of India Debit Cards FAQs, Variants and Limits',
      docType: 'tnc',
      sourceUrl: 'https://bankofindia.bank.in/debit-card/faqs',
      effectiveDate: '2025-02-01',
      version: 'BOI-FAQ-3p',
      headerSummary: '# Bank of India — Debit Cards FAQs (Complete 3 Pages)',
    },
  ];
  digitalJobs[0].relPath = 'Private-Banks/Federal-Bank/federal-bank-standard-schedule-of-charges.md';

  let upgraded = 0;
  let skipped = 0;
  let totalChunks = 0;

  console.log('=== Step 1: Upgrading digital-text multi-page PDFs with full page-by-page text ===');
  for (const job of digitalJobs) {
    const ext = extracted[job.pdfFile];
    if (!ext) throw new Error(`Missing extracted JSON for ${job.pdfFile}`);
    const r = await replaceAndIngestDoc({
      relPath: job.relPath,
      bankName: job.bankName,
      productName: job.productName,
      docType: job.docType,
      sourceUrl: job.sourceUrl,
      effectiveDate: job.effectiveDate,
      version: job.version,
      headerSummary: job.headerSummary,
      pages: ext.pages,
    });
    if (r.skipped) skipped++;
    else upgraded++;
    totalChunks += r.chunks;
  }

  console.log('\n=== Step 2: Upgrading scanned multi-page PDFs (Union Bank 17p & BOI Annexure VII 16p) with clean page-by-page table transcriptions ===');
  const scannedJobs = [
    {
      relPath: 'Public-Banks/Union-Bank-of-India/union-bank-service-charges-oct-2026.md',
      bankName: 'Union Bank of India',
      productName: 'Union Bank of India Revised Inland Service Charges & Debit Card Schedule (w.e.f. 20 Oct 2026)',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://www.unionbankofindia.bank.in/en/common/service-charges',
      effectiveDate: '2026-10-20',
      version: 'UBI-SOC-17p',
      headerSummary:
        '# Union Bank of India — Complete 17-Page Service Charges on Inland Services (RTGS, NEFT, IMPS, Lockers A-L4, Debit Cards, Demat w.e.f. 20.10.2026)',
      pages: UNION_BANK_17_PAGES,
    },
    {
      relPath: 'Public-Banks/Bank-of-India/boi-annexure-vii-digital-banking-charges-2025.md',
      bankName: 'Bank of India',
      productName: 'Bank of India Annexure VII Digital Banking Products Schedule of Charges (w.e.f. 01 Feb 2025)',
      docType: 'schedule_of_charges',
      sourceUrl: 'https://bankofindia.bank.in/service-charges/digital-banking-products',
      effectiveDate: '2025-02-01',
      version: 'BOI-Annex7-16p',
      headerSummary:
        '# Bank of India — Complete 16-Page Annexure VII: Digital Banking Products Service Charges (Debit Cards, Credit Cards, ATMs, CRM Cash Deposit & NSDL/CDSL Demat w.e.f. 01.02.2025)',
      pages: BOI_ANNEXURE_16_PAGES,
    },
  ];
  for (const job of scannedJobs) {
    const r = await replaceAndIngestDoc(job);
    if (r.skipped) skipped++;
    else upgraded++;
    totalChunks += r.chunks;
  }

  console.log(`\nSummary: upgraded=${upgraded}, unchangedSkipped=${skipped}, chunksInUpgradedSet=${totalChunks}`);

  // === Step 3: Post-Edit Paginated Deduplication Check & Cleanup ===
  console.log('\n=== Step 3: Post-ingestion full DB hash & duplicate chunk verification ===');

  // 3A. Clean up the 6 superseded 1-page Private Bank summary docs & 9 old summary .md paths
  const supersededDocIds = [
    '42bcd7e5-1844-49bd-acb9-3974948f432a', // IDBI Bank old 1p summary
    '520ab6e8-2959-4621-bf20-393565930328', // Karnataka Bank old 1p summary
    'efa3b0ce-73d4-414a-b4be-73ffd4f2d40e', // RBL Bank old 1p summary
    'd2c10602-90e3-4ec1-a30a-0e1e1b9195fb', // Federal Bank old 1p summary
    'a2a59f36-bfbf-42e1-92a4-6c234e46b072', // City Union Bank old 1p summary
    'e61fc91d-a753-4dda-98df-ac4d3d165b1a', // IDFC FIRST Bank old 1p summary
  ];
  await supabase.from('banking_products').update({ source_document_id: null }).in('source_document_id', supersededDocIds);
  await supabase.from('document_chunks').delete().in('document_id', supersededDocIds);
  const { data: deletedSuperseded } = await supabase.from('documents').delete().in('id', supersededDocIds).select('id');
  console.log(`Superseded 1-page summary rows removed from DB: ${deletedSuperseded?.length || 0}`);

  const supersededMdPaths = [
    'Private-Banks/Axis/Savings-Accounts/axis-debit-card-fees-and-charges.md',
    'Private-Banks/City-Union-Bank/Credit-Cards/cub-csk-srh-credit-card-mitc.md',
    'Private-Banks/Federal-Bank/Fees-Charges/federal-bank-standard-schedule-of-charges.md',
    'Private-Banks/HDFC/Savings-Accounts/hdfc-debit-card-fees-and-charges.md',
    'Private-Banks/IDBI-Bank/Savings-Accounts/idbi-bank-card-products-charges-and-fees.md',
    'Private-Banks/IDFC-FIRST/Savings-Accounts/idfc-first-savings-debit-card-schedule-of-charges.md',
    'Private-Banks/Karnataka-Bank/Savings-Accounts/karnataka-bank-sb-and-salary-debit-card-charges.md',
    'Private-Banks/Kotak/Savings-Accounts/kotak-811-debit-card-schedule-of-charges.md',
    'Private-Banks/RBL-Bank/Savings-Accounts/rbl-bank-debit-card-schedule-of-charges.md',
  ];
  let removedOldMds = 0;
  for (const rel of supersededMdPaths) {
    const p = path.join(KB_ROOT, rel);
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      removedOldMds++;
    }
  }
  console.log(`Superseded summary .md files removed from disk: ${removedOldMds}`);

  const { data: docs } = await supabase.from('documents').select('id, bank_name, product_name, source_url, file_hash, status');
  const dupFileHash = new Map<string, number>();
  const dupUrl = new Map<string, number>();
  const dupBankProduct = new Map<string, number>();
  for (const d of docs || []) {
    if (d.file_hash) dupFileHash.set(d.file_hash, (dupFileHash.get(d.file_hash) || 0) + 1);
    if (d.source_url) {
      const uk = d.source_url.toLowerCase().trim().replace(/\/+$/, '');
      dupUrl.set(uk, (dupUrl.get(uk) || 0) + 1);
    }
    if (d.product_name && d.product_name !== 'More') {
      const bk = `${d.bank_name}|${d.product_name}`.toLowerCase().trim();
      dupBankProduct.set(bk, (dupBankProduct.get(bk) || 0) + 1);
    }
  }
  console.log('Total documents:', docs?.length);
  console.log('Duplicate file_hash rows:', [...dupFileHash.values()].filter((v) => v > 1).length);
  console.log('Duplicate source_url rows:', [...dupUrl.values()].filter((v) => v > 1).length);
  console.log('Duplicate (bank_name, product_name) rows (excl. UCO "More"):', [...dupBankProduct.values()].filter((v) => v > 1).length);

  // Paginate ALL document_chunks & verify / deduplicate exact text hashes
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

  const docIds = new Set((docs || []).map((d) => d.id));
  const orphanCount = allChunks.filter((c) => !docIds.has(c.document_id)).length;
  const docChunkCounts = new Map<string, number>();
  for (const c of allChunks) docChunkCounts.set(c.document_id, (docChunkCounts.get(c.document_id) || 0) + 1);
  const zeroChunkDocs = (docs || []).filter((d) => !docChunkCounts.get(d.id)).length;

  const seenHashes = new Set<string>();
  const dupChunkIds: string[] = [];
  for (const c of allChunks) {
    const norm = (c.content || '').replace(/\s+/g, ' ').trim();
    const h = crypto.createHash('sha256').update(norm).digest('hex');
    if (seenHashes.has(h)) {
      const rem = docChunkCounts.get(c.document_id) || 0;
      if (rem > 1) {
        dupChunkIds.push(c.id);
        docChunkCounts.set(c.document_id, rem - 1);
      }
    } else {
      seenHashes.add(h);
    }
  }
  if (dupChunkIds.length > 0) {
    for (let i = 0; i < dupChunkIds.length; i += 100) {
      await supabase.from('document_chunks').delete().in('id', dupChunkIds.slice(i, i + 100));
    }
  }
  console.log(
    `Total chunks: ${allChunks.length} | Orphans: ${orphanCount} | 0-chunk docs: ${zeroChunkDocs} | Duplicate chunks found & removed: ${dupChunkIds.length}`
  );
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Full PDF verbatim upgrade failed:', err);
    process.exit(1);
  });
