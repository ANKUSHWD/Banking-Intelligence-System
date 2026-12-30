import React, { useState, useEffect } from 'react';
import { CreditCard, Search, Check, ShieldAlert, Coins, ExternalLink, ChevronLeft, ChevronRight } from 'lucide-react';
import { safeHttpUrl } from '../lib/url.js';
import { safeReadJson } from '../lib/http.js';
import { useTranslation } from '../lib/i18n.js';

export type CardCategory = 'Travel' | 'Shopping' | 'Cashback' | 'Premium' | 'Fuel & Co-branded' | 'UPI & Secured';
export type BankSector = 'All' | 'Private Bank' | 'Public Bank';
export type CardTypeFilter = 'credit_card' | 'debit_card' | null;

export interface CardData {
  id: string;
  cardType: 'credit_card' | 'debit_card';
  bank: string;
  bankSector: 'Private Bank' | 'Public Bank';
  name: string;
  category: CardCategory;
  annualFee: number | null;
  feeWaiverSpend: number | null;
  forexMarkup: number | null;
  domesticLoungePerQuarter: number;
  internationalLoungePerYear: number;
  rewardRatePercent: number | null;
  annualFeeNote?: string;
  loungeNote?: string;
  dailyAtmLimit?: string;
  dailyPosLimit?: string;
  sourceUrl?: string;
  welcomeBenefit: string;
  keyFeatures: string[];
  exclusions: string[];
}

const CATEGORY_SECTIONS: CardCategory[] = [
  'Travel',
  'Shopping',
  'Cashback',
  'Premium',
  'Fuel & Co-branded',
  'UPI & Secured',
];

const PRIVATE_BANK_KEYWORDS = ['hdfc', 'icici', 'axis', 'kotak', 'idbi', 'city union', 'indusind', 'idfc', 'karnataka', 'rbl', 'federal', 'yes', 'bandhan', 'south indian'];

function detectBankSector(bankName: string, feeDetails?: any): 'Private Bank' | 'Public Bank' {
  if (feeDetails?.bankSector === 'Private Bank' || feeDetails?.bankSector === 'Public Bank') {
    return feeDetails.bankSector;
  }
  const lower = bankName.toLowerCase();
  return PRIVATE_BANK_KEYWORDS.some((kw) => lower.includes(kw)) ? 'Private Bank' : 'Public Bank';
}

function mapCardCategory(subCategory?: string | null): CardCategory {
  const s = (subCategory || '').toLowerCase();
  if (s.includes('fuel') || s.includes('co-branded') || s.includes('co_branded')) return 'Fuel & Co-branded';
  if (s.includes('upi') || s.includes('secured') || s.includes('kisan')) return 'UPI & Secured';
  if (s.includes('travel')) return 'Travel';
  if (s.includes('cashback')) return 'Cashback';
  if (s.includes('shopping')) return 'Shopping';
  return 'Premium';
}

const INDIAN_CARDS_CATALOG: CardData[] = [
  {
    id: 'hdfc-regalia-gold',
    cardType: 'credit_card',
    bank: 'HDFC Bank',
    bankSector: 'Private Bank',
    name: 'Regalia Gold Credit Card',
    category: 'Travel',
    annualFee: 2500,
    feeWaiverSpend: 400000,
    forexMarkup: 2.0,
    domesticLoungePerQuarter: 3,
    internationalLoungePerYear: 6,
    rewardRatePercent: 2.67,
    welcomeBenefit: 'Rs. 2,500 Gift Voucher on fee realization & Rs. 1 Lakh retail spend in 90 days',
    keyFeatures: [
      '4 Reward Points per Rs. 150 retail spend',
      '5X Reward Points on Marks & Spencer, Myntra, Nykaa & Reliance Digital',
      'Priority Pass membership for international lounges',
      '1% Fuel surcharge waiver capped at Rs. 250 per cycle',
    ],
    exclusions: ['Rent payments', 'Wallet top-ups', 'Government transactions', 'Fuel purchases'],
  },
  {
    id: 'sbi-simplyclick',
    cardType: 'credit_card',
    bank: 'State Bank of India',
    bankSector: 'Public Bank',
    name: 'SimplyCLICK Credit Card',
    category: 'Shopping',
    annualFee: 499,
    feeWaiverSpend: 100000,
    forexMarkup: 3.5,
    domesticLoungePerQuarter: 0,
    internationalLoungePerYear: 0,
    rewardRatePercent: 1.25,
    welcomeBenefit: 'Amazon.in gift voucher worth Rs. 500 on annual fee payment',
    keyFeatures: [
      '10X Reward Points on exclusive partners: Apollo 24/7, BookMyShow, Cleartrip, Domino’s, Myntra, Netmeds, Yatra',
      '5X Reward Points on all other online spends',
      'Cleartrip e-voucher worth Rs. 2,000 on annual online spends of Rs. 1 Lakh',
      '1% Fuel surcharge waiver on transactions between Rs. 500 to Rs. 3,000',
    ],
    exclusions: ['Rent payments', 'Utility bills', 'Cash advance transactions', 'Wallet loading'],
  },
  {
    id: 'icici-amazon-pay',
    cardType: 'credit_card',
    bank: 'ICICI Bank',
    bankSector: 'Private Bank',
    name: 'Amazon Pay ICICI Credit Card',
    category: 'Cashback',
    annualFee: 0,
    feeWaiverSpend: 0,
    forexMarkup: 3.5,
    domesticLoungePerQuarter: 0,
    internationalLoungePerYear: 0,
    rewardRatePercent: 5.0,
    welcomeBenefit: 'Amazon Pay cashback rewards on joining',
    keyFeatures: [
      'Lifetime Free (No joining fee, no annual renewal fee ever)',
      '5% unlimited cashback for Amazon Prime members on Amazon.in',
      '3% unlimited cashback for non-Prime members on Amazon.in',
      '2% cashback on 100+ partner merchants paying via Amazon Pay',
      '1% cashback on all other retail transactions',
    ],
    exclusions: ['Gold and silver purchases', 'EMI transactions on Amazon', 'Fuel surcharge'],
  },
  {
    id: 'axis-atlas',
    cardType: 'credit_card',
    bank: 'Axis Bank',
    bankSector: 'Private Bank',
    name: 'ATLAS Credit Card',
    category: 'Premium',
    annualFee: 5000,
    feeWaiverSpend: 1500000,
    forexMarkup: 3.5,
    domesticLoungePerQuarter: 4,
    internationalLoungePerYear: 8,
    rewardRatePercent: 4.0,
    welcomeBenefit: '5,000 EDGE Miles on first transaction within 30 days',
    keyFeatures: [
      '5 EDGE Miles per Rs. 100 on direct airline and hotel spends',
      '2 EDGE Miles per Rs. 100 on all other spends',
      '1 EDGE Mile = 2 Partner Points / Air Miles (ITC, Marriott, Singapore Airlines, Qatar Airways)',
      'Tiered milestone benefits up to 10,000 bonus EDGE Miles',
    ],
    exclusions: ['Fuel spends', 'Wallet reloads', 'Rent payments', 'Insurance & government utilities'],
  },
];

interface CardExplorerProps {
  onAskAboutCard?: (question: string) => void;
  onSelectCard?: (cardId: string) => void;
}

export const CardExplorer: React.FC<CardExplorerProps> = ({ onAskAboutCard, onSelectCard }) => {
  const { t, lang } = useTranslation();
  const [cards, setCards] = useState<CardData[]>([]);
  const [loadingCards, setLoadingCards] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedSector, setSelectedSector] = useState<BankSector>('All');
  const [selectedCardType, setSelectedCardType] = useState<CardTypeFilter>(null);
  const [selectedBank, setSelectedBank] = useState<string>('All');
  const [selectedCategory, setSelectedCategory] = useState<CardCategory | null>(null);

  // Reward Value Calculator state
  const [showRewardModal, setShowRewardModal] = useState(false);
  const [rewardPointsInput, setRewardPointsInput] = useState<number>(10000);
  const [rewardCardType, setRewardCardType] = useState<'standard_rewards' | 'premium_travel' | 'lifestyle_cashback'>('premium_travel');
  const [rewardValuation, setRewardValuation] = useState<any>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const CARDS_PER_PAGE = 16;

  useEffect(() => {
    let active = true;
    async function loadCards() {
      try {
        const res = await fetch('/api/cards');
        if (res.ok) {
          const data = await safeReadJson<{ cards?: any[] }>(res);
          if (data?.cards && Array.isArray(data.cards) && data.cards.length > 0) {
            const mapped: CardData[] = data.cards.map((c: any) => ({
              id: c.id,
              cardType: c.category === 'debit_card' ? 'debit_card' : 'credit_card',
              bank: c.bank_name,
              bankSector: detectBankSector(c.bank_name, c.fee_details),
              name: c.product_name,
              category: mapCardCategory(c.sub_category),
              annualFee: c.annual_fee !== null && c.annual_fee !== undefined ? Number(c.annual_fee) : null,
              feeWaiverSpend: c.fee_waiver_spend_annual !== null && c.fee_waiver_spend_annual !== undefined ? Number(c.fee_waiver_spend_annual) : null,
              forexMarkup: c.forex_markup_percent !== null && c.forex_markup_percent !== undefined ? Number(c.forex_markup_percent) : null,
              domesticLoungePerQuarter: Number(c.lounge_access_domestic_per_quarter ?? 0),
              internationalLoungePerYear: Number(c.lounge_access_international_per_year ?? 0),
              rewardRatePercent: c.reward_rate_percentage !== null && c.reward_rate_percentage !== undefined ? Number(c.reward_rate_percentage) : null,
              annualFeeNote: c.fee_details?.annualFeeNote,
              loungeNote: c.fee_details?.loungeNote,
              dailyAtmLimit: c.fee_details?.dailyAtmLimit,
              dailyPosLimit: c.fee_details?.dailyPosLimit,
              sourceUrl: c.fee_details?.sourceUrl,
              welcomeBenefit: 'Verified bank welcome bonus & introductory vouchers',
              keyFeatures: c.key_features || [],
              exclusions: c.exclusions || [],
            }));

            const existingKeys = new Set(mapped.map((m) => `${m.bank}|${m.name}`.toLowerCase()));
            const combined = [
              ...mapped,
              ...INDIAN_CARDS_CATALOG.filter((ic) => !existingKeys.has(`${ic.bank}|${ic.name}`.toLowerCase())),
            ];
            if (active) setCards(combined);
            return;
          }
        }
        if (active) setCards(INDIAN_CARDS_CATALOG);
      } catch (err) {
        console.warn('Could not load cards from API:', err);
        if (active) setCards(INDIAN_CARDS_CATALOG);
      } finally {
        if (active) setLoadingCards(false);
      }
    }
    loadCards();
    // Preload 360° CardDetailPage bundle while user browses cards for zero-delay transitions
    void import('./CardDetailPage.js').catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!showRewardModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowRewardModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showRewardModal]);

  const calculateRewardValue = async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/rewards/calculate-value', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          points: rewardPointsInput,
          spendAmountInr: rewardPointsInput * 50,
          cardType: rewardCardType,
        }),
      });
      if (signal?.aborted) return;
      if (res.ok) {
        const val = await safeReadJson(res);
        if (val && typeof val.cashEquivalentInr === 'number') {
          setRewardValuation(val);
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.warn('Reward calculation failed:', err);
    }
  };

  useEffect(() => {
    if (!showRewardModal) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void calculateRewardValue(controller.signal);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showRewardModal, rewardPointsInput, rewardCardType]);

  const bankOptions = Array.from(
    new Set(
      cards
        .filter(
          (c) =>
            (selectedSector === 'All' || c.bankSector === selectedSector) &&
            (selectedCardType === null || c.cardType === selectedCardType)
        )
        .map((c) => c.bank)
    )
  ).sort((a, b) => a.localeCompare(b));

  const handleSelectSector = (sector: BankSector) => {
    setSelectedSector(sector);
    if (sector === 'All') {
      setSelectedCardType(null);
      setSelectedBank('All');
      setSelectedCategory(null);
    } else if (selectedBank !== 'All') {
      const stillValid = cards.some((c) => c.bank === selectedBank && c.bankSector === sector);
      if (!stillValid) setSelectedBank('All');
    }
  };

  const handleToggleCardType = (type: 'credit_card' | 'debit_card') => {
    const next = selectedCardType === type ? null : type;
    setSelectedCardType(next);
    if (selectedBank !== 'All') {
      const stillValid = cards.some(
        (c) =>
          c.bank === selectedBank &&
          (selectedSector === 'All' || c.bankSector === selectedSector) &&
          (next === null || c.cardType === next)
      );
      if (!stillValid) setSelectedBank('All');
    }
  };

  const filteredCards = cards.filter((card) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      card.name.toLowerCase().includes(q) ||
      card.bank.toLowerCase().includes(q) ||
      card.keyFeatures.some((f) => f.toLowerCase().includes(q));
    const matchesSector = selectedSector === 'All' || card.bankSector === selectedSector;
    const matchesCardType = selectedCardType === null || card.cardType === selectedCardType;
    const matchesBank = selectedBank === 'All' || card.bank === selectedBank;
    const matchesCat = selectedCategory === null || card.category === selectedCategory;
    return matchesSearch && matchesSector && matchesCardType && matchesBank && matchesCat;
  });

  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedSector, selectedCardType, selectedBank, selectedCategory]);

  const totalPages = Math.max(1, Math.ceil(filteredCards.length / CARDS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedCards = filteredCards.slice(
    (safePage - 1) * CARDS_PER_PAGE,
    safePage * CARDS_PER_PAGE
  );

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center space-x-2">
          <CreditCard className="w-6 h-6 text-sky-500 dark:text-sky-400" />
          <span>{t.cards.title}</span>
        </h1>

        <div className="flex items-center space-x-3">
          <button
            onClick={() => setShowRewardModal(true)}
            className="flex items-center space-x-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-sky-700 dark:text-sky-300 border border-slate-200 dark:border-slate-700 px-4 py-2.5 rounded-xl font-medium text-sm transition-all shadow-sm"
          >
            <Coins className="w-4 h-4 text-amber-500 dark:text-amber-400" />
            <span>{t.cards.rewardCalcBtn}</span>
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-4 rounded-2xl space-y-3 shadow-sm">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex-1 min-w-[240px] relative">
            <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={t.cards.searchPlaceholder}
              placeholder={t.cards.searchPlaceholder}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:border-sky-500"
            />
          </div>

          <select
            aria-label={t.cards.allBanks}
            value={selectedBank}
            onChange={(e) => setSelectedBank(e.target.value)}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="All">{t.cards.allBanks}</option>
            {bankOptions.map((bank) => (
              <option key={bank} value={bank}>
                {bank}
              </option>
            ))}
          </select>
        </div>

        {/* Unified Single Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['All', 'Private Bank', 'Public Bank'] as BankSector[]).map((sector) => {
              const sectorLabel =
                sector === 'All'
                  ? t.cards.all
                  : sector === 'Private Bank'
                  ? t.cards.privateBank
                  : t.cards.publicBank;
              return (
                <button
                  key={sector}
                  onClick={() => handleSelectSector(sector)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                    selectedSector === sector
                      ? 'bg-sky-500 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sectorLabel}
                </button>
              );
            })}

            <span className="hidden sm:inline-block h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

            <button
              onClick={() => handleToggleCardType('credit_card')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                selectedCardType === 'credit_card'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.cards.creditCards}
            </button>
            <button
              onClick={() => handleToggleCardType('debit_card')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                selectedCardType === 'debit_card'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.cards.debitCards}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 mr-1">{t.cards.categoriesLabel}</span>
            {CATEGORY_SECTIONS.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(active ? null : cat)}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.cards.categoryNames[cat] || cat}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Results Summary */}
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
        <span>
          {loadingCards ? (
            t.common.loading
          ) : (
            <>
              {t.cards.showingPrefix} <strong className="text-slate-800 dark:text-slate-200">{filteredCards.length}</strong>{' '}
              {selectedCardType === 'debit_card'
                ? t.cards.debitCards
                : selectedCardType === 'credit_card'
                ? t.cards.creditCards
                : `${t.cards.creditCards} & ${t.cards.debitCards}`}
              {selectedSector !== 'All'
                ? ` · ${selectedSector === 'Private Bank' ? t.cards.privateBank : t.cards.publicBank}`
                : ''}
              {selectedBank !== 'All' ? ` · ${selectedBank}` : ''}
              {selectedCategory ? ` · ${t.cards.categoryNames[selectedCategory] || selectedCategory}` : ''}
            </>
          )}
        </span>
        {!loadingCards && (selectedSector !== 'All' || selectedCardType !== null || selectedBank !== 'All' || selectedCategory !== null || search.trim() !== '') && (
          <button
            onClick={() => {
              setSelectedSector('All');
              setSelectedCardType(null);
              setSelectedBank('All');
              setSelectedCategory(null);
              setSearch('');
            }}
            className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
          >
            {t.cards.resetFilters}
          </button>
        )}
      </div>

      {/* Cards Grid */}
      {loadingCards ? (
        <div
          aria-busy="true"
          aria-label="Loading verified banking cards"
          className="grid grid-cols-1 md:grid-cols-2 gap-6"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 animate-pulse"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-2 flex-1">
                  <div className="flex gap-2">
                    <div className="h-4 w-24 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-4 w-20 rounded-full bg-slate-200 dark:bg-slate-800" />
                  </div>
                  <div className="h-6 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                </div>
                <div className="h-6 w-20 rounded-full bg-slate-200 dark:bg-slate-800" />
              </div>
              <div className="grid grid-cols-3 gap-2 bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800/80">
                <div className="h-9 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-9 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-9 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
              <div className="space-y-2">
                <div className="h-3.5 w-full rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3.5 w-5/6 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
              <div className="flex justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-24 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No cards match this filter combination. Click <strong>All</strong> or reset filters to view all {cards.length} verified cards.
        </div>
      ) : (
      <>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-6">
        {paginatedCards.map((card) => {
          const isDebit = card.cardType === 'debit_card';
          const hasProfileId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(card.id);
          const feeLabel =
            card.annualFee === 0
              ? t.cards.lifetimeFree
              : card.annualFee !== null
              ? `₹${card.annualFee.toLocaleString('en-IN')}`
              : card.annualFeeNote || (isDebit ? t.cards.seeBankTariff : t.cards.seeBankMitc);
          const middleLabel = isDebit
            ? card.dailyAtmLimit || card.dailyPosLimit || t.cards.seeBankTariff
            : card.annualFee === 0
            ? 'N/A'
            : card.feeWaiverSpend && card.feeWaiverSpend > 0
            ? `₹${(card.feeWaiverSpend / 100000).toFixed(1)}L`
            : t.cards.seeTerms;
          const loungeLabel =
            card.loungeNote ||
            (card.domesticLoungePerQuarter >= 99
              ? 'Unlimited'
              : card.domesticLoungePerQuarter > 0
              ? `${card.domesticLoungePerQuarter}`
              : t.cards.none);

          return (
            <div
              key={card.id}
              onClick={(e) => {
                if (!onSelectCard || !hasProfileId) return;
                const target = e.target as HTMLElement;
                if (target.closest('a, button')) return;
                onSelectCard(card.id);
              }}
              className={`perf-card-item bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-500/60 rounded-2xl p-6 flex flex-col justify-between transition-all relative shadow-sm ${
                onSelectCard && hasProfileId ? 'cursor-pointer' : ''
              }`}
            >
              {/* Card Header */}
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-sky-600 dark:text-sky-400 uppercase tracking-wider">{card.bank}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                        {card.bankSector === 'Private Bank' ? t.cards.privateBank : t.cards.publicBank}
                      </span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                          isDebit
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                            : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25'
                        }`}
                      >
                        {isDebit ? t.cards.debitBadge : t.cards.creditBadge}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                      {onSelectCard && hasProfileId ? (
                        <button
                          type="button"
                          onClick={() => onSelectCard(card.id)}
                          className="text-left hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer rounded-md"
                        >
                          {card.name}
                        </button>
                      ) : (
                        card.name
                      )}
                    </h3>
                  </div>
                  <span className="text-xs px-2.5 py-1 rounded-full font-medium bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex-shrink-0">
                    {t.cards.categoryNames[card.category] || card.category}
                  </span>
                </div>

                {/* Key Numbers Bar */}
                <div className="grid grid-cols-3 gap-2 bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800/80 my-4 text-xs tabular-nums">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">{t.cards.annualFee}</span>
                    <span className="font-bold text-slate-900 dark:text-white text-sm">{feeLabel}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">{isDebit ? t.cards.atmPosLimit : t.cards.spendWaiver}</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{middleLabel}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">{t.cards.loungeQtr}</span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">{loungeLabel}</span>
                  </div>
                </div>

                {/* Key Features */}
                <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 mb-4">
                  {card.keyFeatures.map((f, i) => (
                    <div key={i} className="flex items-start space-x-2">
                      <Check className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 flex-shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </div>
                  ))}
                </div>

                {/* Exclusions */}
                {card.exclusions.length > 0 && (
                  <div className="bg-red-50 dark:bg-red-500/5 border border-red-200 dark:border-red-500/15 rounded-xl p-3 text-xs mb-4">
                    <div className="flex items-center space-x-1.5 text-red-600 dark:text-red-400 font-semibold mb-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>{t.cards.exclusionsHeading}</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      {card.exclusions.join(' • ')}
                    </p>
                  </div>
                )}
              </div>

              {/* Bottom Actions */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  {safeHttpUrl(card.sourceUrl) && (
                    <a
                      href={safeHttpUrl(card.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center space-x-1 text-xs text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>{t.cards.official}</span>
                    </a>
                  )}
                </div>

                {onAskAboutCard && (
                  <button
                    onClick={() => {
                      const label = card.name.toLowerCase().startsWith(card.bank.toLowerCase())
                        ? card.name
                        : `${card.bank} ${card.name}`;
                      const promptText =
                        lang === 'Hindi'
                          ? `${label} की विशेषताएँ, सीमाएँ, लाउंज एक्सेस नियम और वार्षिक शुल्क समझाएं।`
                          : lang === 'Hinglish'
                          ? `${label} ke features, limits, lounge access rules aur annual charges explain karein.`
                          : `Explain ${label} features, limits, lounge access rules and annual charges.`;
                      onAskAboutCard(promptText);
                    }}
                    className="text-xs text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 font-medium"
                  >
                    {t.cards.askBankIQ}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <span className="tabular-nums">
            {t.cards.showingPrefix} {(safePage - 1) * CARDS_PER_PAGE + 1}–{Math.min(safePage * CARDS_PER_PAGE, filteredCards.length)} {t.cards.showingPageOf}{' '}
            {filteredCards.length} {t.cards.verifiedCardsLabel}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCurrentPage((p) => Math.max(1, p - 1));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              disabled={safePage <= 1}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 font-medium transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              {t.cards.prev}
            </button>
            <span className="px-2 font-semibold tabular-nums">
              {t.cards.pageLabel} {safePage} {t.cards.showingPageOf} {totalPages}
            </span>
            <button
              type="button"
              onClick={() => {
                setCurrentPage((p) => Math.min(totalPages, p + 1));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              disabled={safePage >= totalPages}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 font-medium transition-colors"
            >
              {t.cards.next}
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      </>
      )}

      {/* Reward Points Valuation Calculator Modal */}
      {showRewardModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reward-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 id="reward-modal-title" className="text-lg font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                <Coins className="w-5 h-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                <span>{t.cards.rewardModalTitle}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowRewardModal(false)}
                aria-label={t.common.close}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label htmlFor="reward-points-input" className="text-slate-700 dark:text-slate-300 font-medium block">
                  {t.cards.rewardPointsLabel}
                </label>
                <input
                  id="reward-points-input"
                  type="number"
                  min={100}
                  max={10000000}
                  step={500}
                  value={rewardPointsInput}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    setRewardPointsInput(
                      Number.isFinite(parsed) ? Math.min(10_000_000, Math.max(0, Math.trunc(parsed))) : 0
                    );
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-slate-900 dark:text-white font-mono text-sm focus:border-sky-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-700 dark:text-slate-300 font-medium">{t.cards.redemptionLabel}</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'premium_travel', label: t.cards.redemptionTravel },
                    { id: 'lifestyle_cashback', label: t.cards.redemptionCashback },
                    { id: 'standard_rewards', label: t.cards.redemptionVouchers },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setRewardCardType(cat.id as any)}
                      className={`p-2 rounded-xl text-center border transition-all ${
                        rewardCardType === cat.id
                          ? 'bg-amber-500/20 border-amber-500 text-amber-700 dark:text-amber-300 font-semibold'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Valuation Result Box */}
              {rewardValuation && (
                <div className="p-4 rounded-xl bg-gradient-to-br from-amber-500/10 to-slate-50 dark:to-slate-950 border border-amber-500/30 space-y-3">
                  <span className="text-slate-500 dark:text-slate-400 text-[11px] block uppercase tracking-wider font-semibold">
                    {t.cards.realCashEquivalent}
                  </span>
                  <div className="flex items-baseline space-x-2">
                    <span className="text-3xl font-extrabold text-slate-900 dark:text-white font-mono">
                      ₹{rewardValuation.cashEquivalentInr.toLocaleString('en-IN')}
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                      (@ ₹{rewardValuation.conversionRateInr} {t.cards.perPointLabel})
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                    <span>{t.cards.redemptionCategoryCol}</span>
                    <span className="font-semibold text-slate-900 dark:text-white capitalize">{rewardValuation.redemptionCategory.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>{t.cards.effectiveYieldCol}</span>
                    <span className="font-semibold text-amber-600 dark:text-amber-400 font-mono">~{rewardValuation.effectiveRewardRatePercentage}%</span>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                onClick={() => setShowRewardModal(false)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white rounded-xl text-sm font-medium"
              >
                {t.cards.done}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
