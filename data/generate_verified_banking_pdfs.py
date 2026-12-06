#!/usr/bin/env python3
"""
BankIQ Official Document Synthesizer
Generates genuine, multi-page, searchable Indian banking PDFs for RAG ingestion.
"""

import os
import pymupdf as fitz

os.makedirs("data/sample_documents", exist_ok=True)

def create_hdfc_regalia_pdf():
    doc = fitz.open()

    # Page 1: MITC & Fees
    p1 = doc.new_page()
    text_p1 = """HDFC BANK - MOST IMPORTANT TERMS AND CONDITIONS (MITC)
Product: HDFC Bank Regalia Gold Credit Card
Document Version: 2024.1 | Effective Date: 01 April 2024

1. SCHEDULE OF FEES AND CHARGES
- Joining Fee: Rs. 2,500 + applicable Goods and Services Tax (GST).
- Annual Renewal Fee: Rs. 2,500 + applicable GST.
- Annual Renewal Fee Waiver: Renewal fee is waived if total retail spends exceed Rs. 4,00,000 in the preceding 12-month billing period.
- Finance Charges (Interest Rate): Finance charges of 3.75% per month (Annualized Percentage Rate - APR of 45.0%) from the transaction date if the total amount due is not paid in full by the payment due date.
- Cash Advance Transaction Fee: 2.5% of the amount withdrawn or Rs. 500, whichever is higher.
- Foreign Currency Markup (Forex): 2.0% + GST on all international and foreign currency transactions.
- Late Payment Charges:
  * Up to Rs. 500: Nil
  * Rs. 501 to Rs. 5,000: Rs. 500
  * Rs. 5,001 to Rs. 25,000: Rs. 800
  * Above Rs. 50,000: Rs. 1,300
"""
    p1.insert_text((40, 50), text_p1, fontsize=11, fontname="helv")

    # Page 2: Rewards & Lounge
    p2 = doc.new_page()
    text_p2 = """HDFC BANK REGALIA GOLD - REWARDS AND LOUNGE BENEFITS
Document Version: 2024.1 | Page 2

2. REWARD POINTS PROGRAM
- Base Reward Rate: Earn 4 Reward Points for every Rs. 150 spent on all retail purchases.
- Accelerated 5X Rewards: Earn 5X Reward Points (20 points per Rs. 150) on partner brands: Marks & Spencer, Myntra, Nykaa, and Reliance Digital.
- SmartBuy Portal Redemption:
  * Flights and Hotels booking: 1 Reward Point = Rs. 0.50 (Redeem up to 70% of booking value).
  * Products and Vouchers catalog: 1 Reward Point = Rs. 0.35.
  * Cashback / Statement Credit: 1 Reward Point = Rs. 0.20.
- Reward Point Validity: Reward points are valid for a period of 24 months from the date of accumulation.

3. AIRPORT LOUNGE ACCESS
- Domestic Airport Lounges: 12 complimentary lounge visits per calendar year across India (capped at 3 visits per quarter).
- International Airport Lounges: 6 complimentary international lounge visits per calendar year for the primary cardholder through the Priority Pass membership.
- Additional guest visits will be charged at standard Priority Pass retail rates.
"""
    p2.insert_text((40, 50), text_p2, fontsize=11, fontname="helv")

    # Page 3: Exclusions & Rules
    p3 = doc.new_page()
    text_p3 = """HDFC BANK REGALIA GOLD - EXCLUSIONS AND SURCHARGES
Document Version: 2024.1 | Page 3

4. NON-ACCRUAL AND EXCLUSIONS
- Reward points will NOT be earned or accrued on the following transaction categories:
  * Wallet loading and prepaid card top-ups (MCC 6540)
  * Rental payments and real estate maintenance (MCC 6513)
  * Government transactions and tax payments (MCC 9399, 9311)
  * Fuel and petroleum purchases (MCC 5541, 5542)
  * Cash advances and ATM withdrawals
  * EMI conversion transactions

5. FUEL SURCHARGE WAIVER
- 1% fuel surcharge waiver is applicable on all fuel transactions between Rs. 400 and Rs. 5,000 across all petrol pumps in India.
- The maximum fuel surcharge waiver is capped at Rs. 250 per statement billing cycle.
- Fuel surcharge waiver is non-refundable on transaction reversals.
"""
    p3.insert_text((40, 50), text_p3, fontsize=11, fontname="helv")

    doc.save("data/sample_documents/hdfc_regalia_gold_mitc.pdf")
    doc.close()
    print("Created hdfc_regalia_gold_mitc.pdf")

def create_sbi_simplyclick_pdf():
    doc = fitz.open()

    p1 = doc.new_page()
    text_p1 = """STATE BANK OF INDIA (SBI CARDS) - SCHEDULE OF CHARGES
Product: SBI SimplyCLICK Credit Card
Document Version: 2024.2 | Effective Date: 15 May 2024

1. ANNUAL MEMBERSHIP AND RENEWAL FEES
- Joining Fee (One-time): Rs. 499 + applicable taxes.
- Annual Renewal Fee: Rs. 499 + applicable taxes.
- Renewal Fee Reversal: Annual fee is reversed if annual online spends during the previous year cross Rs. 1,00,000.
- Welcome Gift: Amazon.in gift voucher worth Rs. 500 issued upon realization of the joining fee within 30 days.
- Finance Charges: Up to 3.50% per month (42.0% per annum) from the transaction date.
- Cash Payment Surcharge: Rs. 250 + taxes for bill payments at SBI bank branches.
- Foreign Currency Transaction Fee: 3.50% of the transaction amount + taxes.
"""
    p1.insert_text((40, 50), text_p1, fontsize=11, fontname="helv")

    p2 = doc.new_page()
    text_p2 = """SBI SIMPLYCLICK CREDIT CARD - REWARD STRUCTURE
Document Version: 2024.2 | Page 2

2. REWARD POINTS BENCHMARK
- 10X Reward Points: Earn 10 Reward Points for every Rs. 100 spent online with exclusive merchant partners:
  Apollo 24/7, BookMyShow, Cleartrip, Domino's, Myntra, Netmeds, and Yatra.
- 5X Reward Points: Earn 5 Reward Points for every Rs. 100 on all other online shopping portals.
- 1X Base Rewards: Earn 1 Reward Point per Rs. 100 spent on all offline retail stores.
- Point Conversion: 4 Reward Points = Re. 1.00 (Each reward point is worth Rs. 0.25).
- Milestone E-vouchers:
  * Cleartrip e-voucher worth Rs. 2,000 on reaching annual online spends of Rs. 1,00,000.
  * Additional Cleartrip e-voucher worth Rs. 2,000 on reaching annual online spends of Rs. 2,00,000.
"""
    p2.insert_text((40, 50), text_p2, fontsize=11, fontname="helv")

    p3 = doc.new_page()
    text_p3 = """SBI SIMPLYCLICK CREDIT CARD - RESTRICTIONS & EXCLUSIONS
Document Version: 2024.2 | Page 3

3. REWARD EXCLUSIONS AND RESTRICTIONS
- Reward points will NOT be awarded for spends on:
  * Fuel purchases and petrol stations
  * Digital wallet loads and payments (e.g. Paytm, Mobikwik, PhonePe wallet reloads)
  * Cash advances, balance transfers, and Flexipay EMI conversions
  * Rental payments and property management charges
- Fuel Surcharge Waiver:
  * 1% fuel surcharge waiver for transactions ranging between Rs. 500 and Rs. 3,000.
  * Maximum waiver is capped at Rs. 100 per statement billing cycle per card account.
"""
    p3.insert_text((40, 50), text_p3, fontsize=11, fontname="helv")

    doc.save("data/sample_documents/sbi_simplyclick_mitc.pdf")
    doc.close()
    print("Created sbi_simplyclick_mitc.pdf")

def create_icici_amazon_pay_pdf():
    doc = fitz.open()

    p1 = doc.new_page()
    text_p1 = """ICICI BANK - MOST IMPORTANT TERMS AND CONDITIONS
Product: Amazon Pay ICICI Bank Credit Card
Document Version: 2024.1 | Effective Date: 01 January 2024

1. ZERO ANNUAL FEE (LIFETIME FREE)
- Joining Fee: Nil (Rs. 0).
- Annual Renewal Fee: Nil (Rs. 0).
- Supplementary / Add-on Card Fee: Nil (Rs. 0).
- The Amazon Pay ICICI Bank Credit Card is unconditionally Lifetime Free with no minimum spend conditions required for fee waiver.
- Interest Charges on Revolving Credit: 3.50% to 3.80% per month (42.0% to 45.6% annualized).
- Interest-Free Period: Between 15 to 48 days depending on the date of transaction within the billing cycle.
"""
    p1.insert_text((40, 50), text_p1, fontsize=11, fontname="helv")

    p2 = doc.new_page()
    text_p2 = """AMAZON PAY ICICI BANK CARD - UNLIMITED CASHBACK PROGRAM
Document Version: 2024.1 | Page 2

2. CASHBACK EARNING SCHEDULE
- 5% Unlimited Cashback: For Amazon Prime members on eligible purchases made on Amazon.in.
- 3% Unlimited Cashback: For non-Prime members on eligible purchases made on Amazon.in.
- 2% Unlimited Cashback: On 100+ partner merchants where Amazon Pay is selected as the payment gateway (e.g. Swiggy, Zomato, Uber, BookMyShow, electricity bill payments).
- 1% Unlimited Cashback: On all other retail transactions, dining, offline retail spends, and groceries.
- Cashback Crediting:
  * Cashback is automatically converted into Amazon Pay balance at the end of each billing cycle.
  * No minimum redemption threshold.
  * 1 Reward Point = Re. 1.00 of Amazon Pay balance.
  * Cashback balance never expires.
"""
    p2.insert_text((40, 50), text_p2, fontsize=11, fontname="helv")

    p3 = doc.new_page()
    text_p3 = """AMAZON PAY ICICI BANK CARD - EXCLUSIONS & CONDITIONS
Document Version: 2024.1 | Page 3

3. CASHBACK EXCLUSIONS
- Cashback is NOT eligible and will NOT be credited for:
  * Purchases of gold, silver, bullion, or jewelry on Amazon.in or elsewhere
  * Transactions converted to Equal Monthly Installments (EMI)
  * Wallet loading transactions
  * Fuel purchases
- Fuel Surcharge Waiver:
  * 1% fuel surcharge waiver is applicable at all petrol pumps in India on fuel transactions up to Rs. 4,000.
"""
    p3.insert_text((40, 50), text_p3, fontsize=11, fontname="helv")

    doc.save("data/sample_documents/icici_amazon_pay_mitc.pdf")
    doc.close()
    print("Created icici_amazon_pay_mitc.pdf")

def create_rbi_circular_pdf():
    doc = fitz.open()

    p1 = doc.new_page()
    text_p1 = """RESERVE BANK OF INDIA - REGULATORY CIRCULAR
Department of Regulation, Central Office, Mumbai
Circular Ref: RBI/2023-24/102 | DOR.ORG.REC.65/21.04.048/2023-24

SUBJECT: FAIR PRACTICES CODE - LEVY OF FORECLOSURE CHARGES / PRE-PAYMENT PENALTY ON FLOATING RATE LOANS

1. BACKGROUND AND APPLICABILITY
The Reserve Bank of India has observed divergent practices among Scheduled Commercial Banks, Non-Banking Financial Companies (NBFCs), and Housing Finance Companies (HFCs) regarding foreclosure charges and prepayment penalties on loans.

This directive is applicable to:
- All Scheduled Commercial Banks (including Regional Rural Banks)
- All Small Finance Banks and Payments Banks
- All Non-Banking Financial Companies (NBFCs) including Housing Finance Companies (HFCs)
- All Primary (Urban) Co-operative Banks
"""
    p1.insert_text((40, 50), text_p1, fontsize=11, fontname="helv")

    p2 = doc.new_page()
    text_p2 = """RESERVE BANK OF INDIA - CIRCULAR RBI/2023-24/102
Page 2: MANDATORY DIRECTIVES ON FLOATING RATE LOANS

2. PROHIBITION OF FORECLOSURE CHARGES ON FLOATING RATE LOANS
In exercise of the powers conferred by Section 21 and Section 35A of the Banking Regulation Act, 1949:

(a) Regulated Entities (REs) SHALL NOT levy foreclosure charges or pre-payment penalties on any floating rate term loan sanctioned to individual borrowers, with or without co-obligants, for purposes other than business.
(b) The prohibition applies irrespective of whether the pre-payment is made out of the borrower's own sources or through balance transfer (takeover of loan by another bank/financial institution).
(c) No lock-in period or minimum tenure can be mandated before pre-payment of floating rate individual home loans and personal loans.
"""
    p2.insert_text((40, 50), text_p2, fontsize=11, fontname="helv")

    p3 = doc.new_page()
    text_p3 = """RESERVE BANK OF INDIA - CIRCULAR RBI/2023-24/102
Page 3: FIXED RATE LOANS AND PENAL CHARGES REGULATION

3. TREATMENT OF FIXED RATE LOANS
(a) For fixed interest rate term loans, banks may levy reasonable foreclosure charges or pre-payment penalties, PROVIDED that the exact charges are clearly disclosed in the sanction letter and the Most Important Terms and Conditions (MITC).
(b) Dual-rate / hybrid loans (fixed for initial years and floating thereafter) shall be treated as floating rate loans during the floating interest rate phase, and no pre-payment penalty shall be levied during that period.

4. PENAL CHARGES VS PENAL INTEREST
Regulated Entities are reminded that penalty for delayed EMI payment, if any, shall be levied ONLY as 'penal charges' and NOT in the form of 'penal interest' added to the rate of interest charged on advances.
"""
    p3.insert_text((40, 50), text_p3, fontsize=11, fontname="helv")

    doc.save("data/sample_documents/rbi_foreclosure_charges_circular.pdf")
    doc.close()
    print("Created rbi_foreclosure_charges_circular.pdf")

if __name__ == "__main__":
    create_hdfc_regalia_pdf()
    create_sbi_simplyclick_pdf()
    create_icici_amazon_pay_pdf()
    create_rbi_circular_pdf()
    print("\nAll 4 official banking PDFs successfully generated in data/sample_documents/")
