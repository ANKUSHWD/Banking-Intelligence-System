import React, { useState, useEffect } from 'react';
import { Calculator, ShieldCheck, TrendingUp, Layers, Award, ArrowDownRight, AlertTriangle, Bot } from 'lucide-react';
import { safeReadJson } from '../lib/http.js';

interface AmortizationRow {
  period?: number;
  month?: number;
  payment?: number;
  emi?: number;
  principalPaid: number;
  interestPaid: number;
  remainingBalance: number;
}

interface YearlySchedule {
  year: number;
  monthlyEmi: number;
  annualOutflow: number;
}

type RepaymentFrequency = 'monthly' | 'bi_weekly' | 'weekly' | 'accelerated_bi_weekly';

interface LoanCalculatorProps {
  onAskAboutLoan?: (question: string) => void;
}

export const LoanCalculator: React.FC<LoanCalculatorProps> = ({ onAskAboutLoan }) => {
  const [loanAmount, setLoanAmount] = useState<number>(3000000); // 30 Lakhs
  const [interestRate, setInterestRate] = useState<number>(8.75); // 8.75%
  const [tenureYears, setTenureYears] = useState<number>(20); // 20 years
  const [structureType, setStructureType] = useState<'standard' | 'step_up' | 'balloon'>('standard');
  const [frequency, setFrequency] = useState<RepaymentFrequency>('monthly');
  const [stepUpPercentage, setStepUpPercentage] = useState<number>(5); // 5% annual escalation
  const [balloonPercentage, setBalloonPercentage] = useState<number>(20); // 20% final balloon

  const [emi, setEmi] = useState<number>(0);
  const [totalInterest, setTotalInterest] = useState<number>(0);
  const [totalPayment, setTotalPayment] = useState<number>(0);
  const [standardEmiComparison, setStandardEmiComparison] = useState<number>(0);
  const [initialEmi, setInitialEmi] = useState<number>(0);
  const [finalEmi, setFinalEmi] = useState<number>(0);
  const [balloonAmount, setBalloonAmount] = useState<number>(0);
  const [interestSavings, setInterestSavings] = useState<number>(0);
  const [monthsSaved, setMonthsSaved] = useState<number>(0);
  const [guardrailApplied, setGuardrailApplied] = useState<boolean>(false);
  const [guardrailNotice, setGuardrailNotice] = useState<string>('');
  const [yearlySchedule, setYearlySchedule] = useState<YearlySchedule[]>([]);
  const [amortization, setAmortization] = useState<AmortizationRow[]>([]);

  const calculateLoan = async (signal?: AbortSignal) => {
    try {
      const tenureMonths = tenureYears * 12;
      const response = await fetch('/api/loans/calculate-emi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          principal: loanAmount,
          annualInterestRate: interestRate,
          tenureMonths,
          structureType,
          frequency,
          stepUpPercentage,
          balloonPercentage,
        }),
      });
      if (signal?.aborted) return;

      if (response.ok) {
        const data = await safeReadJson(response);
        const installment =
          data?.installmentAmount ??
          data?.initialMonthlyEmi ??
          data?.regularMonthlyEmi ??
          data?.monthlyEmi;
        if (data && typeof installment === 'number' && Number.isFinite(installment)) {
          setEmi(installment);
          setTotalInterest(typeof data.totalInterestPaid === 'number' ? data.totalInterestPaid : 0);
          setTotalPayment(typeof data.totalPayment === 'number' ? data.totalPayment : installment);
          setAmortization(Array.isArray(data.amortizationPreview) ? data.amortizationPreview : []);
          setStandardEmiComparison(
            typeof data.standardEmiComparison === 'number' ? data.standardEmiComparison : installment
          );
          setInterestSavings(typeof data.interestSavingsVsMonthly === 'number' ? data.interestSavingsVsMonthly : 0);
          setMonthsSaved(typeof data.monthsSavedVsMonthly === 'number' ? data.monthsSavedVsMonthly : 0);
          setGuardrailApplied(Boolean(data.guardrailApplied));
          setGuardrailNotice(data.guardrailNotice || '');

          if (data.structureType === 'step_up') {
            setInitialEmi(typeof data.initialMonthlyEmi === 'number' ? data.initialMonthlyEmi : installment);
            setFinalEmi(typeof data.finalMonthlyEmi === 'number' ? data.finalMonthlyEmi : installment);
            setYearlySchedule(Array.isArray(data.yearlyEmiSchedule) ? data.yearlyEmiSchedule : []);
          } else if (data.structureType === 'balloon') {
            setBalloonAmount(typeof data.balloonAmount === 'number' ? data.balloonAmount : 0);
          }
          return;
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) return;
      // Local fallback calculation if backend is disconnected
    }

    // Client-side fallback
    const tenureMonths = tenureYears * 12;
    const monthlyRate = interestRate / (12 * 100);
    const calculatedEmi =
      monthlyRate === 0
        ? loanAmount / tenureMonths
        : (loanAmount * monthlyRate * Math.pow(1 + monthlyRate, tenureMonths)) /
          (Math.pow(1 + monthlyRate, tenureMonths) - 1);

    const roundedEmi = Math.round(calculatedEmi);
    const totalPay = Math.round(roundedEmi * tenureMonths);
    const totalInt = Math.round(totalPay - loanAmount);

    setEmi(roundedEmi);
    setStandardEmiComparison(roundedEmi);
    setTotalPayment(totalPay);
    setTotalInterest(totalInt);
    setInterestSavings(0);
    setMonthsSaved(0);
    setGuardrailApplied(false);

    let balance = loanAmount;
    const preview: AmortizationRow[] = [];
    for (let m = 1; m <= 12; m++) {
      const intMonth = Math.round(balance * monthlyRate);
      const prinMonth = Math.round(roundedEmi - intMonth);
      balance = Math.max(0, balance - prinMonth);
      preview.push({
        period: m,
        payment: roundedEmi,
        principalPaid: prinMonth,
        interestPaid: intMonth,
        remainingBalance: balance,
      });
    }
    setAmortization(preview);
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void calculateLoan(controller.signal);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loanAmount, interestRate, tenureYears, structureType, frequency, stepUpPercentage, balloonPercentage]);

  const principalRatio = totalPayment > 0 ? (loanAmount / totalPayment) * 100 : 50;
  const interestRatio = totalPayment > 0 ? (totalInterest / totalPayment) * 100 : 50;

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center space-x-2">
          <Calculator className="w-6 h-6 text-sky-500 dark:text-sky-400" />
          <span>Loan Intelligence & Advanced Amortization Engine</span>
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Calculate standard reducing EMI, Step-Up (SBI FlexiPay graduated EMIs), and Balloon (bullet repayment) structures with RBI regulatory compliance.
        </p>
      </div>

      {/* Structure Selector Tabs */}
      <div className="bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1.5 rounded-2xl flex flex-wrap gap-2 text-xs font-semibold">
        <button
          onClick={() => setStructureType('standard')}
          className={`flex-1 min-w-[140px] py-2.5 px-3 rounded-xl transition-all flex items-center justify-center space-x-2 ${
            structureType === 'standard'
              ? 'bg-sky-500 text-white shadow-md shadow-sky-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Standard Fixed EMI</span>
        </button>

        <button
          onClick={() => setStructureType('step_up')}
          className={`flex-1 min-w-[140px] py-2.5 px-3 rounded-xl transition-all flex items-center justify-center space-x-2 ${
            structureType === 'step_up'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>Step-Up EMI (SBI FlexiPay)</span>
        </button>

        <button
          onClick={() => setStructureType('balloon')}
          className={`flex-1 min-w-[140px] py-2.5 px-3 rounded-xl transition-all flex items-center justify-center space-x-2 ${
            structureType === 'balloon'
              ? 'bg-amber-600 text-white shadow-md shadow-amber-600/20'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Award className="w-4 h-4" />
          <span>Balloon EMI (Bullet Repayment)</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sliders & Inputs (7 Columns) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Loan Parameters</h2>
            <span className="text-xs text-sky-600 dark:text-sky-400 font-mono">
              {structureType === 'standard' && 'Reducing Balance'}
              {structureType === 'step_up' && `Step-Up: ${stepUpPercentage}%/yr`}
              {structureType === 'balloon' && `Balloon: ${balloonPercentage}%`}
            </span>
          </div>

          {/* Loan Amount */}
          <div className="space-y-2">
            <div className="flex justify-between items-center text-sm">
              <label htmlFor="loan-amount-slider" className="text-slate-600 dark:text-slate-400">Loan Principal</label>
              <span className="font-bold text-sky-600 dark:text-sky-400 text-base tabular-nums">₹{loanAmount.toLocaleString('en-IN')}</span>
            </div>
            <input
              id="loan-amount-slider"
              type="range"
              min="50000"
              max="20000000"
              step="50000"
              value={loanAmount}
              onChange={(e) => setLoanAmount(Number(e.target.value))}
              className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-sky-500"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>₹50K</span>
              <span>₹50L</span>
              <span>₹1 Cr</span>
              <span>₹2 Cr</span>
            </div>
          </div>

          {/* Interest Rate */}
          <div className="space-y-2">
            <div className="flex justify-between items-center text-sm">
              <label htmlFor="interest-rate-slider" className="text-slate-600 dark:text-slate-400">Annual Interest Rate</label>
              <span className="font-bold text-sky-600 dark:text-sky-400 text-base tabular-nums">{interestRate}% p.a.</span>
            </div>
            <input
              id="interest-rate-slider"
              type="range"
              min="6.5"
              max="24.0"
              step="0.25"
              value={interestRate}
              onChange={(e) => setInterestRate(Number(e.target.value))}
              className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-sky-500"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>6.5% (Home)</span>
              <span>10.5% (Auto)</span>
              <span>14% (Personal)</span>
              <span>24% (High Risk)</span>
            </div>
          </div>

          {/* Tenure */}
          <div className="space-y-2">
            <div className="flex justify-between items-center text-sm">
              <label htmlFor="tenure-years-slider" className="text-slate-600 dark:text-slate-400">Loan Tenure</label>
              <span className="font-bold text-sky-600 dark:text-sky-400 text-base tabular-nums">{tenureYears} Years ({tenureYears * 12} Months)</span>
            </div>
            <input
              id="tenure-years-slider"
              type="range"
              min="1"
              max="30"
              step="1"
              value={tenureYears}
              onChange={(e) => setTenureYears(Number(e.target.value))}
              className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-sky-500"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>1 Year</span>
              <span>5 Years</span>
              <span>15 Years</span>
              <span>30 Years</span>
            </div>
          </div>

          {/* Repayment Frequency (Only for Standard Structure) */}
          {structureType === 'standard' && (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800/60">
              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-500 dark:text-slate-400">Repayment Frequency</span>
                <span className="font-semibold text-sky-600 dark:text-sky-400 text-xs">
                  {frequency === 'monthly' && 'Monthly (12/year)'}
                  {frequency === 'bi_weekly' && 'Bi-Weekly (26/year)'}
                  {frequency === 'weekly' && 'Weekly (52/year)'}
                  {frequency === 'accelerated_bi_weekly' && 'Accelerated Bi-Weekly'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'monthly', label: 'Monthly' },
                  { id: 'bi_weekly', label: 'Bi-Weekly' },
                  { id: 'weekly', label: 'Weekly' },
                  { id: 'accelerated_bi_weekly', label: 'Accel Bi-Weekly' },
                ].map((freq) => (
                  <button
                    key={freq.id}
                    type="button"
                    onClick={() => setFrequency(freq.id as RepaymentFrequency)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-medium border transition-all text-center ${
                      frequency === freq.id
                        ? 'bg-sky-500/20 border-sky-500 text-sky-700 dark:text-sky-300 font-semibold'
                        : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {freq.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Structure Specific Controls */}
          {structureType === 'step_up' && (
            <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/20 space-y-2">
              <div className="flex justify-between items-center text-sm">
                <label htmlFor="stepup-rate-slider" className="text-indigo-700 dark:text-indigo-300 font-medium">Annual Step-Up Escalation Rate</label>
                <span className="font-bold text-indigo-700 dark:text-indigo-400 tabular-nums">{stepUpPercentage}% / year</span>
              </div>
              <input
                id="stepup-rate-slider"
                type="range"
                min="3"
                max="15"
                step="1"
                value={stepUpPercentage}
                onChange={(e) => setStepUpPercentage(Number(e.target.value))}
                className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-indigo-500"
              />
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Starts with lower EMI in early career years, stepping up by {stepUpPercentage}% annually as salary rises. Automatic RBI negative amortization protection enforced.
              </p>
            </div>
          )}

          {structureType === 'balloon' && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-2">
              <div className="flex justify-between items-center text-sm">
                <label htmlFor="balloon-pct-slider" className="text-amber-800 dark:text-amber-300 font-medium">Final Month Balloon Payment</label>
                <span className="font-bold text-amber-800 dark:text-amber-400 tabular-nums">{balloonPercentage}% of Principal (₹{balloonAmount.toLocaleString('en-IN')})</span>
              </div>
              <input
                id="balloon-pct-slider"
                type="range"
                min="10"
                max="35"
                step="5"
                value={balloonPercentage}
                onChange={(e) => setBalloonPercentage(Number(e.target.value))}
                className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-amber-500"
              />
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Lowers regular monthly outgo throughout tenure by postponing {balloonPercentage}% of principal to the final month.
              </p>
            </div>
          )}

          {/* Visual Ratio Bar */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="flex items-center space-x-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-500"></span>
                <span>Principal: {principalRatio.toFixed(1)}%</span>
              </span>
              <span className="flex items-center space-x-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
                <span>Total Interest: {interestRatio.toFixed(1)}%</span>
              </span>
            </div>
            <div className="w-full h-3 bg-slate-200 dark:bg-slate-800 rounded-full flex overflow-hidden">
              <div style={{ width: `${principalRatio}%` }} className="bg-sky-500 h-full transition-all"></div>
              <div style={{ width: `${interestRatio}%` }} className="bg-amber-500 h-full transition-all"></div>
            </div>
          </div>
        </div>

        {/* Results Summary Card (5 Columns) */}
        <div className="lg:col-span-5 bg-gradient-to-b from-white to-slate-50 dark:from-slate-900 dark:to-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between shadow-xl">
          <div>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
              {structureType === 'standard' && (frequency === 'monthly' ? 'Monthly Outflow (Fixed EMI)' : frequency === 'weekly' ? 'Weekly Installment Outflow' : 'Bi-Weekly Installment Outflow')}
              {structureType === 'step_up' && 'Starting Monthly Outflow (Year 1)'}
              {structureType === 'balloon' && 'Reduced Regular Monthly Outflow'}
            </span>
            <div className="mt-2 flex items-baseline space-x-1 tabular-nums">
              <span className="text-3xl font-extrabold text-slate-900 dark:text-white">₹{emi.toLocaleString('en-IN')}</span>
              <span className="text-slate-500 dark:text-slate-400 text-xs">
                {structureType === 'standard' && frequency === 'weekly' ? '/ week' : structureType === 'standard' && (frequency === 'bi_weekly' || frequency === 'accelerated_bi_weekly') ? '/ 2 weeks' : '/ month'}
              </span>
            </div>

            {/* Structure Comparison Highlights */}
            {structureType === 'step_up' && (
              <div className="mt-3 p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-xs space-y-1">
                <div className="flex justify-between text-indigo-400 dark:text-indigo-300">
                  <span>Standard Fixed EMI:</span>
                  <span className="line-through text-slate-400 dark:text-slate-500">₹{standardEmiComparison.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                  <span>Year 1 Savings:</span>
                  <span>₹{(standardEmiComparison - initialEmi).toLocaleString('en-IN')} / month ({((1 - initialEmi / standardEmiComparison) * 100).toFixed(1)}% lower)</span>
                </div>
                <div className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>Final Year {tenureYears} EMI:</span>
                  <span className="font-semibold text-slate-900 dark:text-white">₹{finalEmi.toLocaleString('en-IN')}</span>
                </div>
              </div>
            )}

            {/* Negative Amortization Guardrail Banner */}
            {guardrailApplied && (
              <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1">
                <div className="flex items-center space-x-1.5 text-amber-500 dark:text-amber-400 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Negative Amortization Guardrail Enforced</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 text-[11px] leading-relaxed">
                  {guardrailNotice}
                </p>
              </div>
            )}

            {/* Accelerated Amortization Savings Banner */}
            {interestSavings > 0 && (
              <div className="mt-3 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs space-y-1.5">
                <div className="flex items-center space-x-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                  <ArrowDownRight className="w-4 h-4 shrink-0" />
                  <span>Accelerated Amortization Advantage</span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-300 text-[11px]">
                  <span>Total Interest Saved:</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono">₹{interestSavings.toLocaleString('en-IN')}</span>
                </div>
                {monthsSaved > 0 && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-300 text-[11px]">
                    <span>Tenure Shortened By:</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono">{monthsSaved} Months (~{(monthsSaved / 12).toFixed(1)} Yrs)</span>
                  </div>
                )}
              </div>
            )}

            {structureType === 'balloon' && (
              <div className="mt-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs space-y-1">
                <div className="flex justify-between text-amber-500 dark:text-amber-300">
                  <span>Standard Fixed EMI:</span>
                  <span className="line-through text-slate-400 dark:text-slate-500">₹{standardEmiComparison.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                  <span>Monthly Savings:</span>
                  <span>₹{(standardEmiComparison - emi).toLocaleString('en-IN')} / month</span>
                </div>
                <div className="flex justify-between text-amber-600 dark:text-amber-400 font-semibold">
                  <span>Final Balloon at Month {tenureYears * 12}:</span>
                  <span>₹{balloonAmount.toLocaleString('en-IN')}</span>
                </div>
              </div>
            )}

            <div className="mt-5 space-y-2.5 text-xs">
              <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">Principal Loan Amount</span>
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">₹{loanAmount.toLocaleString('en-IN')}</span>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">Total Interest Payable</span>
                <span className="text-sm font-semibold text-amber-600 dark:text-amber-400">₹{totalInterest.toLocaleString('en-IN')}</span>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">Total Outflow over Tenure</span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">₹{totalPayment.toLocaleString('en-IN')}</span>
              </div>
            </div>
          </div>

          {/* RBI Compliance Notice */}
          <div className="mt-6 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/5 border border-emerald-200 dark:border-emerald-500/20 text-xs space-y-1.5">
            <div className="flex items-center space-x-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
              <ShieldCheck className="w-4 h-4" />
              <span>RBI Foreclosure Regulation</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              As per Reserve Bank of India (RBI) circulars, banks and NBFCs cannot charge foreclosure or prepayment penalties on floating rate term loans for individual borrowers.
            </p>
          </div>

          {/* Ask BankIQ Action Button */}
          {onAskAboutLoan && (
            <button
              onClick={() => {
                const question = `Maine ₹${(loanAmount / 100000).toFixed(1)} Lakh ka loan ${interestRate}% interest rate par ${tenureYears} saal ke liye calculate kiya hai. Iske ${structureType === 'step_up' ? `${stepUpPercentage}% step-up structure` : structureType === 'balloon' ? `${balloonPercentage}% balloon payment` : `${frequency} frequency`} aur RBI rules ke regarding mujhe guide karo.`;
                onAskAboutLoan(question);
              }}
              className="mt-4 w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-medium text-xs flex items-center justify-center space-x-2 shadow-lg shadow-sky-500/20 transition-all cursor-pointer"
            >
              <Bot className="w-4 h-4" />
              <span>Ask BankIQ AI Assistant About This Loan</span>
            </button>
          )}
        </div>
      </div>

      {/* Yearly Schedule for Step-Up OR Amortization Table for Standard/Balloon */}
      {structureType === 'step_up' && yearlySchedule.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Year-by-Year Step-Up Progression ({stepUpPercentage}% Annual Increase)</h2>
            <span className="text-xs text-indigo-600 dark:text-indigo-400">SBI FlexiPay / HDFC Step-Up Schedule</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3 text-xs">
            {yearlySchedule.map((ys) => (
              <div key={ys.year} className="bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800/80 space-y-1">
                <span className="text-slate-500 dark:text-slate-400 block font-sans">Year {ys.year}</span>
                <span className="font-bold text-slate-900 dark:text-white text-sm block font-mono">₹{ys.monthlyEmi.toLocaleString('en-IN')}</span>
                <span className="text-[10px] text-slate-500 block font-mono">₹{(ys.annualOutflow / 100000).toFixed(2)}L / yr</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Amortization Schedule Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">First 12 Installments Amortization Preview</h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">Principal vs Interest Breakdown</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="p-2.5">Period</th>
                <th className="p-2.5">Installment Amount</th>
                <th className="p-2.5">Principal Paid</th>
                <th className="p-2.5">Interest Paid</th>
                <th className="p-2.5">Remaining Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono">
              {amortization.map((row, idx) => (
                <tr key={row.period || row.month || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="p-2.5 text-slate-700 dark:text-slate-300 font-sans"># {row.period || row.month || idx + 1}</td>
                  <td className="p-2.5 text-slate-800 dark:text-slate-200">₹{(row.payment || row.emi || 0).toLocaleString('en-IN')}</td>
                  <td className="p-2.5 text-sky-600 dark:text-sky-400 font-semibold">₹{row.principalPaid.toLocaleString('en-IN')}</td>
                  <td className="p-2.5 text-amber-600 dark:text-amber-400">₹{row.interestPaid.toLocaleString('en-IN')}</td>
                  <td className="p-2.5 text-slate-600 dark:text-slate-400">₹{row.remainingBalance.toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
