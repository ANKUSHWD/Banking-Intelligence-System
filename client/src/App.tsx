import { useState, useEffect, useCallback, Suspense } from 'react';
import { Loader2, ArrowLeft, Compass, WifiOff } from 'lucide-react';
import { Navbar, ActiveTab } from './components/Navbar.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { lazyWithRetry } from './lib/lazyWithRetry.js';
import type { QueuedPrompt } from './components/ChatAssistant.js';
import type { PageContextInfo } from './components/CardDetailPage.js';
import type { LegalSection } from './components/LegalPage.js';
import { AuthProvider, useAuth } from './contexts/AuthContext.js';
import { AccountProvider, type AccountSection } from './contexts/AccountContext.js';
import { AppearanceProvider } from './contexts/AppearanceContext.js';
import { getRouteSeoMeta } from './lib/seo.js';
import { sanitizeRedirectPath } from './lib/url.js';
import { useTranslation } from './lib/i18n.js';

const LandingPage = lazyWithRetry(() => import('./components/LandingPage.js').then((m) => ({ default: m.LandingPage })));

const ChatAssistant = lazyWithRetry(() => import('./components/ChatAssistant.js').then((m) => ({ default: m.ChatAssistant })));
const CardExplorer = lazyWithRetry(() => import('./components/CardExplorer.js').then((m) => ({ default: m.CardExplorer })));
const LoanCalculator = lazyWithRetry(() => import('./components/LoanCalculator.js').then((m) => ({ default: m.LoanCalculator })));
const DocumentAnalyzer = lazyWithRetry(() => import('./components/DocumentAnalyzer.js').then((m) => ({ default: m.DocumentAnalyzer })));
const CardDetailPage = lazyWithRetry(() => import('./components/CardDetailPage.js').then((m) => ({ default: m.CardDetailPage })));
const FloatingAskBankIQ = lazyWithRetry(() => import('./components/FloatingAskBankIQ.js').then((m) => ({ default: m.FloatingAskBankIQ })));
const AuthPages = lazyWithRetry(() => import('./components/AuthPages.js').then((m) => ({ default: m.AuthPages })));
const LegalPage = lazyWithRetry(() => import('./components/LegalPage.js').then((m) => ({ default: m.LegalPage })));
const AccountPages = lazyWithRetry(() => import('./components/AccountPages.js').then((m) => ({ default: m.AccountPages })));

const RouteFallback = () => (
  <div
    aria-busy="true"
    aria-label="Loading view"
    className="max-w-7xl mx-auto px-4 py-6 space-y-6 animate-pulse"
  >
    <div className="h-8 w-56 rounded-xl bg-slate-200 dark:bg-slate-800" />
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div className="h-52 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
        <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="h-6 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="h-16 w-full rounded-xl bg-slate-100 dark:bg-slate-800/70" />
      </div>
      <div className="h-52 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
        <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="h-6 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="h-16 w-full rounded-xl bg-slate-100 dark:bg-slate-800/70" />
      </div>
    </div>
  </div>
);

// Authentication gate enabled for security
const AUTH_PAUSED_FOR_TESTING = false;

const PATH_TO_TAB: Record<string, ActiveTab> = {
  '/chat': 'chat',
  '/cards': 'cards',
  '/loans': 'loans',
  '/documents': 'documents',
};

function normalizePathname(raw: string): string {
  const trimmed = raw.replace(/\/+$/, '');
  return trimmed || '/';
}

const UUID_PATH_REGEX = /^\/cards\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const ACCOUNT_PATHS: Record<string, AccountSection> = {
  '/account/profile': 'profile',
  '/account/settings': 'settings',
  '/account/security': 'security',
  '/account/privacy': 'privacy',
};

function resolveRouteState(rawPath: string): {
  pathname: string;
  isLanding: boolean;
  authRoute: 'login' | 'signup' | null;
  tab: ActiveTab;
  cardId: string | null;
  legalPage: LegalSection | null;
  accountSection: AccountSection | null;
  isNotFound: boolean;
} {
  const pathname = normalizePathname(rawPath);
  if (pathname === '/') {
    return { pathname, isLanding: true, authRoute: null, tab: 'chat', cardId: null, legalPage: null, accountSection: null, isNotFound: false };
  }
  if (pathname === '/login' || pathname === '/signup') {
    return {
      pathname,
      isLanding: false,
      authRoute: pathname === '/signup' ? 'signup' : 'login',
      tab: 'chat',
      cardId: null,
      legalPage: null,
      accountSection: null,
      isNotFound: false,
    };
  }
  if (pathname === '/privacy') {
    return { pathname, isLanding: false, authRoute: null, tab: 'chat', cardId: null, legalPage: 'privacy', accountSection: null, isNotFound: false };
  }
  if (pathname === '/terms') {
    return { pathname, isLanding: false, authRoute: null, tab: 'chat', cardId: null, legalPage: 'terms', accountSection: null, isNotFound: false };
  }
  if (pathname in ACCOUNT_PATHS) {
    return { pathname, isLanding: false, authRoute: null, tab: 'chat', cardId: null, legalPage: null, accountSection: ACCOUNT_PATHS[pathname], isNotFound: false };
  }
  const cardMatch = pathname.match(UUID_PATH_REGEX);
  if (cardMatch) {
    return { pathname, isLanding: false, authRoute: null, tab: 'cards', cardId: cardMatch[1], legalPage: null, accountSection: null, isNotFound: false };
  }
  if (pathname in PATH_TO_TAB) {
    return { pathname, isLanding: false, authRoute: null, tab: PATH_TO_TAB[pathname], cardId: null, legalPage: null, accountSection: null, isNotFound: false };
  }
  return { pathname, isLanding: false, authRoute: null, tab: 'chat', cardId: null, legalPage: null, accountSection: null, isNotFound: true };
}

function AuthenticatedApp() {
  const { user, loading, passwordRecoveryMode } = useAuth();
  const { t } = useTranslation();
  const initialRoute = resolveRouteState(
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [pathname, setPathname] = useState<string>(initialRoute.pathname);
  const [search, setSearch] = useState<string>(
    typeof window !== 'undefined' ? window.location.search : ''
  );
  const [isLanding, setIsLanding] = useState<boolean>(initialRoute.isLanding);
  const [authRoute, setAuthRoute] = useState<'login' | 'signup' | null>(initialRoute.authRoute);
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialRoute.tab);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(initialRoute.cardId);
  const [legalPage, setLegalPage] = useState<LegalSection | null>(initialRoute.legalPage);
  const [accountSection, setAccountSection] = useState<AccountSection | null>(initialRoute.accountSection);
  const [cardPageContext, setCardPageContext] = useState<PageContextInfo | null>(null);
  const [popupSignal, setPopupSignal] = useState<{ nonce: number; prompt?: string } | null>(null);
  const [queuedPrompt, setQueuedPrompt] = useState<QueuedPrompt | null>(null);
  const [newChatOnReturnNonce, setNewChatOnReturnNonce] = useState(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const isNotFound = resolveRouteState(pathname).isNotFound;

  const applyRouteFromLocation = useCallback((rawPathname: string, rawSearch: string) => {
    const next = resolveRouteState(rawPathname);
    setPathname(next.pathname);
    setSearch(rawSearch);
    setIsLanding(next.isLanding);
    setAuthRoute(next.authRoute);
    setActiveTab(next.tab);
    setSelectedCardId(next.cardId);
    setLegalPage(next.legalPage);
    setAccountSection(next.accountSection);
    if (!next.cardId) {
      setCardPageContext(null);
      setPopupSignal(null);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      applyRouteFromLocation(window.location.pathname, window.location.search);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyRouteFromLocation]);

  const navigateToPath = useCallback(
    (rawTarget: string, replace = false) => {
      if (typeof window === 'undefined') return;
      const parsed = new URL(rawTarget, window.location.origin);
      const nextFull = `${normalizePathname(parsed.pathname)}${parsed.search}${parsed.hash}`;
      const currentFull = `${normalizePathname(window.location.pathname)}${window.location.search}${window.location.hash}`;
      if (currentFull !== nextFull) {
        if (replace) {
          window.history.replaceState({}, '', nextFull);
        } else {
          window.history.pushState({}, '', nextFull);
        }
      }
      applyRouteFromLocation(parsed.pathname, parsed.search);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [applyRouteFromLocation]
  );

  // If already authenticated on /login or /signup, redirect to the preserved internal destination
  useEffect(() => {
    if (!AUTH_PAUSED_FOR_TESTING && !loading && user && !passwordRecoveryMode && authRoute) {
      const rawRedirect = new URLSearchParams(search).get('redirect');
      const target = sanitizeRedirectPath(rawRedirect, '/chat');
      navigateToPath(target, true);
    }
  }, [user, loading, passwordRecoveryMode, authRoute, search, navigateToPath]);

  // Consume ?q=... on /chat once authenticated and pass to ChatAssistant
  useEffect(() => {
    if ((!AUTH_PAUSED_FOR_TESTING && (!user || loading)) || isLanding || authRoute || activeTab !== 'chat') {
      return;
    }
    const params = new URLSearchParams(search);
    const q = params.get('q')?.trim();
    if (!q) return;
    setQueuedPrompt({ id: Date.now() + Math.random(), text: q });
    params.delete('q');
    const nextSearch = params.toString();
    const nextUrl = `/chat${nextSearch ? `?${nextSearch}` : ''}`;
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', nextUrl);
    }
    setSearch(nextSearch ? `?${nextSearch}` : '');
  }, [user, loading, isLanding, authRoute, activeTab, search]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const meta = getRouteSeoMeta({
      activeTab,
      selectedCardId,
      cardPageContext,
      legalPage,
      accountSection,
      isLanding,
      authRoute,
      isNotFound,
      isAuthGate: !AUTH_PAUSED_FOR_TESTING && !loading && !isLanding && !legalPage && (passwordRecoveryMode || !user || Boolean(authRoute)),
      passwordRecoveryMode,
      origin: window.location.origin,
    });

    document.title = meta.title;
    const setMeta = (selector: string, content: string) => {
      const el = document.querySelector<HTMLMetaElement>(selector);
      if (el) el.setAttribute('content', content);
    };
    setMeta('meta[name="description"]', meta.description);
    setMeta('meta[name="robots"]', meta.robots);
    setMeta('meta[property="og:title"]', meta.title);
    setMeta('meta[property="og:description"]', meta.description);
    setMeta('meta[name="twitter:title"]', meta.title);
    setMeta('meta[name="twitter:description"]', meta.description);

    const canonicalUrl = `${window.location.origin}${meta.canonicalPath}`;
    const imageUrl = `${window.location.origin}/og-image.png`;
    setMeta('meta[property="og:url"]', canonicalUrl);
    setMeta('meta[property="og:image"]', imageUrl);
    setMeta('meta[name="twitter:image"]', imageUrl);
    const canonicalLink = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonicalLink) canonicalLink.setAttribute('href', canonicalUrl);

    const existingDynamic = document.getElementById('dynamic-jsonld');
    if (meta.jsonLd) {
      const script = existingDynamic || document.createElement('script');
      script.id = 'dynamic-jsonld';
      script.setAttribute('type', 'application/ld+json');
      script.textContent = JSON.stringify(meta.jsonLd);
      if (!existingDynamic) document.head.appendChild(script);
    } else if (existingDynamic) {
      existingDynamic.remove();
    }
  }, [activeTab, selectedCardId, legalPage, accountSection, cardPageContext, isNotFound, user, loading, passwordRecoveryMode]);

  const handleOpenCard = (cardId: string) => {
    const nextPath = `/cards/${encodeURIComponent(cardId)}`;
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) !== nextPath) {
      window.history.pushState({ cardId }, '', nextPath);
      setPathname(nextPath);
      setSearch('');
    }
    setIsLanding(false);
    setAuthRoute(null);
    setPopupSignal(null);
    setAccountSection(null);
    setSelectedCardId(cardId);
  };

  const handleCloseCard = () => {
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) !== '/cards') {
      window.history.pushState({}, '', '/cards');
      setPathname('/cards');
      setSearch('');
    }
    setIsLanding(false);
    setAuthRoute(null);
    setSelectedCardId(null);
    setCardPageContext(null);
    setPopupSignal(null);
  };

  // Returning directly to Banking Assistant from another tab starts a fresh chat,
  // while keeping previous conversations in the left history sidebar.
  const handleSelectTab = (nextTab: ActiveTab) => {
    const nextPath = `/${nextTab}`;
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) !== nextPath) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
      setSearch('');
    }
    if (nextTab === 'chat' && activeTab !== 'chat' && !isNotFound && !legalPage && !accountSection && !isLanding) {
      setNewChatOnReturnNonce((n) => n + 1);
    }
    setIsLanding(false);
    setAuthRoute(null);
    setLegalPage(null);
    setAccountSection(null);
    setSelectedCardId(null);
    setCardPageContext(null);
    setPopupSignal(null);
    setActiveTab(nextTab);
  };

  const handleOpenAccount = (section: AccountSection) => {
    const nextPath = `/account/${section}`;
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) !== nextPath) {
      window.history.pushState({ accountSection: section }, '', nextPath);
      setPathname(nextPath);
      setSearch('');
    }
    setIsLanding(false);
    setAuthRoute(null);
    setLegalPage(null);
    setSelectedCardId(null);
    setCardPageContext(null);
    setPopupSignal(null);
    setAccountSection(section);
  };

  const handleOpenLegal = (section: LegalSection) => {
    const nextPath = `/${section}`;
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) !== nextPath) {
      window.history.pushState({ legalPage: section }, '', nextPath);
      setPathname(nextPath);
      setSearch('');
    }
    setIsLanding(false);
    setAuthRoute(null);
    setAccountSection(null);
    setLegalPage(section);
    setSelectedCardId(null);
    setPopupSignal(null);
  };

  const handleOpenAuth = useCallback(
    (mode: 'login' | 'signup', redirectTo?: string) => {
      const safeDest = sanitizeRedirectPath(redirectTo, '/chat');
      const target = safeDest === '/chat' ? `/${mode}` : `/${mode}?redirect=${encodeURIComponent(safeDest)}`;
      navigateToPath(target);
    },
    [navigateToPath]
  );

  // Following up from Card Explorer or Loan Calculator appends to the current active chat
  // so previous questions and answers remain visible in that conversation.
  const enqueuePromptToChat = (question: string) => {
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) !== '/chat') {
      window.history.pushState({}, '', '/chat');
      setPathname('/chat');
      setSearch('');
    }
    setIsLanding(false);
    setAuthRoute(null);
    setAccountSection(null);
    setSelectedCardId(null);
    setCardPageContext(null);
    setPopupSignal(null);
    setQueuedPrompt({ id: Date.now() + Math.random(), text: question });
    setActiveTab('chat');
  };

  const handleOpenFloatingAiForCard = (initialPrompt?: string) => {
    setPopupSignal({ nonce: Date.now() + Math.random(), prompt: initialPrompt });
  };

  const handleConsumeQueuedPrompt = useCallback((promptId: number) => {
    setQueuedPrompt((prev) => (prev && prev.id === promptId ? null : prev));
  }, []);

  // Publicly accessible legal routes (Privacy Policy, Cookie Disclosure, Terms, Disclaimers)
  if (legalPage) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col">
        {user && (
          <Navbar
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            onOpenAccount={handleOpenAccount}
          />
        )}
        <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
          <ErrorBoundary resetKey={legalPage}>
            <Suspense fallback={<RouteFallback />}>
              <LegalPage
                section={legalPage}
                onSelectSection={handleOpenLegal}
                onBack={() => navigateToPath(user ? '/chat' : '/')}
              />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    );
  }

  if (!AUTH_PAUSED_FOR_TESTING && passwordRecoveryMode) {
    return (
      <ErrorBoundary resetKey="recovery">
        <Suspense fallback={<RouteFallback />}>
          <AuthPages initialMode="update_password" onOpenLegal={handleOpenLegal} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // Public landing page at /
  if (isLanding) {
    return (
      <ErrorBoundary resetKey="landing">
        <Suspense fallback={<RouteFallback />}>
          <LandingPage
            isAuthenticated={Boolean(user)}
            onNavigateApp={(target) => navigateToPath(target)}
            onOpenAuth={handleOpenAuth}
            onOpenLegal={handleOpenLegal}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (!AUTH_PAUSED_FOR_TESTING) {
    if (loading) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center text-slate-600 dark:text-slate-300 space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-sky-500" />
          <p className="text-xs font-medium">Restoring your BankIQ session...</p>
        </div>
      );
    }

    if (!user || authRoute) {
      const intendedDestination = authRoute
        ? sanitizeRedirectPath(new URLSearchParams(search).get('redirect'), '/chat')
        : sanitizeRedirectPath(`${pathname}${search}`, '/chat');
      return (
        <ErrorBoundary resetKey={`auth-${authRoute || 'gate'}`}>
          <Suspense fallback={<RouteFallback />}>
            <AuthPages
              initialMode={authRoute || 'login'}
              redirectTo={intendedDestination}
              onBackToHome={() => navigateToPath('/')}
              onOpenLegal={handleOpenLegal}
            />
          </Suspense>
        </ErrorBoundary>
      );
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col selection:bg-sky-500 selection:text-white transition-colors duration-150">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-sky-600 focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        Skip to main content
      </a>
      <Navbar
        activeTab={accountSection || legalPage || isNotFound ? null : activeTab}
        onSelectTab={handleSelectTab}
        onOpenAccount={handleOpenAccount}
      />

      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="bg-amber-500/15 border-b border-amber-500/30 text-amber-800 dark:text-amber-200 px-4 py-2 text-xs font-medium flex items-center justify-center gap-2"
        >
          <WifiOff className="w-4 h-4 flex-shrink-0 text-amber-600 dark:text-amber-400" />
          <span>You are offline. Cached views and local Loan EMI calculations remain available; AI chat and sync will resume once connected.</span>
        </div>
      )}

      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <ErrorBoundary resetKey={`${pathname}|${activeTab}|${accountSection || ''}|${selectedCardId || ''}`}>
        {isNotFound ? (
          <div className="min-h-[65vh] flex flex-col items-center justify-center px-4 text-center">
            <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mb-4">
              <Compass className="w-7 h-7 text-sky-500 dark:text-sky-400" />
            </div>
            <p className="text-xs font-semibold uppercase tracking-widest text-sky-600 dark:text-sky-400 mb-1">
              404 · Page Not Found
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mb-2">
              This route does not exist
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mb-6">
              No BankIQ view matches <code className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-xs">{pathname}</code>. Return to the Banking Assistant or pick a tab above.
            </p>
            <button
              type="button"
              onClick={() => navigateToPath(user ? '/chat' : '/')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-sm font-semibold shadow-md shadow-sky-500/20 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to BankIQ Home
            </button>
          </div>
        ) : (
          <Suspense fallback={<RouteFallback />}>
            {/* Keep ChatAssistant mounted across tab switches & keyed by user.id for strict user isolation */}
            <div className={!accountSection && activeTab === 'chat' ? 'block animate-page-enter' : 'hidden'}>
              <ChatAssistant
                key={user?.id || 'guest'}
                isActive={!accountSection && activeTab === 'chat'}
                queuedPrompt={queuedPrompt}
                onConsumeQueuedPrompt={handleConsumeQueuedPrompt}
                newChatOnReturnNonce={newChatOnReturnNonce}
                onOpenLegal={handleOpenLegal}
                onOpenAccount={handleOpenAccount}
              />
            </div>
            {accountSection ? (
              <div key={`account-${accountSection}`} className="animate-page-enter">
                <AccountPages
                  section={accountSection}
                  onSelectSection={handleOpenAccount}
                  onBack={() => handleSelectTab('chat')}
                />
              </div>
            ) : (
              <>
                {activeTab === 'cards' && (
                  <div key={selectedCardId ? `card-${selectedCardId}` : 'cards-explorer'} className="animate-page-enter">
                    {selectedCardId ? (
                      <CardDetailPage
                        cardId={selectedCardId}
                        onSelectCardId={handleOpenCard}
                        onBack={handleCloseCard}
                        onAskCardAi={handleOpenFloatingAiForCard}
                        onContextUpdate={(ctx) => setCardPageContext(ctx)}
                      />
                    ) : (
                      <CardExplorer
                        onAskAboutCard={enqueuePromptToChat}
                        onSelectCard={handleOpenCard}
                      />
                    )}
                  </div>
                )}
                {activeTab === 'loans' && (
                  <div key="loans" className="animate-page-enter">
                    <LoanCalculator onAskAboutLoan={enqueuePromptToChat} />
                  </div>
                )}
                {activeTab === 'documents' && (
                  <div key="documents" className="animate-page-enter">
                    <DocumentAnalyzer />
                  </div>
                )}
              </>
            )}
          </Suspense>
        )}
        </ErrorBoundary>
      </main>

      {(activeTab !== 'chat' || isNotFound) && !accountSection && (
        <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-4 px-4 text-center text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
          <div className="flex flex-wrap items-center justify-center gap-3 font-medium">
            <button
              type="button"
              onClick={() => handleOpenAccount('privacy')}
              className="hover:text-sky-600 dark:hover:text-sky-400 underline underline-offset-2 cursor-pointer"
            >
              {t.account.nav.privacy}
            </button>
          </div>
          <p>{t.common.footerDisclaimer}</p>
        </footer>
      )}

      {!isNotFound && !accountSection && activeTab === 'cards' && selectedCardId && (
        <Suspense fallback={null}>
          <FloatingAskBankIQ
            pageContext={
              cardPageContext || {
                view: 'card_detail',
                summary: 'Loading 360° card profile.',
              }
            }
            openSignal={popupSignal}
          />
        </Suspense>
      )}
    </div>
  );
}

export function App() {
  return (
    <AppearanceProvider>
      <AuthProvider>
        <AccountProvider>
          <AuthenticatedApp />
        </AccountProvider>
      </AuthProvider>
    </AppearanceProvider>
  );
}

export default App;
