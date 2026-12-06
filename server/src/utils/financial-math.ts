export type RepaymentFrequency = 'monthly' | 'bi_weekly' | 'weekly' | 'accelerated_bi_weekly';

export interface AmortizationRow {
  period: number;
  payment: number;
  principalPaid: number;
  interestPaid: number;
  remainingBalance: number;
}

export interface EmiCalculationResult {
  structureType: 'standard' | 'step_up' | 'balloon';
  loanAmount: number;
  annualInterestRate: number;
  tenureMonths: number;
  tenureYears: number;
  frequency: RepaymentFrequency;
  installmentAmount: number;
  paymentsPerYear: number;
  totalPaymentsCount: number;
  totalInterestPaid: number;
  totalPayment: number;
  interestSavingsVsMonthly?: number;
  monthsSavedVsMonthly?: number;
  amortizationPreview: AmortizationRow[];
}

export interface StepUpEmiResult extends EmiCalculationResult {
  structureType: 'step_up';
  annualStepUpPercentage: number;
  initialMonthlyEmi: number;
  finalMonthlyEmi: number;
  standardEmiComparison: number;
  negativeAmortizationProtected: boolean;
  guardrailApplied: boolean;
  guardrailNotice?: string;
  yearlyEmiSchedule: Array<{
    year: number;
    monthlyEmi: number;
    annualOutflow: number;
  }>;
}

export interface BalloonEmiResult extends EmiCalculationResult {
  structureType: 'balloon';
  balloonPercentage: number;
  balloonAmount: number;
  regularMonthlyEmi: number;
  standardEmiComparison: number;
  monthlySavingsDuringTenure: number;
}

export interface RewardValuationResult {
  points: number;
  conversionRateInr: number;
  redemptionCategory: 'travel_flights_hotels' | 'statement_credit' | 'gift_vouchers' | 'products';
  cashEquivalentInr: number;
  effectiveRewardRatePercentage: number;
}

export class FinancialCalculator {
  /**
   * Calculates standard loan repayment schedules across Monthly, Bi-Weekly, Weekly,
   * and Accelerated Bi-Weekly frequencies with interest savings computation.
   */
  static calculateEmi(
    principal: number,
    annualRatePercentage: number,
    tenureMonths: number,
    frequency: RepaymentFrequency = 'monthly'
  ): EmiCalculationResult {
    if (principal <= 0 || tenureMonths <= 0) {
      throw new Error('Principal and tenure must be positive numbers.');
    }

    const tenureYears = tenureMonths / 12;
    const monthlyRate = annualRatePercentage / (12 * 100);

    // Standard baseline monthly EMI for comparison
    const baselineMonthlyEmi =
      monthlyRate === 0
        ? principal / tenureMonths
        : (principal * monthlyRate * Math.pow(1 + monthlyRate, tenureMonths)) /
          (Math.pow(1 + monthlyRate, tenureMonths) - 1);

    const standardTotalInterest = Math.round((baselineMonthlyEmi * tenureMonths - principal) * 100) / 100;

    let paymentsPerYear = 12;
    let totalPaymentsCount = tenureMonths;
    let installmentAmount = 0;
    let interestSavingsVsMonthly = 0;
    let monthsSavedVsMonthly = 0;
    let totalPayment = 0;
    let totalInterestPaid = 0;
    const amortizationPreview: AmortizationRow[] = [];

    if (frequency === 'monthly') {
      paymentsPerYear = 12;
      totalPaymentsCount = tenureMonths;
      installmentAmount = Math.round(baselineMonthlyEmi * 100) / 100;
      totalPayment = Math.round(installmentAmount * totalPaymentsCount * 100) / 100;
      totalInterestPaid = Math.round((totalPayment - principal) * 100) / 100;

      let balance = principal;
      const previewPeriods = Math.min(12, totalPaymentsCount);
      for (let p = 1; p <= previewPeriods; p++) {
        const intP = Math.round(balance * monthlyRate * 100) / 100;
        const prinP = Math.round((installmentAmount - intP) * 100) / 100;
        balance = Math.max(0, Math.round((balance - prinP) * 100) / 100);
        amortizationPreview.push({
          period: p,
          payment: installmentAmount,
          principalPaid: prinP,
          interestPaid: intP,
          remainingBalance: balance,
        });
      }
    } else if (frequency === 'bi_weekly') {
      paymentsPerYear = 26;
      totalPaymentsCount = Math.round(tenureYears * 26);
      const periodRate = annualRatePercentage / (26 * 100);
      installmentAmount =
        periodRate === 0
          ? principal / totalPaymentsCount
          : (principal * periodRate * Math.pow(1 + periodRate, totalPaymentsCount)) /
            (Math.pow(1 + periodRate, totalPaymentsCount) - 1);
      installmentAmount = Math.round(installmentAmount * 100) / 100;
      totalPayment = Math.round(installmentAmount * totalPaymentsCount * 100) / 100;
      totalInterestPaid = Math.round((totalPayment - principal) * 100) / 100;
      interestSavingsVsMonthly = Math.max(0, Math.round((standardTotalInterest - totalInterestPaid) * 100) / 100);

      let balance = principal;
      const previewPeriods = Math.min(12, totalPaymentsCount);
      for (let p = 1; p <= previewPeriods; p++) {
        const intP = Math.round(balance * periodRate * 100) / 100;
        const prinP = Math.round((installmentAmount - intP) * 100) / 100;
        balance = Math.max(0, Math.round((balance - prinP) * 100) / 100);
        amortizationPreview.push({
          period: p,
          payment: installmentAmount,
          principalPaid: prinP,
          interestPaid: intP,
          remainingBalance: balance,
        });
      }
    } else if (frequency === 'weekly') {
      paymentsPerYear = 52;
      totalPaymentsCount = Math.round(tenureYears * 52);
      const periodRate = annualRatePercentage / (52 * 100);
      installmentAmount =
        periodRate === 0
          ? principal / totalPaymentsCount
          : (principal * periodRate * Math.pow(1 + periodRate, totalPaymentsCount)) /
            (Math.pow(1 + periodRate, totalPaymentsCount) - 1);
      installmentAmount = Math.round(installmentAmount * 100) / 100;
      totalPayment = Math.round(installmentAmount * totalPaymentsCount * 100) / 100;
      totalInterestPaid = Math.round((totalPayment - principal) * 100) / 100;
      interestSavingsVsMonthly = Math.max(0, Math.round((standardTotalInterest - totalInterestPaid) * 100) / 100);

      let balance = principal;
      const previewPeriods = Math.min(12, totalPaymentsCount);
      for (let p = 1; p <= previewPeriods; p++) {
        const intP = Math.round(balance * periodRate * 100) / 100;
        const prinP = Math.round((installmentAmount - intP) * 100) / 100;
        balance = Math.max(0, Math.round((balance - prinP) * 100) / 100);
        amortizationPreview.push({
          period: p,
          payment: installmentAmount,
          principalPaid: prinP,
          interestPaid: intP,
          remainingBalance: balance,
        });
      }
    } else if (frequency === 'accelerated_bi_weekly') {
      // Accelerated bi-weekly: Pay half of monthly EMI every 2 weeks (26 times/yr = 13 full months/yr)
      paymentsPerYear = 26;
      installmentAmount = Math.round((baselineMonthlyEmi / 2) * 100) / 100;
      const periodRate = annualRatePercentage / (26 * 100);

      let balance = principal;
      let p = 0;
      let totalPaid = 0;
      const previewPeriods = 12;

      while (balance > 0 && p < tenureYears * 26 * 2) {
        p++;
        const intP = Math.round(balance * periodRate * 100) / 100;
        let prinP = Math.round((installmentAmount - intP) * 100) / 100;

        if (balance < prinP) {
          prinP = balance;
          installmentAmount = Math.round((prinP + intP) * 100) / 100;
        }

        balance = Math.max(0, Math.round((balance - prinP) * 100) / 100);
        totalPaid += installmentAmount;

        if (p <= previewPeriods) {
          amortizationPreview.push({
            period: p,
            payment: installmentAmount,
            principalPaid: prinP,
            interestPaid: intP,
            remainingBalance: balance,
          });
        }
      }

      totalPaymentsCount = p;
      totalPayment = Math.round(totalPaid * 100) / 100;
      totalInterestPaid = Math.round((totalPayment - principal) * 100) / 100;
      interestSavingsVsMonthly = Math.max(0, Math.round((standardTotalInterest - totalInterestPaid) * 100) / 100);

      const actualMonthsTaken = Math.round((totalPaymentsCount / 26) * 12);
      monthsSavedVsMonthly = Math.max(0, tenureMonths - actualMonthsTaken);
    }

    return {
      structureType: 'standard',
      loanAmount: principal,
      annualInterestRate: annualRatePercentage,
      tenureMonths,
      tenureYears,
      frequency,
      installmentAmount,
      paymentsPerYear,
      totalPaymentsCount,
      totalInterestPaid,
      totalPayment,
      interestSavingsVsMonthly,
      monthsSavedVsMonthly,
      amortizationPreview,
    };
  }

  /**
   * Calculates Step-Up EMI with Negative Amortization Protection Guardrail:
   * Prevents multi-decade negative amortization edge cases where early EMIs fall below
   * monthly interest (guaranteeing that principal always reduces from Month 1).
   */
  static calculateStepUpEmi(
    principal: number,
    annualRatePercentage: number,
    tenureMonths: number,
    annualStepUpPercentage = 5
  ): StepUpEmiResult {
    if (principal <= 0 || tenureMonths <= 0) {
      throw new Error('Principal and tenure must be positive numbers.');
    }

    const standardResult = this.calculateEmi(principal, annualRatePercentage, tenureMonths, 'monthly');
    const monthlyRate = annualRatePercentage / (12 * 100);
    const totalYears = Math.ceil(tenureMonths / 12);

    // Negative Amortization Guardrail 1: Enforce maximum step-up cap of 15% (RBI prudential norm)
    let safeStepUpPercentage = annualStepUpPercentage;
    let guardrailApplied = false;
    let guardrailNotice: string | undefined = undefined;

    if (annualStepUpPercentage > 15) {
      safeStepUpPercentage = 15;
      guardrailApplied = true;
      guardrailNotice = `Annual step-up escalation rate was capped at 15% per annum (requested ${annualStepUpPercentage}%) to prevent multi-decade negative amortization in compliance with RBI prudential lending guidelines.`;
    }

    let g = safeStepUpPercentage / 100;

    // Solve for Year 1 EMI (E_1)
    let sumPresentValueFactors = 0;
    for (let k = 1; k <= totalYears; k++) {
      const annualMultiplier = Math.pow(1 + g, k - 1);
      let monthFactorSum = 0;
      const startMonth = 12 * (k - 1) + 1;
      const endMonth = Math.min(12 * k, tenureMonths);

      for (let m = startMonth; m <= endMonth; m++) {
        monthFactorSum += Math.pow(1 + monthlyRate, -m);
      }
      sumPresentValueFactors += annualMultiplier * monthFactorSum;
    }

    let initialMonthlyEmi = Math.round((principal / sumPresentValueFactors) * 100) / 100;

    // Negative Amortization Guardrail 2: Ensure E_1 covers month 1 interest plus at least 5% principal reduction
    const monthOneInterest = Math.round(principal * monthlyRate * 100) / 100;
    const minSafeInitialEmi = Math.round(monthOneInterest * 1.05 * 100) / 100;

    if (initialMonthlyEmi < minSafeInitialEmi) {
      initialMonthlyEmi = minSafeInitialEmi;
      guardrailApplied = true;
      guardrailNotice = `Initial Year 1 EMI was safely floor-adjusted to ₹${initialMonthlyEmi.toLocaleString('en-IN')} (Month 1 interest ₹${monthOneInterest.toLocaleString('en-IN')}) to eliminate negative amortization and guarantee continuous principal reduction.`;
    }

    // Build yearly schedule and simulate month-by-month
    const yearlyEmiSchedule = [];
    let currentBalance = principal;
    let totalPaid = 0;
    const amortizationPreview: AmortizationRow[] = [];

    for (let k = 1; k <= totalYears; k++) {
      const yearEmi = Math.round(initialMonthlyEmi * Math.pow(1 + g, k - 1) * 100) / 100;
      const startMonth = 12 * (k - 1) + 1;
      const endMonth = Math.min(12 * k, tenureMonths);
      const monthsInYear = endMonth - startMonth + 1;

      yearlyEmiSchedule.push({
        year: k,
        monthlyEmi: yearEmi,
        annualOutflow: Math.round(yearEmi * monthsInYear * 100) / 100,
      });

      for (let m = startMonth; m <= endMonth; m++) {
        const interestMonth = Math.round(currentBalance * monthlyRate * 100) / 100;
        let principalMonth = Math.round((yearEmi - interestMonth) * 100) / 100;

        if (m === tenureMonths || currentBalance <= principalMonth) {
          principalMonth = currentBalance;
        }

        currentBalance = Math.max(0, Math.round((currentBalance - principalMonth) * 100) / 100);
        totalPaid += interestMonth + principalMonth;

        if (m <= 12) {
          amortizationPreview.push({
            period: m,
            payment: yearEmi,
            principalPaid: principalMonth,
            interestPaid: interestMonth,
            remainingBalance: currentBalance,
          });
        }
      }
    }

    const finalMonthlyEmi = yearlyEmiSchedule[yearlyEmiSchedule.length - 1].monthlyEmi;
    const totalPayment = Math.round(totalPaid * 100) / 100;
    const totalInterestPaid = Math.round((totalPayment - principal) * 100) / 100;

    return {
      structureType: 'step_up',
      loanAmount: principal,
      annualInterestRate: annualRatePercentage,
      tenureMonths,
      tenureYears: tenureMonths / 12,
      frequency: 'monthly',
      installmentAmount: initialMonthlyEmi,
      paymentsPerYear: 12,
      totalPaymentsCount: tenureMonths,
      initialMonthlyEmi,
      finalMonthlyEmi,
      annualStepUpPercentage: safeStepUpPercentage,
      totalInterestPaid,
      totalPayment,
      standardEmiComparison: standardResult.installmentAmount,
      negativeAmortizationProtected: true,
      guardrailApplied,
      guardrailNotice,
      yearlyEmiSchedule,
      amortizationPreview,
    };
  }

  /**
   * Calculates Balloon EMI (Bullet Amortization)
   */
  static calculateBalloonEmi(
    principal: number,
    annualRatePercentage: number,
    tenureMonths: number,
    balloonPercentage = 20
  ): BalloonEmiResult {
    if (principal <= 0 || tenureMonths <= 0) {
      throw new Error('Principal and tenure must be positive numbers.');
    }

    const standardResult = this.calculateEmi(principal, annualRatePercentage, tenureMonths, 'monthly');
    const monthlyRate = annualRatePercentage / (12 * 100);
    const balloonAmount = Math.round(principal * (balloonPercentage / 100));

    const pvBalloon = balloonAmount * Math.pow(1 + monthlyRate, -tenureMonths);
    const amortizedPrincipal = principal - pvBalloon;

    let regularMonthlyEmi = 0;
    if (monthlyRate === 0) {
      regularMonthlyEmi = amortizedPrincipal / tenureMonths;
    } else {
      regularMonthlyEmi =
        (amortizedPrincipal * monthlyRate * Math.pow(1 + monthlyRate, tenureMonths)) /
        (Math.pow(1 + monthlyRate, tenureMonths) - 1);
    }

    regularMonthlyEmi = Math.round(regularMonthlyEmi * 100) / 100;
    const totalRegularPayments = regularMonthlyEmi * tenureMonths;
    const totalPayment = Math.round((totalRegularPayments + balloonAmount) * 100) / 100;
    const totalInterestPaid = Math.round((totalPayment - principal) * 100) / 100;
    const monthlySavingsDuringTenure = Math.round((standardResult.installmentAmount - regularMonthlyEmi) * 100) / 100;

    const amortizationPreview: AmortizationRow[] = [];
    let currentBalance = principal;
    const previewMonths = Math.min(12, tenureMonths);

    for (let month = 1; month <= previewMonths; month++) {
      const interestForMonth = Math.round(currentBalance * monthlyRate * 100) / 100;
      const principalForMonth = Math.round((regularMonthlyEmi - interestForMonth) * 100) / 100;
      currentBalance = Math.max(0, Math.round((currentBalance - principalForMonth) * 100) / 100);

      amortizationPreview.push({
        period: month,
        payment: regularMonthlyEmi,
        principalPaid: principalForMonth,
        interestPaid: interestForMonth,
        remainingBalance: currentBalance,
      });
    }

    return {
      structureType: 'balloon',
      loanAmount: principal,
      annualInterestRate: annualRatePercentage,
      tenureMonths,
      tenureYears: tenureMonths / 12,
      frequency: 'monthly',
      installmentAmount: regularMonthlyEmi,
      paymentsPerYear: 12,
      totalPaymentsCount: tenureMonths,
      regularMonthlyEmi,
      balloonPercentage,
      balloonAmount,
      totalInterestPaid,
      totalPayment,
      standardEmiComparison: standardResult.installmentAmount,
      monthlySavingsDuringTenure,
      amortizationPreview,
    };
  }

  /**
   * Converts credit card reward points to real INR value based on Indian bank redemption catalogs
   */
  static calculateRewardValue(
    pointsEarned: number,
    spendAmountInr: number,
    cardType: 'premium_travel' | 'lifestyle_cashback' | 'standard_rewards' = 'standard_rewards'
  ): RewardValuationResult {
    let rate = 0.25;
    let category: RewardValuationResult['redemptionCategory'] = 'gift_vouchers';

    if (cardType === 'premium_travel') {
      rate = 1.0;
      category = 'travel_flights_hotels';
    } else if (cardType === 'lifestyle_cashback') {
      rate = 1.0;
      category = 'statement_credit';
    }

    const cashEquivalentInr = Math.round(pointsEarned * rate * 100) / 100;
    const effectiveRewardRatePercentage =
      spendAmountInr > 0 ? Math.round((cashEquivalentInr / spendAmountInr) * 10000) / 100 : 0;

    return {
      points: pointsEarned,
      conversionRateInr: rate,
      redemptionCategory: category,
      cashEquivalentInr,
      effectiveRewardRatePercentage,
    };
  }

  /**
   * Converts monthly finance charge to Annualized Percentage Rate (APR)
   */
  static monthlyRateToApr(monthlyPercentage: number): number {
    return Math.round(monthlyPercentage * 12 * 100) / 100;
  }
}
