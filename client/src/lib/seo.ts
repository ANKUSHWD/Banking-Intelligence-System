import type { ActiveTab } from '../components/Navbar.js';
import type { PageContextInfo } from '../components/CardDetailPage.js';
import type { AccountSection } from '../contexts/AccountContext.js';

export interface RouteSeoMeta {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
  jsonLd?: Record<string, any> | null;
}

export function getRouteSeoMeta(params: {
  activeTab: ActiveTab;
  selectedCardId: string | null;
  cardPageContext: PageContextInfo | null;
  legalPage?: 'privacy' | 'terms' | null;
  accountSection?: AccountSection | null;
  isLanding?: boolean;
  authRoute?: 'login' | 'signup' | null;
  isNotFound: boolean;
  isAuthGate: boolean;
  passwordRecoveryMode: boolean;
  origin: string;
}): RouteSeoMeta {
  const {
    activeTab,
    selectedCardId,
    cardPageContext,
    legalPage,
    accountSection,
    isLanding = false,
    authRoute = null,
    isNotFound,
    isAuthGate,
    passwordRecoveryMode,
    origin,
  } = params;

  if (legalPage === 'privacy') {
    return {
      title: 'Privacy Policy, Cookie Disclosure & Data Deletion | BankIQ',
      description:
        'Read how BankIQ handles personal data, zero-tracking storage/cookies, third-party AI processing, and instant self-service account deletion.',
      robots: 'index, follow',
      canonicalPath: '/privacy',
      jsonLd: null,
    };
  }

  if (legalPage === 'terms') {
    return {
      title: 'Terms of Service & Financial Information Disclaimers | BankIQ',
      description:
        'Read BankIQ Terms of Service, RBI/MITC source attribution, acceptable use rules, and educational financial information disclaimers.',
      robots: 'index, follow',
      canonicalPath: '/terms',
      jsonLd: null,
    };
  }

  if (isAuthGate) {
    const isSignup = authRoute === 'signup';
    return {
      title: passwordRecoveryMode
        ? 'Reset Password | BankIQ'
        : isSignup
        ? 'Create Account | BankIQ'
        : 'Sign In | BankIQ',
      description: isSignup
        ? 'Create a BankIQ account to save banking conversations, compare cards, and analyze official documents.'
        : 'Sign in to access your persistent BankIQ Indian banking conversations and document intelligence.',
      robots: 'noindex, nofollow',
      canonicalPath: isSignup ? '/signup' : '/login',
      jsonLd: null,
    };
  }

  if (accountSection) {
    const labels: Record<AccountSection, string> = {
      profile: 'My Profile',
      settings: 'Settings',
      security: 'Security',
      privacy: 'Data & Privacy',
    };
    return {
      title: `${labels[accountSection]} | BankIQ`,
      description: 'Manage your BankIQ user profile, preferences, security, and personal data.',
      robots: 'noindex, nofollow',
      canonicalPath: `/account/${accountSection}`,
      jsonLd: null,
    };
  }

  if (isNotFound) {
    return {
      title: '404 Page Not Found | BankIQ',
      description: 'The requested BankIQ route could not be found.',
      robots: 'noindex, nofollow',
      canonicalPath: '/',
      jsonLd: null,
    };
  }

  if (activeTab === 'cards' && selectedCardId) {
    const cardTitle = cardPageContext?.productName
      ? `${cardPageContext.bankName} ${cardPageContext.productName}`
      : 'Card Profile';
    const description =
      cardPageContext?.summary ||
      'Inspect verified fees, reward rates, eligibility criteria, and MITC clauses on BankIQ.';
    return {
      title: `${cardTitle} — Fees, Rewards & MITC | BankIQ`,
      description,
      robots: 'index, follow',
      canonicalPath: `/cards/${encodeURIComponent(selectedCardId)}`,
      jsonLd: cardPageContext?.productName
        ? {
            '@context': 'https://schema.org',
            '@type': 'FinancialProduct',
            name: cardTitle,
            category: cardPageContext.cardType || 'PaymentCard',
            description,
            url: `${origin}/cards/${encodeURIComponent(selectedCardId)}`,
            provider: cardPageContext.bankName
              ? { '@type': 'BankOrCreditUnion', name: cardPageContext.bankName }
              : undefined,
          }
        : null,
    };
  }

  if (activeTab === 'cards') {
    return {
      title: 'Card Explorer — Compare 100+ Indian Credit & Debit Cards | BankIQ',
      description:
        'Filter and compare Indian private and public bank credit and debit cards by annual fee, spend waiver, lounge access, and reward rate.',
      robots: 'index, follow',
      canonicalPath: '/cards',
      jsonLd: null,
    };
  }

  if (activeTab === 'loans') {
    return {
      title: 'Loan Intelligence & EMI Calculator (Standard, Step-Up, Balloon) | BankIQ',
      description:
        'Calculate Standard, SBI FlexiPay Step-Up, and Balloon loan EMIs across Monthly, Bi-Weekly, and Weekly frequencies with RBI foreclosure guidance.',
      robots: 'index, follow',
      canonicalPath: '/loans',
      jsonLd: null,
    };
  }

  if (activeTab === 'documents') {
    return {
      title: 'Document Analyzer & Hybrid RRF RAG Inspector | BankIQ',
      description:
        'Upload official banking PDFs for pgvector chunking, inspect indexed MITC passages, and test dense + sparse hybrid search scores.',
      robots: 'index, follow',
      canonicalPath: '/documents',
      jsonLd: null,
    };
  }

  if (!isLanding && activeTab === 'chat') {
    return {
      title: 'BankIQ AI Assistant — Indian Banking Q&A | BankIQ',
      description:
        'Ask BankIQ AI about Indian credit cards, loans, RBI circulars, and bank MITC clauses with verified citations.',
      robots: 'index, follow',
      canonicalPath: '/chat',
      jsonLd: null,
    };
  }

  return {
    title: 'BankIQ | Indian Banking Intelligence Platform',
    description:
      'BankIQ is an AI-powered Indian banking intelligence platform for comparing credit & debit cards, calculating loan EMIs, and verifying RBI & bank MITC rules with citations.',
    robots: 'index, follow',
    canonicalPath: '/',
    jsonLd: null,
  };
}
