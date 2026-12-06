/**
 * Indian Number & Currency Parser
 * Robust deterministic parser for colloquial Hindi/Hinglish numeric phrases:
 * - "aadha crore" -> 50,00,000
 * - "dedh lakh" -> 1,50,000
 * - "dhai lakh" -> 2,50,000
 * - "sawa crore" -> 1,25,00,000
 * - "paune do lakh" -> 1,75,00,000
 * - "sadhe teen lakh" -> 3,50,000
 * - "50k", "1.5 cr", "20 saal", "dedh saal", "sadhe aath percent"
 */

import { RepaymentFrequency } from './financial-math.js';

export interface ParsedFinancialParams {
  principal?: number;
  tenureMonths?: number;
  annualRate?: number;
  frequency?: RepaymentFrequency;
  emiType?: 'standard' | 'step_up' | 'balloon';
  stepUpPercentage?: number;
  balloonPercentage?: number;
}

export class IndianNumberParser {
  private static readonly NUMBER_WORDS: Record<string, number> = {
    ek: 1,
    do: 2,
    teen: 3,
    char: 4,
    panch: 5,
    che: 6,
    chhah: 6,
    saat: 7,
    aath: 8,
    nau: 9,
    das: 10,
    gyarah: 11,
    barah: 12,
    terah: 13,
    chaudah: 14,
    pandrah: 15,
    solah: 16,
    satrah: 17,
    atharah: 18,
    unnis: 19,
    bees: 20,
    pachis: 25,
    tees: 30,
    paintees: 35,
    chalis: 40,
    pentalis: 45,
    pachas: 50,
    sath: 60,
    sattar: 70,
    assi: 80,
    nabbe: 90,
    sau: 100,
  };

  /**
   * Resolves a written word or digit into a numeric value
   */
  private static wordOrDigitToNumber(token: string): number | null {
    const clean = token.toLowerCase().trim();
    if (!isNaN(Number(clean))) {
      return Number(clean);
    }
    if (this.NUMBER_WORDS[clean] !== undefined) {
      return this.NUMBER_WORDS[clean];
    }
    return null;
  }

  /**
   * Parses colloquial Indian currency / principal amounts from text
   */
  static parsePrincipal(text: string): number | null {
    const lower = text.toLowerCase();

    // 1. Explicit Fractional Multipliers:
    // "aadha crore" / "aadhe cr" -> 0.5 * 10,000,000 = 50 Lakh
    if (/(?:aadha|aadhe|adhe|half)\s*(?:crore|cr|karod)/i.test(lower)) {
      return 5000000;
    }
    // "aadha lakh" / "half lakh" -> 50,000
    if (/(?:aadha|aadhe|adhe|half)\s*(?:lakh|lac|lac?s)/i.test(lower)) {
      return 50000;
    }
    // "dedh crore" -> 1.5 * 10,000,000 = 1.5 Cr
    if (/(?:dedh|dhedh|dhed)\s*(?:crore|cr|karod)/i.test(lower)) {
      return 15000000;
    }
    // "dedh lakh" -> 1.5 * 100,000 = 1,50,000
    if (/(?:dedh|dhedh|dhed)\s*(?:lakh|lac|lac?s)/i.test(lower)) {
      return 150000;
    }
    // "dhai crore" -> 2.5 * 10,000,000 = 2.5 Cr
    if (/(?:dhai|dhaye|dhaiya)\s*(?:crore|cr|karod)/i.test(lower)) {
      return 25000000;
    }
    // "dhai lakh" -> 2.5 * 100,000 = 2,50,000
    if (/(?:dhai|dhaye|dhaiya)\s*(?:lakh|lac|lac?s)/i.test(lower)) {
      return 250000;
    }
    // "paun lakh" -> 0.75 * 100,000 = 75,000
    if (/(?:paun|paune\s+ek)\s*(?:lakh|lac|lac?s)/i.test(lower)) {
      return 75000;
    }
    // "paun crore" -> 0.75 * 10,000,000 = 75,00,000
    if (/(?:paun|paune\s+ek)\s*(?:crore|cr|karod)/i.test(lower)) {
      return 7500000;
    }

    // 2. Sawa (+0.25):
    // "sawa crore" -> 1.25 Cr, "sawa teen crore" -> 3.25 Cr
    const sawaMatch = lower.match(/sawwa|sawa\s+([a-z0-9.]+)?\s*(crore|cr|karod|lakh|lac|lacs)/i);
    if (sawaMatch) {
      const baseNum = sawaMatch[1] ? this.wordOrDigitToNumber(sawaMatch[1]) : 1;
      const multiplier = sawaMatch[2].startsWith('c') || sawaMatch[2].startsWith('k') ? 10000000 : 100000;
      if (baseNum !== null) {
        return (baseNum + 0.25) * multiplier;
      }
    }

    // 3. Paune (-0.25):
    // "paune do lakh" -> 1.75 Lakh, "paune teen crore" -> 2.75 Cr
    const pauneMatch = lower.match(/(?:paune|pauna)\s+([a-z0-9.]+)\s*(crore|cr|karod|lakh|lac|lacs)/i);
    if (pauneMatch) {
      const targetNum = this.wordOrDigitToNumber(pauneMatch[1]);
      const multiplier = pauneMatch[2].startsWith('c') || pauneMatch[2].startsWith('k') ? 10000000 : 100000;
      if (targetNum !== null) {
        return (targetNum - 0.25) * multiplier;
      }
    }

    // 4. Sadhe (+0.5):
    // "sadhe teen lakh" -> 3.5 Lakh, "sadhe char crore" -> 4.5 Cr
    const sadheMatch = lower.match(/(?:sadhe|saadhe|saade)\s+([a-z0-9.]+)\s*(crore|cr|karod|lakh|lac|lacs)/i);
    if (sadheMatch) {
      const baseNum = this.wordOrDigitToNumber(sadheMatch[1]);
      const multiplier = sadheMatch[2].startsWith('c') || sadheMatch[2].startsWith('k') ? 10000000 : 100000;
      if (baseNum !== null) {
        return (baseNum + 0.5) * multiplier;
      }
    }

    // 5. Standard Digit or Word + Unit:
    // e.g. "25 lakh", "1.5 crore", "50k", "5000000", "pachas lakh"
    const standardUnitMatch = lower.match(
      /(?:(?:rs\.?|inr|₹)\s*)?([0-9]+(?:\.[0-9]+)?|[a-z]+)\s*(crore|cr\b|karod|lakh|lac|lacs|k\b|thousand|hazar|hazaar)/i
    );
    if (standardUnitMatch) {
      const rawNum = standardUnitMatch[1].replace(/,/g, '');
      const numVal = this.wordOrDigitToNumber(rawNum);
      const unit = standardUnitMatch[2].toLowerCase();

      if (numVal !== null) {
        if (unit.startsWith('c') || (unit.startsWith('k') && unit === 'karod')) {
          return numVal * 10000000;
        } else if (unit.startsWith('l')) {
          return numVal * 100000;
        } else if (unit === 'k' || unit.startsWith('th') || unit.startsWith('h')) {
          return numVal * 1000;
        }
      }
    }

    // 6. Direct numeric amount with Rupee symbol or plain large number:
    // e.g. "₹25,00,000", "Rs 5000000"
    const directMoneyMatch = lower.match(/(?:(?:rs\.?|inr|₹)\s*|\bloan\s*(?:of)?\s*)([0-9]{5,9})/i);
    if (directMoneyMatch) {
      return Number(directMoneyMatch[1]);
    }

    return null;
  }

  /**
   * Parses loan tenure in months from natural phrases
   */
  static parseTenureMonths(text: string): number | null {
    const lower = text.toLowerCase();

    // Fractional years:
    // "dedh saal" -> 1.5 * 12 = 18 months
    if (/(?:dedh|dhedh)\s*(?:saal|year|years|baras)/i.test(lower)) {
      return 18;
    }
    // "dhai saal" -> 2.5 * 12 = 30 months
    if (/(?:dhai|dhaye)\s*(?:saal|year|years|baras)/i.test(lower)) {
      return 30;
    }
    // "sadhe teen saal" -> 3.5 * 12 = 42 months
    const sadheYearMatch = lower.match(/(?:sadhe|saadhe)\s+([a-z0-9.]+)\s*(?:saal|years?|baras)/i);
    if (sadheYearMatch) {
      const base = this.wordOrDigitToNumber(sadheYearMatch[1]);
      if (base !== null) return Math.round((base + 0.5) * 12);
    }

    // Direct years (e.g. "20 saal", "15 years", "bees saal"):
    const yearMatch = lower.match(/([a-z0-9.]+)\s*(?:saal|years?|yrs?|baras)/i);
    if (yearMatch) {
      const val = this.wordOrDigitToNumber(yearMatch[1]);
      if (val !== null && val <= 40) {
        return Math.round(val * 12);
      }
    }

    // Direct months (e.g. "180 mahine", "240 months"):
    const monthMatch = lower.match(/([0-9]+)\s*(?:months?|mahine|mahina)/i);
    if (monthMatch) {
      return Number(monthMatch[1]);
    }

    return null;
  }

  /**
   * Parses annual interest rate percentage from natural text
   */
  static parseInterestRate(text: string): number | null {
    const lower = text.toLowerCase();

    // "sadhe aath percent" -> 8.5%
    if (/(?:sadhe|saadhe)\s*aath\s*(?:%|percent|pratishat)/i.test(lower)) {
      return 8.5;
    }
    // "paune nau percent" -> 8.75%
    if (/paune\s*nau\s*(?:%|percent|pratishat)/i.test(lower)) {
      return 8.75;
    }
    // "sawa aath percent" -> 8.25%
    if (/sawa\s*aath\s*(?:%|percent|pratishat)/i.test(lower)) {
      return 8.25;
    }

    // Standard rate match: e.g. "8.5%", "9.25 percent", "8.75% p.a."
    const rateMatch = lower.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:%|percent|pratishat)/i);
    if (rateMatch) {
      const rate = Number(rateMatch[1]);
      if (rate >= 3 && rate <= 50) {
        return rate;
      }
    }

    return null;
  }

  /**
   * Detects requested EMI structure (standard, step-up/graduated, or balloon)
   */
  static parseEmiStructure(text: string): {
    emiType: 'standard' | 'step_up' | 'balloon';
    stepUpPercentage?: number;
    balloonPercentage?: number;
  } {
    const lower = text.toLowerCase();

    // Step-up / Flexi / Graduated EMI:
    if (/(?:step-?up|flexipay|graduated|suruaat\s+mein\s+kam\s+emi|increasing\s+emi)/i.test(lower)) {
      // Check if custom step-up rate specified (default: 5% annual increase)
      const stepMatch = lower.match(/([0-9]+)%\s*(?:step-?up|increase|escalation)/i);
      const stepUpPercentage = stepMatch ? Number(stepMatch[1]) : 5;
      return { emiType: 'step_up', stepUpPercentage };
    }

    // Balloon / Bullet EMI:
    if (/(?:balloon|bullet|end\s+lump\s*sum|aakhri\s+mein\s+bada\s+amount)/i.test(lower)) {
      // Check if custom balloon percentage specified (default: 20% of principal)
      const balloonMatch = lower.match(/([0-9]+)%\s*balloon/i);
      const balloonPercentage = balloonMatch ? Number(balloonMatch[1]) : 20;
      return { emiType: 'balloon', balloonPercentage };
    }

    return { emiType: 'standard' };
  }

  /**
   * Detects requested repayment frequency (monthly, bi-weekly, weekly, accelerated bi-weekly)
   */
  static parseRepaymentFrequency(text: string): RepaymentFrequency {
    const lower = text.toLowerCase();
    if (/(?:accelerated\s*bi-?weekly|fast\s*bi-?weekly|smart\s*bi-?weekly)/i.test(lower)) {
      return 'accelerated_bi_weekly';
    }
    if (/(?:bi-?weekly|fortnightly|har\s*(?:do|2)\s*hafte|har\s*15\s*din)/i.test(lower)) {
      return 'bi_weekly';
    }
    if (/(?:weekly|har\s*hafte|prati\s*saptah)/i.test(lower)) {
      return 'weekly';
    }
    return 'monthly';
  }

  /**
   * Comprehensive extraction of all financial parameters from text
   */
  static parseAll(text: string): ParsedFinancialParams {
    const principal = this.parsePrincipal(text) || undefined;
    const tenureMonths = this.parseTenureMonths(text) || undefined;
    const annualRate = this.parseInterestRate(text) || undefined;
    const frequency = this.parseRepaymentFrequency(text);
    const { emiType, stepUpPercentage, balloonPercentage } = this.parseEmiStructure(text);

    return {
      principal,
      tenureMonths,
      annualRate,
      frequency,
      emiType,
      stepUpPercentage,
      balloonPercentage,
    };
  }
}
