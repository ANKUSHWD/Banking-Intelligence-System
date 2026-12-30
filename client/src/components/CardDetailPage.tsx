import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ExternalLink,
  FileText,
  Fuel,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  Plane,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { safeHttpUrl } from '../lib/url.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';
import { useTranslation } from '../lib/i18n.js';

export interface PageContextInfo {
  view: 'chat' | 'cards' | 'card_detail' | 'loans' | 'documents';
  bankName?: string;
  productName?: string;
  cardType?: string;
  activeSection?: string;
  summary?: string;
}

export interface CardRecord {
  id: string;
  bank_name: string;
  product_name: string;
  category: string;
  sub_category?: string;
  annual_fee: number | null;
  fee_waiver_spend_annual: number | null;
  interest_rate_min: number | null;
  interest_rate_max: number | null;
  forex_markup_percent: number | null;
  lounge_access_domestic_per_quarter: number | null;
  lounge_access_international_per_year: number | null;
  reward_rate_percentage: number | null;
  min_income_annual: number | null;
  key_features?: string[];
  fee_details?: Record<string, any>;
  eligibility_criteria?: Record<string, any>;
  exclusions?: string[];
  updated_at?: string;
}

interface BenefitItem360 {
  id: string;
  title: string;
  summary: string;
  hasKnowledge: boolean;
  conditions: string;
  sourceDocTitle: string | null;
  pageNumber: number | null;
  effectiveDate: string | null;
}

interface FeeItem360 {
  charge: string;
  details: string;
}

interface MitcClause360 {
  topic: string;
  originalClause: string;
  simpleEnglishExplanation: string;
  hinglishExplanation: string;
  sourcePdf: string;
  pageNumber: number | null;
  lastUpdatedDate: string | null;
}

interface DocumentLibraryEntry360 {
  category: string;
  documentId: string | null;
  title: string;
  actionType: 'view_pdf' | 'open_website';
  url: string | null;
  effectiveDate: string | null;
  lastVerifiedDate: string | null;
  totalPages: number | null;
}

interface CardProfile360Payload {
  hero: {
    network: string;
    cardClassification: string;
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
    slot: string;
    label: string;
    imageUrl: string | null;
    sourceUrl: string | null;
    usageRights: string;
  }>;
  rewardCalculatorRules: {
    baseRatePercent: number | null;
    pointValueInr: number | null;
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

interface BenefitConditionResult {
  benefitTitle: string;
  found: boolean;
  conditionsSummary: string;
  citations: Array<{
    bankName: string;
    productName: string;
    pageNumber: number;
    sectionTitle: string | null;
    effectiveDate?: string | null;
    sourceUrl?: string | null;
    excerpt: string;
  }>;
}

interface DocumentReaderState {
  docId: string;
  title: string;
  bankName: string;
  totalPages: number;
  effectiveDate?: string | null;
  sourceUrl?: string | null;
  chunks: Array<{
    id: string;
    page_number: number;
    section_title: string | null;
    content: string;
  }>;
}

interface CardDetailPageProps {
  cardId: string;
  onSelectCardId: (cardId: string) => void;
  onBack: () => void;
  onAskCardAi: (initialPrompt?: string) => void;
  onContextUpdate?: (ctx: PageContextInfo) => void;
}

const formatINR = (val: number | null | undefined) => {
  if (val === null || val === undefined || Number.isNaN(val)) return 'N/A';
  if (val === 0) return '₹0 (Free)';
  return `₹${Math.round(val).toLocaleString('en-IN')}`;
};

interface CachedCardDetailEntry {
  card: CardRecord;
  variants: CardRecord[];
  profile: CardProfile360Payload;
  enriched: boolean;
}

// Instant 0ms memory cache across variant switches & card re-opens
const cardProfilePageCache = new Map<string, CachedCardDetailEntry>();

const getBenefitIcon = (id: string) => {
  switch (id) {
    case 'card_rewards':
      return <CreditCard className="w-5 h-5 text-blue-600" />;
    case 'shopping_rewards':
      return <ShoppingBag className="w-5 h-5 text-purple-600" />;
    case 'upi_rewards':
      return <Smartphone className="w-5 h-5 text-emerald-600" />;
    case 'travel':
      return <Plane className="w-5 h-5 text-sky-600" />;
    case 'fuel':
      return <Fuel className="w-5 h-5 text-amber-600" />;
    default:
      return <Award className="w-5 h-5 text-indigo-600" />;
  }
};

export const CardDetailPage: React.FC<CardDetailPageProps> = ({
  cardId,
  onSelectCardId,
  onBack,
  onAskCardAi,
  onContextUpdate,
}) => {
  const { getAccessToken } = useAuth();
  const { t, lang } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [card, setCard] = useState<CardRecord | null>(null);
  const [variants, setVariants] = useState<CardRecord[]>([]);
  const [profile, setProfile] = useState<CardProfile360Payload | null>(null);

  // Per-clause interactive state in Section 5 (MITC)
  const [expandedOriginals, setExpandedOriginals] = useState<Record<number, boolean>>({});
  const [expandedHinglish, setExpandedHinglish] = useState<Record<number, boolean>>({});

  // Section 2 "View Conditions" modal
  const [conditionModal, setConditionModal] = useState<{
    open: boolean;
    loading: boolean;
    benefitTitle: string;
    data: BenefitConditionResult | null;
    error?: string;
  }>({
    open: false,
    loading: false,
    benefitTitle: '',
    data: null,
  });

  // Section 10 "View PDF" document modal
  const [docModal, setDocModal] = useState<{
    open: boolean;
    loading: boolean;
    data: DocumentReaderState | null;
    error?: string;
  }>({
    open: false,
    loading: false,
    data: null,
  });

  const conditionCacheRef = useRef<Map<string, BenefitConditionResult>>(new Map());
  const docCacheRef = useRef<Map<string, DocumentReaderState>>(new Map());

  // Section 8 Interactive Reward Calculator inputs
  const [retailSpend, setRetailSpend] = useState(25000);
  const [acceleratedSpend, setAcceleratedSpend] = useState(12000);
  const [upiSpend, setUpiSpend] = useState(8000);
  const [excludedSpend, setExcludedSpend] = useState(5000);

  useEffect(() => {
    if (!conditionModal.open && !docModal.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (docModal.open) setDocModal({ open: false, loading: false, data: null });
      else if (conditionModal.open) setConditionModal((prev) => ({ ...prev, open: false }));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [conditionModal.open, docModal.open]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const cachedEntry = cardProfilePageCache.get(cardId);

    const publishContext = (nextCard: CardRecord, nextProfile: CardProfile360Payload) => {
      if (!onContextUpdate) return;
      onContextUpdate({
        view: 'card_detail',
        bankName: nextCard.bank_name,
        productName: nextCard.product_name,
        cardType: nextCard.category === 'debit_card' ? 'Debit Card' : 'Credit Card',
        activeSection: '360 Card Profile',
        summary: `Viewing ${nextCard.bank_name} ${nextCard.product_name}. Joining fee: ${nextProfile.hero.joiningFee}; Annual fee: ${nextProfile.hero.annualFee}; Network: ${nextProfile.hero.network}; Reward rate: ${nextCard.reward_rate_percentage ?? 'N/A'}%.`,
      });
    };

    const runBackgroundEnrich = async () => {
      const timeoutId = window.setTimeout(() => controller.abort(), 14_000);
      try {
        const res = await fetch(`/api/cards/${encodeURIComponent(cardId)}/profile?enrich=1`, {
          signal: controller.signal,
        });
        const json = await safeReadJson(res);
        if (!active || !res.ok || !json?.card || !json?.profile) return;
        const entry: CachedCardDetailEntry = {
          card: json.card,
          variants: Array.isArray(json.variants) ? json.variants : [],
          profile: json.profile,
          enriched: Boolean(json.enriched),
        };
        cardProfilePageCache.set(cardId, entry);
        setCard(entry.card);
        setVariants(entry.variants);
        setProfile(entry.profile);
        publishContext(entry.card, entry.profile);
      } catch {
        // Non-blocking: Stage 1 deterministic 360 profile is already displayed
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    const loadProfile = async () => {
      setError(null);
      setExpandedOriginals({});
      setExpandedHinglish({});

      if (cachedEntry) {
        setCard(cachedEntry.card);
        setVariants(cachedEntry.variants);
        setProfile(cachedEntry.profile);
        setLoading(false);
        publishContext(cachedEntry.card, cachedEntry.profile);
        if (!cachedEntry.enriched) void runBackgroundEnrich();
        return;
      }

      setLoading(true);
      const fastTimeoutId = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch(`/api/cards/${encodeURIComponent(cardId)}/profile`, {
          signal: controller.signal,
        });
        const json = await safeReadJson(res);
        if (!res.ok) {
          throw new Error(formatApiError(res, json, 'Could not load 360° card profile.'));
        }
        if (!json?.card || !json?.profile) {
          throw new Error('The server returned an empty card profile response.');
        }
        if (!active) return;
        const entry: CachedCardDetailEntry = {
          card: json.card,
          variants: Array.isArray(json.variants) ? json.variants : [],
          profile: json.profile,
          enriched: Boolean(json.enriched),
        };
        if (cardProfilePageCache.size > 40) cardProfilePageCache.clear();
        cardProfilePageCache.set(cardId, entry);
        setCard(entry.card);
        setVariants(entry.variants);
        setProfile(entry.profile);
        publishContext(entry.card, entry.profile);

        if (!entry.enriched && json.canEnrich) {
          void runBackgroundEnrich();
        }
      } catch (err: any) {
        if (!active) return;
        setError(
          isNetworkError(err)
            ? 'Unable to connect. Please check your internet connection and retry.'
            : err?.name === 'AbortError'
            ? 'Request timed out while loading card profile. Please retry.'
            : err?.message || 'Failed to fetch card profile.'
        );
      } finally {
        window.clearTimeout(fastTimeoutId);
        if (active) setLoading(false);
      }
    };

    void loadProfile();
    return () => {
      active = false;
      controller.abort();
    };
  }, [cardId]);

  const handleViewConditions = async (benefitTitle: string) => {
    const cacheKey = `${cardId}|${benefitTitle}|${lang}`;
    const cached = conditionCacheRef.current.get(cacheKey);
    if (cached) {
      setConditionModal({ open: true, loading: false, benefitTitle, data: cached });
      return;
    }

    setConditionModal({
      open: true,
      loading: true,
      benefitTitle,
      data: null,
    });
    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/cards/${encodeURIComponent(cardId)}/benefit-conditions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ benefitTitle, lang }),
      });
      const json = await safeReadJson(res);
      if (!res.ok) {
        throw new Error(formatApiError(res, json, 'Failed to inspect benefit conditions.'));
      }
      if (!json) {
        throw new Error('Received an empty response for benefit conditions.');
      }
      if (conditionCacheRef.current.size > 30) conditionCacheRef.current.clear();
      conditionCacheRef.current.set(cacheKey, json);
      setConditionModal({
        open: true,
        loading: false,
        benefitTitle,
        data: json,
      });
    } catch (err: any) {
      setConditionModal({
        open: true,
        loading: false,
        benefitTitle,
        data: null,
        error: err.message || 'Could not load benefit conditions.',
      });
    }
  };

  const handleOpenDocument = async (entry: DocumentLibraryEntry360) => {
    if (!entry.documentId) return;
    const cachedDoc = docCacheRef.current.get(entry.documentId);
    if (cachedDoc) {
      setDocModal({ open: true, loading: false, data: cachedDoc });
      return;
    }

    setDocModal({
      open: true,
      loading: true,
      data: null,
    });
    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const [docRes, chunksRes] = await Promise.all([
        fetch(`/api/documents/${encodeURIComponent(entry.documentId)}`, { headers }),
        fetch(`/api/documents/${encodeURIComponent(entry.documentId)}/chunks?limit=40`, { headers }),
      ]);
      const docJson = await safeReadJson(docRes);
      const chunksJson = await safeReadJson(chunksRes);
      if (!docRes.ok) {
        throw new Error(formatApiError(docRes, docJson, 'Document metadata could not be loaded.'));
      }
      if (!docJson?.document) {
        throw new Error('Document metadata not found.');
      }
      const docData: DocumentReaderState = {
        docId: entry.documentId,
        title: docJson.document.product_name || entry.title,
        bankName: docJson.document.bank_name,
        totalPages: docJson.document.total_pages || entry.totalPages || 1,
        effectiveDate: docJson.document.effective_date || entry.effectiveDate,
        sourceUrl: docJson.document.source_url || entry.url,
        chunks: Array.isArray(chunksJson.chunks) ? chunksJson.chunks : [],
      };
      if (docCacheRef.current.size > 20) docCacheRef.current.clear();
      docCacheRef.current.set(entry.documentId, docData);
      setDocModal({
        open: true,
        loading: false,
        data: docData,
      });
    } catch (err: any) {
      setDocModal({
        open: true,
        loading: false,
        data: null,
        error: err.message || 'Unable to load ingested document passages.',
      });
    }
  };

  const rewardEstimate = useMemo(() => {
    if (!card || !profile) return null;
    const baseRate =
      profile.rewardCalculatorRules.baseRatePercent ??
      card.reward_rate_percentage ??
      0;
    const eligibleMonthlySpend = retailSpend + acceleratedSpend + upiSpend;
    const annualEligibleSpend = eligibleMonthlySpend * 12;
    const grossAnnualValue = Math.round(annualEligibleSpend * (baseRate / 100));
    const annualFeeNum = Number(card.annual_fee ?? 0);
    const waiverSpend = card.fee_waiver_spend_annual;
    const isFeeWaived =
      waiverSpend !== null &&
      waiverSpend !== undefined &&
      annualEligibleSpend >= waiverSpend;
    const effectiveFee = isFeeWaived ? 0 : annualFeeNum;
    const netAnnualValue = grossAnnualValue - effectiveFee;
    const pointVal = profile.rewardCalculatorRules.pointValueInr ?? 0.25;
    const estimatedPointsAnnual =
      pointVal > 0 ? Math.floor(grossAnnualValue / pointVal) : 0;

    return {
      baseRate,
      eligibleMonthlySpend,
      annualEligibleSpend,
      grossAnnualValue,
      effectiveFee,
      isFeeWaived,
      netAnnualValue,
      pointVal,
      estimatedPointsAnnual,
    };
  }, [card, profile, retailSpend, acceleratedSpend, upiSpend]);

  const jumpToSection = (sectionId: string, label: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (onContextUpdate && card) {
      onContextUpdate({
        view: 'card_detail',
        bankName: card.bank_name,
        productName: card.product_name,
        cardType: card.category === 'debit_card' ? 'Debit Card' : 'Credit Card',
        activeSection: label,
      });
    }
  };

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading 360 degree card intelligence profile"
        className="max-w-7xl mx-auto px-4 py-6 space-y-6 animate-pulse"
      >
        <div className="h-8 w-44 rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <div className="h-4 w-36 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-8 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
            </div>
            <div className="h-10 w-40 rounded-xl bg-slate-200 dark:bg-slate-800" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-20 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            ))}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-3">
          <div className="h-6 w-56 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-full rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-5/6 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    );
  }

  if (error || !card || !profile) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white mb-4 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {t.cardDetail.backToExplorer}
        </button>
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-2xl p-6 text-red-800 dark:text-red-300">
          <p className="font-semibold mb-1">Could not open Card Detail Page</p>
          <p className="text-sm">{error || 'Card not found.'}</p>
        </div>
      </div>
    );
  }

  const isDebit = card.category === 'debit_card';
  const primaryImage = profile.gallery.find((g) => Boolean(g.imageUrl));

  return (
    <div className="bg-slate-50 dark:bg-slate-950 min-h-full pb-24 transition-colors duration-150">
      {/* Top sticky breadcrumb & section jump strip docked cleanly below Navbar */}
      <div className="sticky top-[112px] lg:top-16 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-2">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer self-start"
          >
            <ArrowLeft className="w-4 h-4" />
            {t.cardDetail.backToExplorer}
          </button>

          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full whitespace-nowrap pb-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {[
              ['sec-benefits', t.cardDetail.tabs.benefits],
              ['sec-variants', t.cardDetail.tabs.variants],
              ['sec-fees', t.cardDetail.tabs.fees],
              ['sec-mitc', t.cardDetail.tabs.mitc],
              ['sec-eligibility', t.cardDetail.tabs.eligibility],
              ['sec-gallery', t.cardDetail.tabs.gallery],
              ['sec-calculator', t.cardDetail.tabs.calculator],
              ['sec-library', t.cardDetail.tabs.sources],
            ].map(([id, label]) => (
              <button
                key={id}
                onClick={() => jumpToSection(id, label)}
                className="px-2.5 py-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-8">
        {/* SECTION 1: Card Overview / Hero */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-sm">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* Left info */}
            <div className="lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide px-3 py-1 rounded-full bg-slate-900 dark:bg-sky-500/20 dark:text-sky-300 dark:border dark:border-sky-500/30 text-white">
                  {card.bank_name}
                </span>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-500/25">
                  {isDebit ? 'Debit Card' : card.sub_category || 'Credit Card'}
                </span>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-100 dark:border-emerald-500/25">
                  Network:{' '}
                  {profile.hero.network.toLowerCase().includes('not specified')
                    ? 'See Bank PDF'
                    : profile.hero.network}
                </span>
                {(!isDebit || profile.hero.cardClassification !== 'Debit Card') && (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-100 dark:border-amber-500/25">
                    {profile.hero.cardClassification}
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                {card.product_name}
              </h1>

              {/* Key numbers grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{t.cardDetail.joiningFee}</div>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mt-0.5 leading-snug break-words" title={profile.hero.joiningFee}>
                    {profile.hero.joiningFee}
                  </div>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{t.cardDetail.annualFee}</div>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mt-0.5 leading-snug break-words" title={profile.hero.annualFee}>
                    {profile.hero.annualFee}
                  </div>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{t.cardDetail.rewardRate}</div>
                  <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {card.reward_rate_percentage !== null && card.reward_rate_percentage !== undefined
                      ? `${card.reward_rate_percentage}%`
                      : t.cardDetail.checkConditions}
                  </div>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{t.cardDetail.forexMarkup}</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {card.forex_markup_percent !== null && card.forex_markup_percent !== undefined
                      ? `${card.forex_markup_percent}%`
                      : 'N/A'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {safeHttpUrl(profile.hero.applyUrl) ? (
                  <a
                    href={safeHttpUrl(profile.hero.applyUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-semibold shadow-sm transition-colors"
                  >
                    {t.cardDetail.applyNow}
                    <ExternalLink className="w-4 h-4" />
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-xs font-medium">
                    {t.common.notSpecified}
                  </span>
                )}

                <button
                  onClick={() =>
                    onAskCardAi(
                      lang === 'Hindi'
                        ? `${card.bank_name} ${card.product_name} के मुख्य शुल्क, रिवॉर्ड शर्तें, अपवाद और पात्रता संक्षेप में बताएं।`
                        : lang === 'Hinglish'
                        ? `${card.bank_name} ${card.product_name} ke key fees, reward conditions, exclusions aur eligibility summarize karein.`
                        : `Summarize the key fees, reward conditions, exclusions, and eligibility for ${card.bank_name} ${card.product_name}.`
                    )
                  }
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  {t.cardDetail.askAiBtn}
                </button>
              </div>
            </div>

            {/* Right visual card slot */}
            <div className="lg:col-span-5">
              {primaryImage?.imageUrl ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-4 flex flex-col items-center">
                  <img
                    src={primaryImage.imageUrl}
                    alt={`${card.bank_name} ${card.product_name}`}
                    decoding="async"
                    className="max-h-56 object-contain rounded-xl shadow-md"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 text-center">
                    Authorized bank asset · {primaryImage.usageRights}
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950 text-white p-6 shadow-lg border border-slate-700/80 relative overflow-hidden">
                  <div className="flex items-start justify-between mb-8">
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-blue-300 font-semibold">
                        Official Card Spec Preview
                      </p>
                      <p className="text-sm font-bold mt-0.5">{card.bank_name}</p>
                    </div>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20">
                      {profile.hero.network}
                    </span>
                  </div>
                  <p className="text-lg font-bold tracking-tight mb-4">{card.product_name}</p>
                  <div className="flex items-center justify-between text-xs text-slate-300 pt-3 border-t border-white/15">
                    <span>{isDebit ? 'DEBIT CARD' : 'CREDIT CARD'}</span>
                    <span>{profile.hero.cardClassification}</span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-3 leading-relaxed">
                    No official bank artwork image is attached in Layer 1 media storage for this card; typographic preview only.
                  </p>
                </div>
              )}
            </div>
          </div>

          {profile.knowledgeGaps.length > 0 && (
            <div className="mt-6 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 rounded-2xl p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-semibold">
                  Ingested Knowledge Coverage Notice ({card.product_name})
                </p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {profile.knowledgeGaps.map((gap, i) => (
                    <li key={i}>{gap}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>

        {/* SECTION 2: All Benefits and Rewards */}
        <section id="sec-benefits" className="space-y-4 scroll-mt-16">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.benefitsTitle}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.cardDetail.benefitsSub}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {profile.benefits.map((b) => (
              <div
                key={b.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between shadow-sm hover:border-blue-300 dark:hover:border-sky-500/50 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                        {getBenefitIcon(b.id)}
                      </div>
                      <h3 className="font-bold text-sm text-slate-900 dark:text-white">{b.title}</h3>
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        b.hasKnowledge
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/25'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {b.hasKnowledge ? t.cardDetail.ingested : t.cardDetail.noData}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-4">{b.summary}</p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                    {b.sourceDocTitle ? `${b.sourceDocTitle}${b.pageNumber ? ` (p.${b.pageNumber})` : ''}` : 'Structured Layer 1'}
                  </span>
                  <button
                    onClick={() => handleViewConditions(b.title)}
                    className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-sky-500/15 hover:bg-blue-100 dark:hover:bg-sky-500/25 text-blue-700 dark:text-sky-300 transition-colors cursor-pointer"
                  >
                    {t.cardDetail.viewConditions}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 3: Card Variants */}
        <section id="sec-variants" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4 scroll-mt-16">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.variantsTitle}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.cardDetail.variantsSub}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {variants.map((v) => {
              const active = v.id === card.id;
              return (
                <button
                  key={v.id}
                  onClick={() => !active && onSelectCardId(v.id)}
                  className={`text-left px-4 py-2.5 rounded-2xl border transition-all cursor-pointer ${
                    active
                      ? 'bg-slate-900 dark:bg-sky-500 text-white border-slate-900 dark:border-sky-500 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="text-xs font-bold">{v.product_name}</div>
                  <div className={`text-[11px] mt-0.5 ${active ? 'text-slate-300 dark:text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    {t.cardDetail.annualFee}: {formatINR(v.annual_fee)} · {t.cardDetail.rewardRate}:{' '}
                    {v.reward_rate_percentage !== null && v.reward_rate_percentage !== undefined
                      ? `${v.reward_rate_percentage}%`
                      : '—'}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* SECTION 4: Fees & Charges (A-to-Z) */}
        <section id="sec-fees" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4 scroll-mt-16">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.feesTitle}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.cardDetail.feesSub}
            </p>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-2xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300">
                  <th className="py-3 px-4 w-56">{t.cardDetail.chargeType}</th>
                  <th className="py-3 px-4">{t.cardDetail.feeDetails}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs sm:text-sm">
                {profile.feesAtoZ.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white align-top">
                      {row.charge}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 leading-relaxed">
                      {row.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* SECTION 5: Terms & Conditions / MITC */}
        <section id="sec-mitc" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4 scroll-mt-16">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.mitcTitle}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.cardDetail.mitcSub}
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/25">
              <Info className="w-3.5 h-3.5 shrink-0" />
              {profile.disclaimer}
            </div>
          </div>

          <div className="space-y-3">
            {profile.mitcClauses.map((clause, idx) => {
              const showOriginal = Boolean(expandedOriginals[idx]);
              const showHinglish = lang === 'Hinglish' || Boolean(expandedHinglish[idx]);
              return (
                <div
                  key={idx}
                  className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50/60 dark:bg-slate-950/60 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{clause.topic}</h3>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        Source: {clause.sourcePdf}
                      </span>
                      {clause.pageNumber && (
                        <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          Page {clause.pageNumber}
                        </span>
                      )}
                      {clause.lastUpdatedDate && (
                        <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          Updated: {clause.lastUpdatedDate}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Primary Simple Explanation */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-sky-400 mb-1">
                      {t.cardDetail.simpleEnglishLabel}
                    </div>
                    <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                      {clause.simpleEnglishExplanation}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() =>
                        setExpandedOriginals((prev) => ({ ...prev, [idx]: !prev[idx] }))
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {showOriginal ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {t.cardDetail.originalClause}
                    </button>
                    <button
                      onClick={() =>
                        setExpandedHinglish((prev) => ({ ...prev, [idx]: !prev[idx] }))
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {showHinglish ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {t.cardDetail.hinglishExplanation}
                    </button>
                  </div>

                  {showOriginal && (
                    <div className="bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      <span className="font-semibold block mb-1 text-slate-900 dark:text-white">{t.cardDetail.originalClause}:</span>
                      {clause.originalClause}
                    </div>
                  )}

                  {showHinglish && (
                    <div className="bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/25 rounded-xl p-3 text-xs text-indigo-950 dark:text-indigo-200">
                      <span className="font-semibold block mb-1">{t.cardDetail.hinglishExplanation}:</span>
                      {clause.hinglishExplanation}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* SECTION 6: Eligibility & Application Process */}
        <section id="sec-eligibility" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4 scroll-mt-16">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.eligibilityTitle}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.cardDetail.eligibilitySub}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {[
              ['Minimum Age', profile.eligibility.minimumAge],
              ['Employment Requirements', profile.eligibility.employmentRequirements],
              ['Income Requirements', profile.eligibility.incomeRequirements],
              ['Credit Score Requirements', profile.eligibility.creditScoreRequirements],
              ['KYC Requirements', profile.eligibility.kycRequirements],
              ['Card Classification', profile.eligibility.classification],
              ['Application Process', profile.eligibility.applicationProcess],
              ['Required Documents', profile.eligibility.requiredDocuments],
            ].map(([label, value]) => (
              <div key={label} className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50/60 dark:bg-slate-950/60">
                <div className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">{label}</div>
                <div className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 mt-1.5 leading-relaxed">{value}</div>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 7: Card Images & Gallery */}
        <section id="sec-gallery" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4 scroll-mt-16">
          <div className="flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-purple-600 dark:text-purple-400" />
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.galleryTitle}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.cardDetail.gallerySub}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {profile.gallery.map((slot) => (
              <div
                key={slot.slot}
                className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50 dark:bg-slate-950 flex flex-col justify-between"
              >
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white mb-2">{slot.label}</div>
                  {slot.imageUrl ? (
                    <img
                      src={slot.imageUrl}
                      alt={`${card.product_name} - ${slot.label}`}
                      width={240}
                      height={144}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-36 object-contain rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 mb-2"
                    />
                  ) : (
                    <div className="w-full h-32 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex flex-col items-center justify-center p-3 text-center mb-2">
                      <ImageIcon className="w-5 h-5 text-slate-300 dark:text-slate-600 mb-1.5" />
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        No official asset attached yet
                      </span>
                    </div>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>Rights: {slot.usageRights}</div>
                  {safeHttpUrl(slot.sourceUrl) && (
                    <a
                      href={safeHttpUrl(slot.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-sky-400 hover:underline"
                    >
                      Source URL <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 8: Embedded Card Reward Calculator */}
        <section id="sec-calculator" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5 scroll-mt-16">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Calculator className="w-5 h-5 text-blue-600 dark:text-sky-400" />
              <div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {t.cardDetail.calcTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {card.product_name}
                </p>
              </div>
            </div>
            <span className="text-[11px] font-semibold px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/25">
              {t.cardDetail.calcBadge}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Inputs */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Retail &amp; Online Spend (₹ / month)</span>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={retailSpend}
                  onChange={(e) => setRetailSpend(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-2 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>

              <label className="block bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Travel / Accelerated Spend (₹ / month)</span>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={acceleratedSpend}
                  onChange={(e) => setAcceleratedSpend(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-2 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>

              <label className="block bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">UPI / Utilities Spend (₹ / month)</span>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={upiSpend}
                  onChange={(e) => setUpiSpend(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-2 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>

              <label className="block bg-red-50/50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 rounded-2xl p-4">
                <span className="text-xs font-semibold text-red-800 dark:text-red-300">Excluded Spend: Rent / Wallet / Govt (₹ / mo)</span>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={excludedSpend}
                  onChange={(e) => setExcludedSpend(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-2 w-full px-3 py-2 rounded-xl border border-red-200 dark:border-red-500/30 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-400"
                />
                <span className="text-[10px] text-red-700 dark:text-red-400 mt-1 block">Earns ₹0 reward under exclusion rules</span>
              </label>
            </div>

            {/* Output summary */}
            {rewardEstimate && (
              <div className="lg:col-span-5 bg-slate-900 dark:bg-slate-950 dark:border dark:border-slate-800 text-white rounded-2xl p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Annual Eligible Spend</span>
                    <span className="font-semibold text-white">
                      ₹{rewardEstimate.annualEligibleSpend.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Effective Base Rate Used</span>
                    <span className="font-semibold text-blue-300">{rewardEstimate.baseRate}%</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Est. Annual Points</span>
                    <span className="font-semibold text-white">
                      ~{rewardEstimate.estimatedPointsAnnual.toLocaleString('en-IN')} pts (@ ₹{rewardEstimate.pointVal}/pt)
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Gross Annual Value</span>
                    <span className="font-semibold text-emerald-300">
                      ₹{rewardEstimate.grossAnnualValue.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Annual Fee Impact</span>
                    <span className="font-semibold text-amber-300">
                      {rewardEstimate.isFeeWaived
                        ? '₹0 (Waived by spend)'
                        : `-₹${rewardEstimate.effectiveFee.toLocaleString('en-IN')}`}
                    </span>
                  </div>
                  <div className="pt-3 border-t border-white/15 flex items-center justify-between">
                    <span className="text-sm font-bold">Net Estimated Annual Return</span>
                    <span className="text-xl font-extrabold text-emerald-400">
                      ₹{rewardEstimate.netAnnualValue.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>

                <div className="text-[11px] text-slate-300 space-y-1 pt-2 border-t border-white/15">
                  <p>
                    <strong className="text-white">Monthly Cap:</strong> {profile.rewardCalculatorRules.monthlyCap}
                  </p>
                  <p>
                    <strong className="text-white">Exclusions:</strong> {profile.rewardCalculatorRules.exclusionsText}
                  </p>
                  <p>
                    <strong className="text-white">Rounding:</strong> {profile.rewardCalculatorRules.roundingRule}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* SECTION 10: Official Documents & Source Library */}
        <section id="sec-library" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4 scroll-mt-16">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t.cardDetail.sourcesTitle}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.cardDetail.sourcesSub}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-2xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300">
                  <th className="py-3 px-4">{t.cardDetail.docTypeCol}</th>
                  <th className="py-3 px-4">{t.cardDetail.docTitleCol}</th>
                  <th className="py-3 px-4">{t.cardDetail.effectiveCol}</th>
                  <th className="py-3 px-4">{t.cardDetail.verifiedCol}</th>
                  <th className="py-3 px-4 text-right">{t.cardDetail.actionCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs sm:text-sm">
                {profile.documentLibrary.map((doc, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{doc.category.replace(/&amp;/gi, '&')}</td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      {doc.title.replace(/&amp;/gi, '&')}
                      {doc.totalPages ? (
                        <span className="ml-2 text-[11px] text-slate-400 dark:text-slate-500">({doc.totalPages} pages)</span>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{doc.effectiveDate || t.common.notSpecified}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{doc.lastVerifiedDate || '—'}</td>
                    <td className="py-3 px-4 text-right">
                      {doc.actionType === 'view_pdf' && doc.documentId ? (
                        <button
                          onClick={() => handleOpenDocument(doc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-sky-500/15 hover:bg-blue-100 dark:hover:bg-sky-500/25 text-blue-700 dark:text-sky-300 text-xs font-semibold cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {t.cardDetail.viewPdf}
                        </button>
                      ) : safeHttpUrl(doc.url) ? (
                        <a
                          href={safeHttpUrl(doc.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold"
                        >
                          {t.cardDetail.openWebsite}
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Modal: Benefit Conditions (Section 2) */}
      {conditionModal.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="condition-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 id="condition-modal-title" className="text-base font-bold text-slate-900 dark:text-white">
                  {conditionModal.benefitTitle} — Verified Conditions
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {card.bank_name} · {card.product_name}
                </p>
              </div>
              <button
                onClick={() => setConditionModal((prev) => ({ ...prev, open: false }))}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-sm">
              {conditionModal.loading ? (
                <div className="py-10 flex flex-col items-center text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-sky-400 mb-2" />
                  Querying BankIQ RAG knowledge for exact rules...
                </div>
              ) : conditionModal.error ? (
                <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 rounded-xl p-4 text-red-700 dark:text-red-300 text-xs">
                  {conditionModal.error}
                </div>
              ) : conditionModal.data ? (
                <>
                  <div
                    className={`rounded-2xl p-4 border text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                      conditionModal.data.found
                        ? 'bg-emerald-50/50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-slate-800 dark:text-slate-200'
                        : 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/25 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold mb-1.5">
                      {conditionModal.data.found ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      )}
                      {conditionModal.data.found
                        ? 'Exact Conditions from Ingested Documents'
                        : 'No Knowledge Ingested for This Benefit'}
                    </div>
                    {conditionModal.data.conditionsSummary}
                  </div>

                  {conditionModal.data.citations.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Retrieved Source Excerpts
                      </h4>
                      {conditionModal.data.citations.map((cit, i) => (
                        <div key={i} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-xs space-y-1">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {cit.bankName} · {cit.productName} (Page {cit.pageNumber})
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 line-clamp-4">{cit.excerpt}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Modal: In-App PDF / Document Passages Reader (Section 10) */}
      {docModal.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h3 id="doc-modal-title" className="text-base font-bold text-slate-900 dark:text-white">
                  {docModal.data?.title || 'Ingested Official Document'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {docModal.data
                    ? `${docModal.data.bankName} · ${docModal.data.totalPages} pages · Effective: ${docModal.data.effectiveDate || 'Not specified'}`
                    : 'Loading document passages...'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {safeHttpUrl(docModal.data?.sourceUrl) && (
                  <a
                    href={safeHttpUrl(docModal.data?.sourceUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200"
                  >
                    Official Bank Link <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  onClick={() => setDocModal({ open: false, loading: false, data: null })}
                  aria-label="Close modal"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-3">
              {docModal.loading ? (
                <div className="py-12 flex flex-col items-center text-slate-500 dark:text-slate-400 text-sm">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-sky-400 mb-2" />
                  Loading indexed PDF chunks...
                </div>
              ) : docModal.error ? (
                <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 rounded-xl p-4 text-red-700 dark:text-red-300 text-xs">
                  {docModal.error}
                </div>
              ) : docModal.data?.chunks.length ? (
                docModal.data.chunks.map((chunk) => (
                  <div
                    key={chunk.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50 dark:bg-slate-950 space-y-1.5"
                  >
                    <div className="text-[11px] font-bold text-blue-700 dark:text-sky-400">
                      Page {chunk.page_number}
                      {chunk.section_title ? ` · ${chunk.section_title}` : ''}
                    </div>
                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {chunk.content}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">
                  No indexed passages available for this document.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
