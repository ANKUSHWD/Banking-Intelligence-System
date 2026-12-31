import React, { useEffect, useRef, useState } from "react";
import "./landing.css";

export interface LandingPageProps {
  isAuthenticated: boolean;
  onNavigateApp: (path: string) => void;
  onOpenAuth: (mode: "login" | "signup", redirectTo?: string) => void;
  onOpenLegal: (section: "privacy" | "terms") => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  isAuthenticated,
  onNavigateApp,
  onOpenAuth,
  onOpenLegal,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const heroInputRef = useRef<HTMLInputElement>(null);
  const [activeModal, setActiveModal] = useState<"about" | "contact" | null>(null);

  const handleGetStarted = () => {
    if (isAuthenticated) {
      onNavigateApp("/chat");
    } else {
      onOpenAuth("signup", "/chat");
    }
  };

  const handleLogin = () => {
    if (isAuthenticated) {
      onNavigateApp("/chat");
    } else {
      onOpenAuth("login", "/chat");
    }
  };

  const handleHeroSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = (heroInputRef.current?.value || "").trim();
    onNavigateApp(query ? `/chat?q=${encodeURIComponent(query)}` : "/chat");
  };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const cleanups: Array<() => void> = [];
    const listen = (
      el: EventTarget | null | undefined,
      event: string,
      handler: EventListenerOrEventListenerObject
    ) => {
      if (!el) return;
      el.addEventListener(event, handler);
      cleanups.push(() => el.removeEventListener(event, handler));
    };

    // 1. Mobile nav
    const mobileMenuBtn = root.querySelector<HTMLButtonElement>("#mobileMenuBtn");
    const mobileNav = root.querySelector<HTMLDivElement>("#mobileNav");
    listen(mobileMenuBtn, "click", () => {
      if (!mobileMenuBtn || !mobileNav) return;
      const expanded = mobileMenuBtn.getAttribute("aria-expanded") === "true";
      mobileMenuBtn.setAttribute("aria-expanded", String(!expanded));
      mobileNav.hidden = expanded;
    });

    mobileNav?.querySelectorAll("a, button").forEach((el) => {
      listen(el, "click", () => {
        if (mobileNav) mobileNav.hidden = true;
        mobileMenuBtn?.setAttribute("aria-expanded", "false");
      });
    });

    // 2. Top Full-Card Seamless Infinite Loop Slider
    const topShell = root.querySelector<HTMLElement>("#topSliderShell");
    const topTrack = root.querySelector<HTMLElement>("#topSliderTrack");
    const topPanels = Array.from(root.querySelectorAll<HTMLElement>(".top-slide-panel:not([data-slider-clone])"));
    const topDots = Array.from(root.querySelectorAll<HTMLButtonElement>(".top-slide-dot"));
    const topPrev = root.querySelector<HTMLButtonElement>("#topSliderPrev");
    const topNext = root.querySelector<HTMLButtonElement>("#topSliderNext");

    const topCount = topPanels.length;
    let trackPos = topCount > 1 ? 1 : 0;
    let topAutoTimer: number | null = null;
    const clones: HTMLElement[] = [];

    if (topTrack && topCount > 1) {
      const firstClone = topPanels[0].cloneNode(true) as HTMLElement;
      const lastClone = topPanels[topCount - 1].cloneNode(true) as HTMLElement;
      [firstClone, lastClone].forEach((clone) => {
        clone.setAttribute("aria-hidden", "true");
        clone.setAttribute("data-slider-clone", "true");
        clone.querySelectorAll("button, a").forEach((el) => el.setAttribute("tabindex", "-1"));
      });
      topTrack.insertBefore(lastClone, topPanels[0]);
      topTrack.appendChild(firstClone);
      clones.push(firstClone, lastClone);
    }

    function setTrackTransform(pos: number, animate: boolean) {
      if (!topTrack) return;
      if (!animate) {
        topTrack.style.transition = "none";
        topTrack.style.transform = `translateX(-${pos * 100}%)`;
        void topTrack.offsetWidth;
        topTrack.style.transition = "";
      } else {
        topTrack.style.transform = `translateX(-${pos * 100}%)`;
      }
    }

    function snapIfOnClone() {
      if (topCount <= 1) return;
      if (trackPos === 0) {
        trackPos = topCount;
        setTrackTransform(trackPos, false);
      } else if (trackPos === topCount + 1) {
        trackPos = 1;
        setTrackTransform(trackPos, false);
      }
    }

    function currentLogicalIndex() {
      if (topCount <= 1) return 0;
      return (trackPos - 1 + topCount) % topCount;
    }

    function renderTopSlider(logicalNext: number, animate = true) {
      if (!topCount) return;
      snapIfOnClone();
      if (topCount === 1) {
        setTrackTransform(0, false);
        return;
      }
      if (logicalNext >= topCount) {
        trackPos = topCount + 1;
      } else if (logicalNext < 0) {
        trackPos = 0;
      } else {
        trackPos = logicalNext + 1;
      }
      setTrackTransform(trackPos, animate);
      const activeDot = currentLogicalIndex();
      topDots.forEach((dot, i) => dot.classList.toggle("is-active", i === activeDot));
    }

    listen(topTrack, "transitionend", (e) => {
      if ((e as TransitionEvent).propertyName === "transform") {
        snapIfOnClone();
      }
    });

    function stopTopAutoSlide() {
      if (topAutoTimer !== null) {
        window.clearInterval(topAutoTimer);
        topAutoTimer = null;
      }
    }

    function startTopAutoSlide() {
      stopTopAutoSlide();
      topAutoTimer = window.setInterval(() => renderTopSlider(currentLogicalIndex() + 1), 3000);
    }

    listen(topPrev, "click", () => {
      renderTopSlider(currentLogicalIndex() - 1);
      startTopAutoSlide();
    });

    listen(topNext, "click", () => {
      renderTopSlider(currentLogicalIndex() + 1);
      startTopAutoSlide();
    });

    topDots.forEach((dot) => {
      listen(dot, "click", () => {
        renderTopSlider(Number(dot.dataset.slide || 0));
        startTopAutoSlide();
      });
    });

    listen(topShell, "mousemove", (e) => {
      if (!topShell) return;
      const rect = topShell.getBoundingClientRect();
      const ratio = ((e as MouseEvent).clientX - rect.left) / rect.width;
      topShell.classList.toggle("show-left", ratio <= 0.42);
      topShell.classList.toggle("show-right", ratio >= 0.58);
    });

    listen(topShell, "mouseenter", stopTopAutoSlide);
    listen(topShell, "mouseleave", () => {
      topShell?.classList.remove("show-left", "show-right");
      startTopAutoSlide();
    });

    setTrackTransform(trackPos, false);
    topDots.forEach((dot, i) => dot.classList.toggle("is-active", i === 0));
    startTopAutoSlide();
    cleanups.push(stopTopAutoSlide);
    cleanups.push(() => clones.forEach((c) => c.remove()));

    // 3. Vertical Feature Chapters: Jump Navigation
    const chapters = Array.from(root.querySelectorAll<HTMLElement>(".feature-chapter"));
    root.querySelectorAll<HTMLElement>("[data-jump-feature]").forEach((el) => {
      listen(el, "click", (e) => {
        e.preventDefault();
        const idx = Number(el.getAttribute("data-jump-feature") || 0);
        const target = chapters[idx] || root.querySelector("#features");
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    // 3b. Verified Credit Card switcher
    const VERIFIED_CARDS: Record<
      string,
      { bank: string; reward: string; fee: string; waiver: string; forex: string; lounge: string }
    > = {
      regalia: {
        bank: "HDFC Bank • Regalia Gold",
        reward: "2.67% Reward",
        fee: "Rs. 2,500",
        waiver: "Rs. 4L Spend",
        forex: "2.0%",
        lounge: "3/Qtr + 6/Yr",
      },
      simplyclick: {
        bank: "SBI Card • SimplyCLICK",
        reward: "1.25% Reward",
        fee: "Rs. 499",
        waiver: "Rs. 1L Spend",
        forex: "3.5%",
        lounge: "None",
      },
      amazonpay: {
        bank: "ICICI Bank • Amazon Pay",
        reward: "5.0% Cashback",
        fee: "Rs. 0",
        waiver: "Lifetime Free",
        forex: "3.5%",
        lounge: "None",
      },
    };
    const cardBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("#cardSwitcher button"));
    const cardBankLabel = root.querySelector<HTMLElement>("#cardBankLabel");
    const cardRewardLabel = root.querySelector<HTMLElement>("#cardRewardLabel");
    const cardLiveMetrics = root.querySelector<HTMLElement>("#cardLiveMetrics");

    cardBtns.forEach((btn) => {
      listen(btn, "click", () => {
        const card = VERIFIED_CARDS[btn.getAttribute("data-card") || "regalia"];
        if (!card) return;
        cardBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
        if (cardBankLabel) cardBankLabel.textContent = card.bank;
        if (cardRewardLabel) cardRewardLabel.textContent = card.reward;
        if (cardLiveMetrics) {
          const vals = cardLiveMetrics.querySelectorAll("b");
          if (vals[0]) vals[0].textContent = card.fee;
          if (vals[1]) vals[1].textContent = card.waiver;
          if (vals[2]) vals[2].textContent = card.forex;
          if (vals[3]) vals[3].textContent = card.lounge;
        }
      });
    });

    // 4. Live Deterministic EMI Mini-Simulator
    let emiPrincipal = 3000000;
    const emiRateAnnual = 8.75;
    const emiTenureSlider = root.querySelector<HTMLInputElement>("#emiTenureSlider");
    const emiPresetBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("#loanPresets button"));
    const emiPrincipalDisplay = root.querySelector<HTMLElement>("#emiPrincipalDisplay");
    const emiTenureDisplay = root.querySelector<HTMLElement>("#emiTenureDisplay");
    const emiMonthlyDisplay = root.querySelector<HTMLElement>("#emiMonthlyDisplay");
    const emiInterestDisplay = root.querySelector<HTMLElement>("#emiInterestDisplay");
    const emiRatioBar = root.querySelector<HTMLElement>("#emiRatioBar");

    const formatInr = (n: number) => "Rs. " + Math.round(n).toLocaleString("en-IN");

    function updateEmiPreview() {
      const years = Number(emiTenureSlider?.value || 20);
      const months = years * 12;
      const r = emiRateAnnual / 12 / 100;
      const factor = Math.pow(1 + r, months);
      const emi = (emiPrincipal * r * factor) / (factor - 1);
      const totalPay = emi * months;
      const totalInterest = totalPay - emiPrincipal;
      const principalShare = Math.round((emiPrincipal / totalPay) * 100);

      if (emiPrincipalDisplay) emiPrincipalDisplay.textContent = formatInr(emiPrincipal);
      if (emiTenureDisplay) emiTenureDisplay.textContent = `${years} Years`;
      if (emiMonthlyDisplay) emiMonthlyDisplay.textContent = formatInr(emi);
      if (emiInterestDisplay) emiInterestDisplay.textContent = formatInr(totalInterest);
      if (emiRatioBar) emiRatioBar.style.width = `${principalShare}%`;
    }

    emiPresetBtns.forEach((btn) => {
      listen(btn, "click", () => {
        emiPrincipal = Number(btn.getAttribute("data-principal") || 3000000);
        emiPresetBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
        updateEmiPreview();
      });
    });
    listen(emiTenureSlider, "input", updateEmiPreview);
    updateEmiPreview();

    // 5. Document Analyzer Upload vs Chunk toggle
    const docModeBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("#docModeTabs button"));
    const docTabUpload = root.querySelector<HTMLElement>("#docTabUpload");
    const docTabChunk = root.querySelector<HTMLElement>("#docTabChunk");
    docModeBtns.forEach((btn) => {
      listen(btn, "click", () => {
        const mode = btn.getAttribute("data-doc-tab");
        docModeBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
        if (docTabUpload) docTabUpload.hidden = mode !== "upload";
        if (docTabChunk) docTabChunk.hidden = mode !== "chunk";
      });
    });

    // 6. FAQ Accordion
    const faqTriggers = Array.from(root.querySelectorAll<HTMLButtonElement>(".faq-trigger"));
    faqTriggers.forEach((btn) => {
      listen(btn, "click", () => {
        const isExpanded = btn.getAttribute("aria-expanded") === "true";
        btn.setAttribute("aria-expanded", String(!isExpanded));
        const body = btn.nextElementSibling as HTMLElement | null;
        if (body) body.hidden = isExpanded;
      });
    });

    // 7. About / Contact Info Modal (React state + Escape key)
    root.querySelectorAll<HTMLElement>("[data-modal]").forEach((btn) => {
      listen(btn, "click", () => {
        const key = btn.getAttribute("data-modal");
        if (key === "about" || key === "contact") setActiveModal(key);
      });
    });
    listen(window, "keydown", (e) => {
      if ((e as KeyboardEvent).key === "Escape") setActiveModal(null);
    });

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, []);

  return (
    <div ref={rootRef} className="bankiq-landing">
      {/* Top Navigation */}
          <header className="site-header" id="top">
            <div className="container nav-inner">
              <a href="#top" className="brand" aria-label="BankIQ Home">
                <span className="brand-mark" aria-hidden="true">
                  <svg viewBox="0 0 32 32" fill="none">
                    <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="8.5" fill="#000000" stroke="rgba(255,255,255,0.28)" strokeWidth="1.2" />
                    <path d="M7.5 13L16 8L24.5 13H7.5Z" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
                    <path d="M10.5 13V21M14.2 13V21M17.8 13V21M21.5 13V21" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
                    <path d="M7 22.5H25" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </span>
                <span className="brand-text">Bank<span>IQ</span></span>
              </a>
      
              <nav className="nav-links" aria-label="Primary">
                <a href="#features">Features</a>
                <a href="#how-it-works">How It Works</a>
                <a href="#faq">FAQ</a>
                <button type="button" className="nav-btn-link" data-modal="about">About</button>
                <button type="button" className="nav-btn-link" data-modal="contact">Contact</button>
              </nav>
      
              <div className="nav-actions">
                <button type="button" className="btn btn-outline btn-sm" onClick={handleLogin}>
                  {isAuthenticated ? "Open App" : "Log in"}
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleGetStarted}>
                  {isAuthenticated ? "Dashboard" : "Get Started"}
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button type="button" className="mobile-menu-btn" id="mobileMenuBtn" aria-label="Open menu" aria-expanded="false">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
            </div>
      
            {/* Mobile Menu */}
            <div className="mobile-nav" id="mobileNav" hidden>
              <a href="#features">Features</a>
              <a href="#how-it-works">How It Works</a>
              <a href="#faq">FAQ</a>
              <button type="button" className="mobile-nav-link" data-modal="about">About</button>
              <button type="button" className="mobile-nav-link" data-modal="contact">Contact</button>
              <div className="mobile-nav-actions">
                <button type="button" className="btn btn-outline" onClick={handleLogin}>
                  {isAuthenticated ? "Open App" : "Log in"}
                </button>
                <button type="button" className="btn btn-primary" onClick={handleGetStarted}>
                  {isAuthenticated ? "Dashboard" : "Get Started"}
                </button>
              </div>
            </div>
          </header>
      
          <main>
            {/* 1. FIRST PAGE: HERO WITH SLIDING TOP FEATURE SCREEN */}
            <section className="hero-section">
              <div className="hero-bg-glow" aria-hidden="true"></div>
              <div className="container hero-container">
                {/* Full-Card Looping Spotlight Banner (Zero Emojis) */}
                <div className="top-slider-shell" id="topSliderShell" aria-label="BankIQ Feature Spotlight">
                  <div className="top-slider-viewport" id="topSliderViewport">
                    <div className="top-slider-track" id="topSliderTrack">
                      {/* Slide 1: AI Assistant */}
                      <div className="top-slide-panel slide-theme-ai" data-slide="0">
                        <div className="slide-panel-content">
                          <h2>AI Assistant</h2>
                          <p>Ask questions about credit cards, loans, interest rates, rewards, fees, banking policies and RBI guidelines.</p>
                          <div className="slide-actions">
                            <button type="button" className="btn btn-slide-cta" onClick={() => onNavigateApp("/chat")}>
                              Explore AI Assistant
                              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </button>
                          </div>
                        </div>
                        <div className="slide-panel-visual" aria-hidden="true">
                          <div className="spot-workspace">
                            <div className="sw-topbar">
                              <div className="sw-brand">
                                <span className="sw-dots"><i></i><i></i><i></i></span>
                                <span className="sw-logo">
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                                    <path d="M4 10L12 5l8 5H4z" strokeLinejoin="round" />
                                    <path d="M7 10v7M10.5 10v7M13.5 10v7M17 10v7M4 19h16" strokeLinecap="round" />
                                  </svg>
                                </span>
                                <span className="sw-title">
                                  <strong>Bank<b>IQ</b></strong>
                                  <small>Indian Banking Intelligence Platform</small>
                                </span>
                              </div>
                              <span className="sw-user"><i>U</i>User</span>
                            </div>
                            <div className="sw-body">
                              <div className="sw-heading">Ready to explore Indian banking?</div>
                              <div className="sw-input">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                                  <path d="M21.44 11.05l-8.49 8.49a5.5 5.5 0 0 1-7.78-7.78l8.49-8.49a3.5 3.5 0 0 1 4.95 4.95l-8.49 8.49a1.5 1.5 0 0 1-2.12-2.12l7.78-7.78" strokeLinecap="round" />
                                </svg>
                                <span>Ask anything</span>
                                <span className="sw-send">
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" strokeLinejoin="round" />
                                  </svg>
                                </span>
                              </div>
                              <div className="sw-prompts">
                                <div><span>Credit Card</span><p>Compare HDFC Regalia Gold vs SBI Cashback Card for &#8377;4L spend</p></div>
                                <div><span>RBI Rule</span><p>Can my bank charge a foreclosure fee on my floating-rate home loan?</p></div>
                                <div><span>EMI</span><p>&#8377;30 lakh home loan at 8.75% for 20 years &mdash; what is my EMI?</p></div>
                                <div><span>Rewards</span><p>How much is 25,000 HDFC Reward Points worth for flights?</p></div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
      
                      {/* Slide 2: Card Explorer */}
                      <div className="top-slide-panel slide-theme-cards" data-slide="1">
                        <div className="slide-panel-content">
                          <h2>Card Explorer</h2>
                          <p>Explore credit cards, joining fees, annual charges, cashback, reward points, and benefits from different banks in one place.</p>
                          <div className="slide-actions">
                            <button type="button" className="btn btn-slide-cta" onClick={() => onNavigateApp("/cards")}>
                              Explore Cards
                              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </button>
                          </div>
                        </div>
                        <div className="slide-panel-visual" aria-hidden="true">
                          <div className="spot-cards-stage">
                            <span className="spot-cards-badge">Rewards &amp; Benefits</span>
                            <div className="cards-stack-visual">
                              <div className="visual-card card-back-2"></div>
                              <div className="visual-card card-back-1"></div>
                              <div className="visual-card card-front">
                                <div className="vc-top">
                                  <span>BankIQ</span>
                                  <span className="vc-chip"></span>
                                </div>
                                <div className="vc-num">4321 &bull;&bull;&bull;&bull; &bull;&bull;&bull;&bull; 1234</div>
                                <div className="vc-meta">
                                  <span>Verified MITC</span>
                                  <strong>2.67% Reward</strong>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
      
                      {/* Slide 3: Loan Intelligence */}
                      <div className="top-slide-panel slide-theme-loans" data-slide="2">
                        <div className="slide-panel-content">
                          <h2>Loan Intelligence</h2>
                          <p>Explore and understand different loan options, including personal, home, education and vehicle loans. Learn about interest rates, repayment conditions, eligibility requirements and loan-related charges.</p>
                          <div className="slide-actions">
                            <button type="button" className="btn btn-slide-cta" onClick={() => onNavigateApp("/loans")}>
                              Explore Loan Intelligence
                              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </button>
                          </div>
                        </div>
                        <div className="slide-panel-visual" aria-hidden="true">
                          <div className="spot-loan-stage">
                            <span className="spot-loan-badge">Loan Eligibility</span>
                            <div className="loan-summary-card">
                              <span className="loan-tag">LOAN INTELLIGENCE</span>
                              <strong>Rs. 30,00,000</strong>
                              <div className="loan-rows">
                                <div><span>Interest Rate</span><b>8.75% p.a.</b></div>
                                <div><span>Tenure</span><b>20 Years</b></div>
                                <div><span>Monthly EMI</span><b>Rs. 26,511</b></div>
                              </div>
                              <div className="loan-bar"><span style={{ width: "62%" }}></span></div>
                            </div>
                          </div>
                        </div>
                      </div>
      
                      {/* Slide 4: Document Analyzer */}
                      <div className="top-slide-panel slide-theme-docs" data-slide="3">
                        <div className="slide-panel-content">
                          <h2>Document Analyzer</h2>
                          <p>Upload banking PDFs such as credit card, terms and conditions, loan documents and product brochures and get into information you can actually understand.</p>
                          <div className="slide-actions">
                            <button type="button" className="btn btn-slide-cta" onClick={() => onNavigateApp("/documents")}>
                              Explore Document Analyzer
                              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </button>
                          </div>
                        </div>
                        <div className="slide-panel-visual" aria-hidden="true">
                          <div className="spot-doc-card">
                            <div className="sd-head">
                              <span className="sd-title">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                                  <path d="M12 16V8m0 0l-3 3m3-3l3 3" strokeLinecap="round" strokeLinejoin="round" />
                                  <path d="M20 16.5A4.5 4.5 0 0 0 17.5 8h-1.1A6 6 0 1 0 5 14.5" strokeLinecap="round" />
                                </svg>
                                Upload &amp; Analyze Banking PDF
                              </span>
                              <span className="sd-pill">OCR + PDF</span>
                            </div>
                            <div className="sd-drop">
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" strokeLinejoin="round" />
                                <path d="M14 3v5h5M9 13h6M9 17h4" strokeLinecap="round" />
                              </svg>
                              <strong>Drop official banking PDF here or browse</strong>
                              <span>Digital &amp; scanned PDFs up to 25MB</span>
                            </div>
                            <div className="sd-fields">
                              <div><small>Bank Name</small><b>HDFC Bank</b></div>
                              <div><small>Product / Circular</small><b>Regalia Gold Credit Card</b></div>
                              <div><small>Document Type</small><b>MITC &amp; Terms</b></div>
                              <div><small>Effective Date</small><b>01-04-2024</b></div>
                            </div>
                            <div className="sd-btn">Analyze &amp; Index Document</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
      
                  {/* Hover-Reveal Left & Right Circular Arrows */}
                  <button type="button" className="top-side-arrow top-side-prev" id="topSliderPrev" aria-label="Previous feature slide">
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                      <path d="M12.5 5l-5 5 5 5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button type="button" className="top-side-arrow top-side-next" id="topSliderNext" aria-label="Next feature slide">
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                      <path d="M7.5 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
      
                  {/* Bottom-Center 4 Thick White Dots */}
                  <div className="top-slide-dots" role="tablist" aria-label="Feature slides">
                    <button type="button" className="top-slide-dot is-active" data-slide="0" aria-label="AI Assistant"></button>
                    <button type="button" className="top-slide-dot" data-slide="1" aria-label="Credit Cards"></button>
                    <button type="button" className="top-slide-dot" data-slide="2" aria-label="Loan Intelligence"></button>
                    <button type="button" className="top-slide-dot" data-slide="3" aria-label="Document Analyzer"></button>
                  </div>
                </div>
      
                {/* Hero Copy & CTAs */}
                <div className="hero-copy">
                  <h1>Explore Indian credit cards, debit cards, loans and banking rules by BankIQ.</h1>
                  <div className="hero-cta-row">
                    <button type="button" className="btn btn-primary btn-lg" onClick={handleGetStarted}>
                      Get Started
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <a
                      href="/cards"
                      className="btn btn-outline btn-lg"
                      onClick={(e) => {
                        e.preventDefault();
                        onNavigateApp("/cards");
                      }}
                    >
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
                        <path d="M2.5 8.5h15" />
                      </svg>
                      Explore Cards
                    </a>
                  </div>
                </div>
      
                {/* Hero Question Bar */}
                <form className="hero-search-bar" id="heroSearchForm" onSubmit={handleHeroSearchSubmit}>
                  <span className="search-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="11" cy="11" r="7" />
                      <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
                    </svg>
                  </span>
                  <input
                    ref={heroInputRef}
                    type="text"
                    id="heroSearchInput"
                    placeholder="Ask about credit cards, loans or banking rules..."
                    aria-label="Ask about credit cards, loans or banking rules"
                  />
                  <button type="submit" className="search-submit-btn" aria-label="Ask BankIQ AI">
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </form>
                <div className="hero-search-feedback" id="heroSearchFeedback" hidden></div>
      
                {/* Center 3D Bank Hub Stage */}
                <div className="hero-stage" aria-label="BankIQ Core Capabilities">
                  {/* Multi-Ring Atomic Orbital Wire Frame Passing Through All 4 Feature Pills */}
                  <svg className="stage-wire-loop" viewBox="0 0 780 390" fill="none" aria-hidden="true">
                    <defs>
                      <linearGradient id="wireGrad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#ff8fa3" stopOpacity="0.85" />
                        <stop offset="50%" stopColor="#ffffff" stopOpacity="0.9" />
                        <stop offset="100%" stopColor="#800020" stopOpacity="0.85" />
                      </linearGradient>
                      <linearGradient id="wireGradCrimson" x1="1" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#ffccd8" stopOpacity="0.75" />
                        <stop offset="50%" stopColor="#b31b3f" stopOpacity="0.9" />
                        <stop offset="100%" stopColor="#ffffff" stopOpacity="0.65" />
                      </linearGradient>
                      <radialGradient id="wireNode" cx="35%" cy="30%" r="70%">
                        <stop offset="0%" stopColor="#ffffff" />
                        <stop offset="50%" stopColor="#ff8fa3" />
                        <stop offset="100%" stopColor="#800020" />
                      </radialGradient>
                    </defs>
      
                    {/* Primary Double-Wire Loop Passing Through All 4 Feature Pills */}
                    <ellipse cx="390" cy="195" rx="288" ry="136" stroke="rgba(255, 204, 216, 0.34)" strokeWidth="1.35" />
                    <ellipse cx="390" cy="195" rx="294" ry="140" stroke="rgba(255, 143, 163, 0.2)" strokeWidth="0.9" />
                    <ellipse className="wire-pulse" cx="390" cy="195" rx="288" ry="136" stroke="url(#wireGrad)" strokeWidth="2" strokeDasharray="18 32" strokeLinecap="round" />
      
                    {/* Tilted Orbital Wire Pair 1 (-26 deg) */}
                    <g transform="rotate(-26 390 195)">
                      <ellipse cx="390" cy="195" rx="300" ry="102" stroke="rgba(255, 143, 163, 0.36)" strokeWidth="1.2" />
                      <ellipse cx="390" cy="195" rx="306" ry="106" stroke="rgba(255, 255, 255, 0.16)" strokeWidth="0.85" />
                      <ellipse className="wire-pulse-rev" cx="390" cy="195" rx="300" ry="102" stroke="url(#wireGradCrimson)" strokeWidth="1.8" strokeDasharray="14 36" strokeLinecap="round" />
                    </g>
      
                    {/* Tilted Orbital Wire Pair 2 (+26 deg) */}
                    <g transform="rotate(26 390 195)">
                      <ellipse cx="390" cy="195" rx="300" ry="102" stroke="rgba(255, 204, 216, 0.34)" strokeWidth="1.2" />
                      <ellipse cx="390" cy="195" rx="306" ry="106" stroke="rgba(179, 27, 63, 0.28)" strokeWidth="0.85" />
                      <ellipse className="wire-pulse" cx="390" cy="195" rx="300" ry="102" stroke="url(#wireGrad)" strokeWidth="1.8" strokeDasharray="16 34" strokeLinecap="round" />
                    </g>
      
                    {/* Feature Anchor Nodes + Side Orbital Nodes */}
                    <circle cx="172.6" cy="105.8" r="5" fill="url(#wireNode)" />
                    <circle cx="607.4" cy="105.8" r="5" fill="url(#wireNode)" />
                    <circle cx="172.6" cy="284.2" r="5" fill="url(#wireNode)" />
                    <circle cx="607.4" cy="284.2" r="5" fill="url(#wireNode)" />
                    <circle cx="102" cy="195" r="5.5" fill="url(#wireNode)" />
                    <circle cx="678" cy="195" r="5.5" fill="url(#wireNode)" />
                  </svg>
      
                  <button type="button" className="stage-pill pill-tl" data-jump-feature="1">
                    <span className="pill-icon">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3z" />
                      </svg>
                    </span>
                    <span>Get assisted by AI</span>
                  </button>
      
                  <button type="button" className="stage-pill pill-tr" data-jump-feature="3">
                    <span className="pill-icon">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M19 5L5 19" strokeLinecap="round" />
                        <circle cx="7.5" cy="7.5" r="2" />
                        <circle cx="16.5" cy="16.5" r="2" />
                      </svg>
                    </span>
                    <span>Check loan eligibility</span>
                  </button>
      
                  <button type="button" className="stage-pill pill-bl" data-jump-feature="4">
                    <span className="pill-icon">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" />
                        <path d="M14 3v5h5M9 13h6M9 17h4" strokeLinecap="round" />
                      </svg>
                    </span>
                    <span>Analyze documents</span>
                  </button>
      
                  <button type="button" className="stage-pill pill-br" data-jump-feature="2">
                    <span className="pill-icon">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
                        <path d="M2.5 10h19" />
                      </svg>
                    </span>
                    <span>Explore cards</span>
                  </button>
      
                  {/* Transparent 3D Architectural Bank Temple (No Black Box Background) */}
                  <div className="bank-pedestal" aria-hidden="true">
                    <svg viewBox="0 0 420 270" fill="none" className="bank-svg">
                      <defs>
                        <linearGradient id="pedestalRim" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#2b000b" />
                          <stop offset="28%" stopColor="#800020" />
                          <stop offset="50%" stopColor="#ffccd8" />
                          <stop offset="72%" stopColor="#800020" />
                          <stop offset="100%" stopColor="#1a0006" />
                        </linearGradient>
                        <linearGradient id="pedestalTop" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0%" stopColor="#4d0013" />
                          <stop offset="55%" stopColor="#1c0007" />
                          <stop offset="100%" stopColor="#090002" />
                        </linearGradient>
                        <linearGradient id="columnCyl" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#ffffff" />
                          <stop offset="22%" stopColor="#f3c6d0" />
                          <stop offset="58%" stopColor="#800020" />
                          <stop offset="88%" stopColor="#2b000b" />
                          <stop offset="100%" stopColor="#5e0018" />
                        </linearGradient>
                        <linearGradient id="frontWall" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#5e0018" />
                          <stop offset="100%" stopColor="#160005" />
                        </linearGradient>
                        <linearGradient id="sideDepth" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0%" stopColor="#260009" />
                          <stop offset="100%" stopColor="#080002" />
                        </linearGradient>
                        <linearGradient id="roofFront" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0%" stopColor="#990026" />
                          <stop offset="55%" stopColor="#590016" />
                          <stop offset="100%" stopColor="#240009" />
                        </linearGradient>
                        <radialGradient id="orbGrad" cx="35%" cy="30%" r="70%">
                          <stop offset="0%" stopColor="#ffffff" />
                          <stop offset="45%" stopColor="#c9184a" />
                          <stop offset="100%" stopColor="#2b000b" />
                        </radialGradient>
                      </defs>
      
                      {/* 3D Pedestal Tier 1 (Bottom Beveled Disc) */}
                      <path d="M58 210v10c0 16 68 29 152 29s152-13 152-29v-10H58z" fill="#120004" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
                      <ellipse cx="210" cy="210" rx="152" ry="28" fill="url(#pedestalRim)" />
                      <ellipse cx="210" cy="208" rx="146" ry="25" fill="url(#pedestalTop)" />
      
                      {/* 3D Pedestal Tier 2 (Upper Glowing Platform) */}
                      <path d="M84 195v9c0 12 56 22 126 22s126-10 126-22v-9H84z" fill="#240008" />
                      <ellipse cx="210" cy="195" rx="126" ry="21" fill="url(#pedestalTop)" stroke="#ff8fa3" strokeWidth="1.6" />
                      <ellipse cx="210" cy="195" rx="115" ry="17" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="0.9" />
      
                      {/* 3D Stepped Base (Front + Right Extrusion) */}
                      <polygon points="104,185 304,185 316,177 116,177" fill="#3b000f" />
                      <rect x="104" y="185" width="200" height="11" rx="2" fill="url(#frontWall)" stroke="rgba(255,255,255,0.2)" strokeWidth="0.8" />
                      <polygon points="304,185 316,177 316,188 304,196" fill="url(#sideDepth)" />
      
                      <polygon points="116,173 292,173 304,166 128,166" fill="#4d0013" />
                      <rect x="116" y="173" width="176" height="12" rx="2" fill="url(#frontWall)" stroke="rgba(255,255,255,0.22)" strokeWidth="0.8" />
                      <polygon points="292,173 304,166 304,177 292,185" fill="url(#sideDepth)" />
      
                      {/* Recessed Temple Interior & 3D Side Wall */}
                      <rect x="128" y="96" width="152" height="77" fill="#0d0003" />
                      <polygon points="280,96 296,88 296,166 280,173" fill="url(#sideDepth)" stroke="rgba(255,255,255,0.14)" strokeWidth="0.8" />
      
                      {/* 4 Cylindrical 3D Fluted Columns */}
                      <rect x="132" y="97" width="20" height="5" rx="1.5" fill="#d9a1af" />
                      <rect x="134" y="102" width="16" height="66" fill="url(#columnCyl)" />
                      <rect x="132" y="168" width="20" height="5" rx="1.5" fill="#5e0018" />
      
                      <rect x="168" y="97" width="20" height="5" rx="1.5" fill="#d9a1af" />
                      <rect x="170" y="102" width="16" height="66" fill="url(#columnCyl)" />
                      <rect x="168" y="168" width="20" height="5" rx="1.5" fill="#5e0018" />
      
                      <rect x="220" y="97" width="20" height="5" rx="1.5" fill="#d9a1af" />
                      <rect x="222" y="102" width="16" height="66" fill="url(#columnCyl)" />
                      <rect x="220" y="168" width="20" height="5" rx="1.5" fill="#5e0018" />
      
                      <rect x="256" y="97" width="20" height="5" rx="1.5" fill="#d9a1af" />
                      <rect x="258" y="102" width="16" height="66" fill="url(#columnCyl)" />
                      <rect x="256" y="168" width="20" height="5" rx="1.5" fill="#5e0018" />
      
                      {/* 3D Architrave Beam */}
                      <rect x="114" y="84" width="180" height="13" rx="2" fill="url(#roofFront)" stroke="rgba(255,255,255,0.28)" strokeWidth="0.9" />
                      <polygon points="294,84 310,76 310,89 294,97" fill="url(#sideDepth)" />
      
                      {/* 3D Pediment Roof */}
                      <polygon points="204,26 222,19 322,76 304,84" fill="#2b000b" stroke="rgba(255,255,255,0.2)" strokeWidth="0.9" />
                      <polygon points="104,84 204,26 304,84" fill="url(#roofFront)" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
                      <polygon points="126,79 204,36 282,79" fill="#160005" stroke="rgba(255,255,255,0.2)" strokeWidth="0.9" />
      
                      {/* Roof Emblem (BankIQ Logo) */}
                      <rect x="193" y="50" width="22" height="22" rx="5.5" fill="#000000" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
                      <path d="M197.8 58.9L204 55.2L210.2 58.9H197.8Z" stroke="#ffffff" strokeWidth="1.15" strokeLinejoin="round" />
                      <path d="M199.9 58.9V65.1M202.6 58.9V65.1M205.4 58.9V65.1M208.1 58.9V65.1" stroke="#ffffff" strokeWidth="1.15" strokeLinecap="round" />
                      <path d="M197.5 66.2H210.5" stroke="#ffffff" strokeWidth="1.25" strokeLinecap="round" />
      
                      {/* Floating 3D Orbital Nodes */}
                      <circle cx="72" cy="112" r="5" fill="url(#orbGrad)" />
                      <circle cx="348" cy="108" r="5" fill="url(#orbGrad)" />
                      <circle cx="54" cy="176" r="4.5" fill="url(#orbGrad)" />
                      <circle cx="366" cy="176" r="4.5" fill="url(#orbGrad)" />
                    </svg>
                  </div>
                </div>
              </div>
            </section>
      
            {/* 2. VERTICAL FEATURE DEEP-DIVE SECTION */}
            <section className="features-section" id="features">
              <div className="container">
                <div className="section-heading">
                  <h2>BankIQ &mdash; Explore, Compare, Understand and Make Smarter Financial Decisions.</h2>
                </div>
      
                <div className="feature-chapters">
                  {/* 1. Overview of BankIQ */}
                  <article className="feature-chapter" id="feature-overview" data-chapter="0" data-num="01">
                    <div className="feature-chapter-body">
                      <span className="page-counter">01 &bull; Overview of BankIQ</span>
                      <h3>Indian Banking Intelligence Platform</h3>
                      <p className="feature-lead">
                        BankIQ is an AI-powered Indian Banking Intelligence Platform designed to make banking information easier to discover, understand and use. It helps individuals explore banking products, understand financial terminology, compare available options and find answers to their banking-related questions without having to navigate countless websites and lengthy documents.
                      </p>
                      <p className="feature-desc">
                        From credit cards and loans to banking policies, financial documents, rewards and eligibility requirements, BankIQ aims to turn complicated banking information into understandable insights. Instead of spending hours searching through different sources, users can explore relevant information through an intelligent and convenient platform.
                      </p>
                      <p className="feature-desc">
                        BankIQ is designed to make banking information more transparent by connecting answers with relevant supporting information and sources wherever available.
                      </p>
                      <p className="feature-lead">
                        Your bank offers the products. BankIQ helps you understand them.
                      </p>
                    </div>
      
                    <div className="feature-chapter-visual">
                      <div className="overview-phone-frame">
                        <div className="phone-screen">
                          {/* 5 Rose Loading Tiles with Each Item Directly Inside Its Own Tile */}
                          <div className="phone-rose-tiles">
                            <div className="rose-tile rt-1 phone-tile-head">
                              <div className="phone-brand">BankIQ</div>
                            </div>
                            <button type="button" className="rose-tile rt-2 phone-menu-item" data-jump-feature="1">
                              <span className="pm-dot dot-sky" aria-hidden="true"></span>
                              <span>AI Assistant</span>
                            </button>
                            <button type="button" className="rose-tile rt-3 phone-menu-item" data-jump-feature="2">
                              <span className="pm-dot dot-amber" aria-hidden="true"></span>
                              <span>Card Explorer</span>
                            </button>
                            <button type="button" className="rose-tile rt-4 phone-menu-item" data-jump-feature="3">
                              <span className="pm-dot dot-emerald" aria-hidden="true"></span>
                              <span>Loan Intelligence</span>
                            </button>
                            <button type="button" className="rose-tile rt-5 phone-menu-item" data-jump-feature="4">
                              <span className="pm-dot dot-violet" aria-hidden="true"></span>
                              <span>Document Analyzer</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
      
                    <div className="chapter-actions chapter-actions-bottom">
                      <a href="#feature-ai" className="btn btn-primary" data-jump-feature="1">
                        Explore Core Modules
                        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <path d="M10 4v12M5 11l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </a>
                    </div>
                  </article>
      
                  {/* 2. BankIQ AI */}
                  <article className="feature-chapter" id="feature-ai" data-chapter="1" data-num="02">
                    <div className="feature-chapter-body">
                      <span className="page-counter">02 &bull; BankIQ AI</span>
                      <h3>Meet Your Personal AI Banking Assistant.</h3>
                      <p className="feature-lead">
                        Ask anything about banking. Understand everything that matters.
                      </p>
                      <p className="feature-desc">
                        BankIQ AI is your intelligent banking companion, designed to answer questions related to Indian banking, credit cards, loans, banking policies, financial products, charges, eligibility and more.
                      </p>
                      <p className="feature-desc">
                        Understanding banking shouldn&rsquo;t require professional financial knowledge. Sometimes, all you need is someone who can explain a complicated banking concept, clarify a credit card benefit or help you understand a financial decision. You don&rsquo;t need to search using complicated financial terminology. Simply ask your question in natural language, just as you would ask another person.
                      </p>
                      <p className="feature-desc">
                        BankIQ AI aims to provide answers grounded in relevant banking information rather than simply producing generic responses.
                      </p>
                      <p className="feature-desc">
                        Where supporting information is available, users should be able to explore relevant sources, official documents and references to better understand the answer.
                      </p>
                      <div className="chapter-actions">
                        <button type="button" className="btn btn-primary" onClick={() => onNavigateApp("/chat")}>
                          Try BankIQ AI
                          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </div>
                    </div>
      
                    <div className="feature-chapter-visual">
                      <div className="ai-tiles-grid">
                        <div className="ai-3d-tile">
                          <h4>Ask banking-related questions</h4>
                          <p>Get assistance with everyday banking questions, including account-related concepts, banking services, financial terminology, charges and policies.</p>
                        </div>
                        <div className="ai-3d-tile">
                          <h4>Understand credit cards</h4>
                          <p>Ask about annual fees, joining fees, reward points, cashback, eligibility, benefits, exclusions and important conditions associated with credit cards.</p>
                        </div>
                        <div className="ai-3d-tile">
                          <h4>Explore loans and borrowing</h4>
                          <p>Understand different loan categories, interest rates, repayment concepts, EMI calculations, eligibility conditions and associated charges.</p>
                        </div>
                        <div className="ai-3d-tile">
                          <h4>Understand complicated banking</h4>
                          <p>Get simpler explanations of financial terms, banking conditions and policies without having to understand complicated financial language.</p>
                        </div>
                        <div className="ai-3d-tile">
                          <h4>Explore banking policies</h4>
                          <p>Ask questions about relevant Indian banking rules, regulations and policies, with supporting information where available.</p>
                        </div>
                        <div className="ai-3d-tile">
                          <h4>One to one conversation</h4>
                          <p>Maintain conversations, revisit previous discussions and continue exploring a banking topic without starting your research from scratch.</p>
                        </div>
                      </div>
                    </div>
                  </article>
      
                  {/* 3. Card Explorer */}
                  <article className="feature-chapter" id="feature-cards" data-chapter="2" data-num="03">
                    <div className="feature-chapter-body">
                      <span className="page-counter">03 &bull; Card Explorer</span>
                      <h3>Indian Credit &amp; Debit Card Intelligence</h3>
                      <p className="feature-lead">
                        Explore, compare and understand credit &amp; debit cards beyond their advertisements.
                      </p>
                      <p className="feature-desc">
                        A card that looks attractive at first may not fit your spending habits. BankIQ Card Explorer brings verified credit and debit card details from Indian banks together in one place&mdash;so you look past promotional headlines and focus on the features that actually matter.
                      </p>
                      <ul className="dot-list dot-list-grid">
                        <li><strong>Discover cards</strong>Find cards matched to your banking needs across the supported card catalogue.</li>
                        <li><strong>Compare cards</strong>See meaningful differences side-by-side instead of promotional headlines.</li>
                        <li><strong>Understand all charges</strong>Spot joining fees, annual charges, and hidden costs before you apply.</li>
                        <li><strong>Explore rewards &amp; benefits</strong>Check reward rates, cashback, redemption value, caps, and exclusions.</li>
                        <li className="dot-list-span"><strong>Understand terms &amp; conditions</strong>Read simplified explanations alongside original clauses and supporting references.</li>
                      </ul>
                      <div className="chapter-actions">
                        <button type="button" className="btn btn-primary" onClick={() => onNavigateApp("/cards")}>
                          Explore Cards
                          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </div>
                    </div>
      
                    <div className="feature-chapter-visual feature-visual-col">
                      <div className="spot-cards-stage">
                        <span className="spot-cards-badge" id="cardBadge">Rewards &amp; Benefits</span>
                        <div className="cards-stack-visual">
                          <div className="visual-card card-back-2"></div>
                          <div className="visual-card card-back-1"></div>
                          <div className="visual-card card-front">
                            <div className="vc-top">
                              <span id="cardBankLabel">HDFC Bank &bull; Regalia Gold</span>
                              <span className="vc-chip"></span>
                            </div>
                            <div className="vc-num">4321 &bull;&bull;&bull;&bull; &bull;&bull;&bull;&bull; 1234</div>
                            <div className="vc-meta">
                              <span>Verified MITC</span>
                              <strong id="cardRewardLabel">2.67% Reward</strong>
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="interactive-pills" id="cardSwitcher" aria-label="Preview verified credit cards">
                        <button type="button" className="is-active" data-card="regalia">Regalia Gold</button>
                        <button type="button" data-card="simplyclick">SBI SimplyCLICK</button>
                        <button type="button" data-card="amazonpay">Amazon Pay ICICI</button>
                      </div>
                      <div className="card-live-metrics" id="cardLiveMetrics">
                        <div><small>Annual Fee</small><b>Rs. 2,500</b></div>
                        <div><small>Fee Waiver</small><b>Rs. 4L Spend</b></div>
                        <div><small>Forex Markup</small><b>2.0%</b></div>
                        <div><small>Lounge</small><b>3/Qtr + 6/Yr</b></div>
                      </div>
                    </div>
                  </article>
      
                  {/* 4. Loan Intelligence */}
                  <article className="feature-chapter" id="feature-loans" data-chapter="3" data-num="04">
                    <div className="feature-chapter-body">
                      <span className="page-counter">04 &bull; Loan Intelligence</span>
                      <h3>Understand Your Loan. Plan Your Repayment. Borrow Smarter.</h3>
                      <p className="feature-lead">
                        BankIQ Loan Intelligence is designed to make loan-related information easier to explore and understand. It helps users understand different loan options, examine important borrowing conditions, calculate estimated repayments and compare available alternatives.
                      </p>
                      <p className="feature-desc">
                        Taking a loan is an important financial decision. Whether you&rsquo;re planning to purchase a home, finance a vehicle, manage personal expenses or meet a business requirement, choosing the right loan requires understanding more than just the advertised interest rate&mdash;processing fees, repayment periods, eligibility conditions, EMI amounts and other charges can significantly affect the overall cost of borrowing.
                      </p>
                      <p className="feature-desc">
                        BankIQ Loan Intelligence aims to give users a clearer picture of the available options, helping them understand potential repayment responsibilities and compare relevant information before approaching a lender.
                      </p>
                      <ul className="dot-list dot-list-grid">
                        <li><strong>Explore different loan categories</strong></li>
                        <li><strong>Understand loan eligibility</strong></li>
                        <li><strong>Calculate estimated EMIs</strong></li>
                        <li><strong>Understand the actual cost of borrowing</strong></li>
                      </ul>
                      <div className="chapter-actions">
                        <button type="button" className="btn btn-primary" onClick={() => onNavigateApp("/loans")}>
                          Simulate Loan EMI
                          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </div>
                    </div>
      
                    <div className="feature-chapter-visual feature-visual-col">
                      <div className="spot-loan-stage feature-loan-lg">
                        <span className="spot-loan-badge">Live EMI Math</span>
                        <div className="loan-summary-card">
                          <span className="loan-tag">LOAN INTELLIGENCE &bull; 8.75% P.A.</span>
                          <strong id="emiPrincipalDisplay">Rs. 30,00,000</strong>
                          <div className="interactive-pills loan-presets" id="loanPresets">
                            <button type="button" data-principal="1500000">Rs. 15L</button>
                            <button type="button" className="is-active" data-principal="3000000">Rs. 30L</button>
                            <button type="button" data-principal="5000000">Rs. 50L</button>
                          </div>
                          <label className="loan-slider-row">
                            <span>Tenure: <b id="emiTenureDisplay">20 Years</b></span>
                            <input type="range" id="emiTenureSlider" min="5" max="30" defaultValue="20" step="1" aria-label="Loan tenure in years" />
                          </label>
                          <div className="loan-rows">
                            <div><span>Monthly EMI</span><b id="emiMonthlyDisplay">Rs. 26,511</b></div>
                            <div><span>Total Interest</span><b id="emiInterestDisplay">Rs. 33,62,727</b></div>
                            <div><span>Structure</span><b>Standard / Step-Up / Balloon</b></div>
                          </div>
                          <div className="loan-bar"><span id="emiRatioBar" style={{ width: "47%" }}></span></div>
                        </div>
                      </div>
                      <div className="mini-spec-strip">
                        <span>12-Month Amortization</span>
                        <span>Bi-Weekly Savings</span>
                      </div>
                    </div>
                  </article>
      
                  {/* 5. Document Analyzer */}
                  <article className="feature-chapter" id="feature-docs" data-chapter="4" data-num="05">
                    <div className="feature-chapter-body">
                      <span className="page-counter">05 &bull; Document Analyzer</span>
                      <h3>Upload. Understand. Discover what really matters.</h3>
                      <p className="feature-lead">
                        BankIQ Document Analyzer helps users explore their banking documents, identify important information and understand complicated financial language through clear, structured explanations.
                      </p>
                      <p className="feature-desc">
                        Banking documents are often filled with complicated terminology, lengthy clauses, financial conditions, charges and important information that can be difficult to understand. Whether it&rsquo;s a credit card statement, bank brochure, loan document, fee schedule, MITC or banking policy, finding the exact information you need can take considerable time.
                      </p>
                      <p className="feature-desc">
                        Instead of manually reading every page and searching for individual clauses, users can interact with their documents and focus on the information that matters.
                      </p>
                      <ul className="dot-list dot-list-grid">
                        <li><strong>Upload supported banking documents</strong></li>
                        <li><strong>Understand documents in simpler language</strong></li>
                        <li><strong>Identify relevant details from uploaded documents</strong></li>
                        <li><strong>Ask questions about uploaded documents</strong></li>
                        <li className="dot-list-span"><strong>Get an organized overview of its important information</strong></li>
                      </ul>
                      <div className="chapter-actions">
                        <button type="button" className="btn btn-primary" onClick={() => onNavigateApp("/documents")}>
                          Analyze Documents
                          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      </div>
                    </div>
      
                    <div className="feature-chapter-visual">
                      <div className="spot-doc-card feature-doc-lg">
                        <div className="sd-head">
                          <span className="sd-title">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                              <path d="M12 16V8m0 0l-3 3m3-3l3 3" strokeLinecap="round" strokeLinejoin="round" />
                              <path d="M20 16.5A4.5 4.5 0 0 0 17.5 8h-1.1A6 6 0 1 0 5 14.5" strokeLinecap="round" />
                            </svg>
                            Document Analyzer
                          </span>
                          <div className="sd-mode-tabs" id="docModeTabs">
                            <button type="button" className="is-active" data-doc-tab="upload">PDF Upload</button>
                            <button type="button" data-doc-tab="chunk">Chunk Output</button>
                          </div>
                        </div>
                        <div id="docTabUpload">
                          <div className="sd-drop">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" strokeLinejoin="round" />
                              <path d="M14 3v5h5M9 13h6M9 17h4" strokeLinecap="round" />
                            </svg>
                            <strong>Drop official banking PDF here or browse</strong>
                            <span>Digital &amp; scanned PDFs up to 25MB with OCR</span>
                          </div>
                          <div className="sd-fields">
                            <div><small>Bank Name</small><b>HDFC Bank</b></div>
                            <div><small>Product / Circular</small><b>Regalia Gold Credit Card</b></div>
                            <div><small>Document Type</small><b>MITC &amp; Terms</b></div>
                            <div><small>Effective Date</small><b>01-04-2024</b></div>
                          </div>
                          <div className="sd-btn">Analyze &amp; Index Document</div>
                        </div>
                        <div id="docTabChunk" className="sd-chunk-panel" hidden>
                          <div className="sd-chunk-meta">
                            <span>Page 2 &bull; Section: Fees &amp; Forex</span>
                            <b>RRF: 0.0328</b>
                          </div>
                          <p className="sd-chunk-text">
                            &ldquo;Foreign Currency Markup: 2% of transaction value on international spends. Annual fee Rs. 2,500 waived upon Rs. 4,00,000 retail spend in anniversary year.&rdquo;
                          </p>
                          <div className="sd-chunk-hash">SHA-256: 9f4c...e82a (Deduplicated &bull; 768d Indexed)</div>
                        </div>
                      </div>
                    </div>
                  </article>
                </div>
              </div>
            </section>
      
            {/* 3. TRUST SECTIONS */}
            <section className="trust-strip" aria-label="Trust and Verification Highlights">
              <div className="container trust-grid">
                <div className="trust-item">
                  <span className="trust-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d="M12 3l7 3v5c0 4.5-3 8.2-7 9.8C8 19.2 5 15.5 5 11V6l7-3z" />
                      <path d="M9.5 12l1.8 1.8 3.5-3.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <div>
                    <strong>Zero-Guess Grounding</strong>
                    <p>Declines to guess when a clause is missing from verified records.</p>
                  </div>
                </div>
                <div className="trust-item">
                  <span className="trust-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d="M9 12h6M9 16h6M7 4h10l3 3v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div>
                    <strong>Official Source Citations</strong>
                    <p>Backed by bank MITCs, tariff sheets, and RBI Master Directions.</p>
                  </div>
                </div>
                <div className="trust-item">
                  <span className="trust-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <rect x="4" y="4" width="16" height="16" rx="3" />
                      <path d="M8 9h8M8 13h3M13 13h3M8 17h3M13 17h3" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div>
                    <strong>Deterministic Math Engine</strong>
                    <p>EMI, APR, and reward conversions computed by formula, not guesswork.</p>
                  </div>
                </div>
                <div className="trust-item">
                  <span className="trust-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <rect x="5" y="11" width="14" height="9" rx="2" />
                      <path d="M8 11V8a4 4 0 0 1 8 0v3" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div>
                    <strong>DPDP Act 2023 Aligned</strong>
                    <p>No behavioral ad cookies; full user export and deletion controls.</p>
                  </div>
                </div>
              </div>
            </section>
      
            {/* 4.1 HOW BANKIQ WORKS */}
            <section className="section-block" id="how-it-works">
              <div className="container">
                <div className="section-heading how-heading">
                  <span className="eyebrow">How BankIQ Works</span>
                  <h2>From Banking Questions to Smarter Decisions.</h2>
                  <p>Banking information doesn&rsquo;t have to be complicated. BankIQ brings the information, tools and insights you need together to help you understand your options and make more informed decisions.</p>
                </div>
      
                <div className="steps-grid">
                  <article className="step-card">
                    <div className="step-card-top">
                      <span className="step-num">01</span>
                      <span className="step-illus" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M12 3l1.6 3.8L17.5 8.5l-3.9 1.6L12 14l-1.6-3.9L6.5 8.5l3.9-1.7L12 3z" strokeLinejoin="round" />
                          <path d="M5 17h14M7 20h10" strokeLinecap="round" />
                        </svg>
                      </span>
                    </div>
                    <h3>Explore or Ask Anything</h3>
                    <p>
                      Ask a banking question or browse BankIQ tools&mdash;whether it&rsquo;s credit cards, loans, or RBI rules.
                    </p>
                  </article>
      
                  <article className="step-card">
                    <div className="step-card-top">
                      <span className="step-num">02</span>
                      <span className="step-illus" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <circle cx="11" cy="11" r="6.5" />
                          <path d="M20 20l-4-4M8.5 11h5M11 8.5v5" strokeLinecap="round" />
                        </svg>
                      </span>
                    </div>
                    <h3>Discover Relevant Information</h3>
                    <p>
                      Surface product details, policy clauses, and supporting sources without hunting across countless websites.
                    </p>
                  </article>
      
                  <article className="step-card">
                    <div className="step-card-top">
                      <span className="step-num">03</span>
                      <span className="step-illus" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M4 7l8-4 8 4-8 4-8-4z" strokeLinejoin="round" />
                          <path d="M4 12l8 4 8-4M4 17l8 4 8-4" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    </div>
                    <h3>Understand with AI-Powered Insights</h3>
                    <p>
                      Get plain-language explanations of charges, terms, and conditions with natural follow-up questions.
                    </p>
                  </article>
      
                  <article className="step-card">
                    <div className="step-card-top">
                      <span className="step-num">04</span>
                      <span className="step-illus" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M12 3l7 3v5c0 4.5-3 8.2-7 9.8C8 19.2 5 15.5 5 11V6l7-3z" strokeLinejoin="round" />
                          <path d="M9.5 12l1.8 1.8 3.5-3.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    </div>
                    <h3>Make More Informed Decisions</h3>
                    <p>
                      Compare cards, evaluate loan commitments, and review documents before taking your next financial step.
                    </p>
                  </article>
                </div>
      
                <div className="how-cta-block">
                  <h3>Ready to bank smarter?</h3>
                  <p>Explore banking products, understand your options and get the information you need with BankIQ.</p>
                  <ul className="how-cta-dots">
                    <li>AI-powered</li>
                    <li>Built for Indian Banking</li>
                    <li>One Connected Platform</li>
                  </ul>
                  <button type="button" id="howGetStartedBtn" className="btn btn-primary btn-lg" onClick={handleGetStarted}>
                    Get started with BankIQ
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              </div>
            </section>
      
            {/* 4.2 WHY CHOOSE BANKIQ */}
            <section className="section-block section-tinted" id="why-bankiq">
              <div className="container">
                <div className="section-heading why-heading">
                  <span className="eyebrow">Why Choose BankIQ</span>
                  <h2>Banking Deserves More Clarity.<br />Choose Intelligence. Choose BankIQ.</h2>
                </div>
      
                <div className="pillars-grid">
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M12 3l1.5 3.7L17.2 8.2l-3.7 1.5L12 13.4l-1.5-3.7-3.7-1.5 3.7-1.5L12 3z" strokeLinejoin="round" />
                        <path d="M5 18h14M7.5 21h9" strokeLinecap="round" />
                      </svg>
                    </div>
                    <h4>Intelligent AI Banking Assistance</h4>
                    <p>Get conversational assistance for Indian banking questions. Ask about credit cards, loans, banking charges, financial terminology and policies, and explore explanations in simple language.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
                        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
                        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
                        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
                      </svg>
                    </div>
                    <h4>Everything in One Platform</h4>
                    <p>No need to jump between multiple platforms for every banking requirement. Explore cards, understand loans, analyze documents and get banking assistance through one connected experience.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="3" y="6" width="18" height="12" rx="2" />
                        <path d="M3 10.5h18M7 14.5h4" strokeLinecap="round" />
                      </svg>
                    </div>
                    <h4>Compare Beyond Advertisements</h4>
                    <p>Look beyond attractive offers. Explore credit card fees, rewards, cashback conditions, benefits, eligibility and terms to understand what a financial product actually offers.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M7 3.5h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V5A1.5 1.5 0 0 1 7.5 3.5z" />
                        <path d="M9.5 11.5h5M9.5 15h5M9.5 18.5h3" strokeLinecap="round" />
                      </svg>
                    </div>
                    <h4>Understand Complicated Documents</h4>
                    <p>Banking documents shouldn&rsquo;t feel like a puzzle. Explore important clauses, charges, conditions and financial information through simpler explanations and document-based assistance.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M4 18V9m5 9V6m5 12v-7m5 7V4" strokeLinecap="round" />
                      </svg>
                    </div>
                    <h4>Make Sense of Your Loan Options</h4>
                    <p>Understand loan eligibility, estimated EMIs, repayment periods, interest rates and applicable charges. Explore different borrowing scenarios before approaching a lender.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <circle cx="12" cy="12" r="8.5" />
                        <path d="M12 11v5m0-8h.01" strokeLinecap="round" />
                      </svg>
                    </div>
                    <h4>Banking Information Made Understandable</h4>
                    <p>Complicated banking language becomes easier to explore through contextual explanations, simplified information and relevant supporting material.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H10l-4.5 3.5V16A2.5 2.5 0 0 1 4 13.5v-7z" strokeLinejoin="round" />
                      </svg>
                    </div>
                    <h4>A More Connected Personal Experience</h4>
                    <p>Access your account, revisit previous AI conversations and continue your banking research without losing the context of earlier discussions.</p>
                  </article>
      
                  <article className="pillar-card">
                    <div className="pillar-icon-3d" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M12 3l7 3v5.5c0 4.4-2.9 8.1-7 9.5-4.1-1.4-7-5.1-7-9.5V6l7-3z" strokeLinejoin="round" />
                        <path d="M9.5 12l1.8 1.8 3.5-3.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>
                    <h4>Transparency That Matters</h4>
                    <p>Understand where banking information comes from. BankIQ aims to connect relevant explanations with supporting banking sources and official documents wherever available, so users can examine the information themselves.</p>
                  </article>
                </div>
      
                <div className="why-compare-wrap">
                  <div className="why-compare-head">
                    <div>Traditional research</div>
                    <div>BankIQ</div>
                  </div>
                  <div className="why-compare-rows">
                    <div className="why-compare-row">
                      <span className="compare-trad">Search across multiple websites</span>
                      <span className="compare-bankiq">One connected platform</span>
                    </div>
                    <div className="why-compare-row">
                      <span className="compare-trad">Read lengthy banking documents</span>
                      <span className="compare-bankiq">Explore simpler explanations</span>
                    </div>
                    <div className="why-compare-row">
                      <span className="compare-trad">Manually compare card details</span>
                      <span className="compare-bankiq">Dedicated card explorer</span>
                    </div>
                    <div className="why-compare-row">
                      <span className="compare-trad">Calculate loan scenarios separately</span>
                      <span className="compare-bankiq">Integrated loan intelligence</span>
                    </div>
                    <div className="why-compare-row">
                      <span className="compare-trad">Search for answers repeatedly</span>
                      <span className="compare-bankiq">Conversational AI assistance</span>
                    </div>
                    <div className="why-compare-row">
                      <span className="compare-trad">Lose track of previous research</span>
                      <span className="compare-bankiq">Revisit saved conversations</span>
                    </div>
                  </div>
                </div>
      
                <div className="why-cta-panel">
                  <h3>Don&rsquo;t just bank. Understand your banking.</h3>
                  <p>Make every banking search more meaningful with intelligent assistance, clearer information and connected financial tools.</p>
                  <button type="button" id="whyGetStartedBtn" className="btn btn-primary btn-lg" onClick={handleGetStarted}>
                    Get started with BankIQ
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              </div>
            </section>
      
            {/* 4.4 FREQUENTLY ASKED QUESTIONS */}
            <section className="section-block section-tinted" id="faq">
              <div className="container faq-container">
                <div className="section-heading">
                  <h2>Frequently Asked Questions</h2>
                </div>
      
                <div className="faq-list">
                  <div className="faq-item">
                    <button type="button" className="faq-trigger" aria-expanded="true">
                      <span>What is BankIQ?</span>
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <div className="faq-body">
                      <p>
                        BankIQ is an AI-powered Indian Banking Intelligence Platform designed to help users explore banking products, understand financial information and make more informed banking decisions. It brings AI banking assistance, card exploration, loan intelligence and document analysis together in one platform.
                      </p>
                    </div>
                  </div>
      
                  <div className="faq-item">
                    <button type="button" className="faq-trigger" aria-expanded="false">
                      <span>What can I ask BankIQ AI?</span>
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <div className="faq-body" hidden>
                      <p>
                        You can ask questions about Indian banking, credit cards, debit cards, rewards, fees, loans, eligibility, banking terminology, financial policies and other supported banking topics.
                      </p>
                    </div>
                  </div>
      
                  <div className="faq-item">
                    <button type="button" className="faq-trigger" aria-expanded="false">
                      <span>Does BankIQ provide banking services directly?</span>
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <div className="faq-body" hidden>
                      <p>
                        No. BankIQ is an information and intelligence platform. It helps users understand banking products and information but does not itself issue cards, approve loans or operate as a bank.
                      </p>
                    </div>
                  </div>
      
                  <div className="faq-item">
                    <button type="button" className="faq-trigger" aria-expanded="false">
                      <span>Can I calculate my loan EMI?</span>
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <div className="faq-body" hidden>
                      <p>
                        The loan intelligence experience is designed to help estimate monthly instalments using the loan amount, interest rate and repayment tenure.
                      </p>
                    </div>
                  </div>
      
                  <div className="faq-item">
                    <button type="button" className="faq-trigger" aria-expanded="false">
                      <span>Where do BankIQ&rsquo;s sources and citations come from?</span>
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <div className="faq-body" hidden>
                      <p>
                        Sources come from official public and private bank pages, Most Important Terms &amp; Conditions (MITC) PDFs, tariff schedules, and Reserve Bank of India (RBI) notifications. Every response attributes claims with source tags so you can inspect the exact origin.
                      </p>
                    </div>
                  </div>
                </div>
      
                <p className="faq-info-note">
                  <strong>Information note:</strong> BankIQ is an informational platform, not a bank, lender or financial adviser.<br />
                  Product terms, eligibility and charges can change. Always verify important details with the relevant financial institution.
                </p>
              </div>
            </section>
      
            {/* 4.5 FINAL CTA */}
            <section className="final-cta-section">
              <div className="container">
                <div className="final-cta-card">
                  <span className="eyebrow eyebrow-light">Ready to Explore</span>
                  <h2>Your smarter banking journey starts here.</h2>
                  <p>
                    Make every banking search more meaningful with intelligent assistance, clearer information and connected financial tools.
                  </p>
                  <div className="final-cta-actions">
                    <button type="button" className="btn btn-white btn-lg" onClick={handleGetStarted}>
                      Get Started
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M4 10h12M11 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <button type="button" className="btn btn-glass btn-lg" onClick={handleLogin}>Log in</button>
                  </div>
                </div>
              </div>
            </section>
          </main>
      
          {/* FOOTER */}
          <footer className="site-footer">
            <div className="container footer-inner">
              <div className="footer-brand">
                <a href="#top" className="brand">
                  <span className="brand-mark" aria-hidden="true">
                    <svg viewBox="0 0 32 32" fill="none">
                      <rect width="32" height="32" rx="9" fill="#0f172a" />
                      <path d="M7.5 13L16 8L24.5 13H7.5Z" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
                      <path d="M10.5 13V21M14.2 13V21M17.8 13V21M21.5 13V21" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
                      <path d="M7 22.5H25" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </span>
                  <span className="brand-text">Bank<span>IQ</span></span>
                </a>
                <p>
                  Indian Banking Intelligence Platform. Informational research tool only — not a bank, NBFC, or licensed financial adviser. Always verify final terms with your issuing bank's MITC.
                </p>
              </div>
      
              <div className="footer-links-grid">
                <div>
                  <h5>Platform</h5>
                  <ul>
                    <li><button type="button" onClick={handleGetStarted}>Get Started</button></li>
                    <li><button type="button" onClick={handleLogin}>Login</button></li>
                    <li><a href="#features">Features</a></li>
                  </ul>
                </div>
                <div>
                  <h5>Company &amp; Legal</h5>
                  <ul>
                    <li><button type="button" data-modal="about">About</button></li>
                    <li><button type="button" data-modal="contact">Contact</button></li>
                    <li><button type="button" onClick={() => onOpenLegal("privacy")}>Privacy Policy</button></li>
                    <li><button type="button" onClick={() => onOpenLegal("terms")}>Terms</button></li>
                  </ul>
                </div>
              </div>
            </div>
            <div className="container footer-bottom">
              <span>&copy; 2026 BankIQ.</span>
              <span>Built for Indian Banking Clarity</span>
            </div>
          </footer>
      
          {/* Lightweight Info Modal */}
          <div
            className="modal-backdrop"
            id="infoModal"
            hidden={!activeModal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="modalTitle"
            onClick={(e) => {
              if (e.target === e.currentTarget) setActiveModal(null);
            }}
          >
            <div className="modal-card">
              <div className="modal-header">
                <h3 id="modalTitle">
                  {activeModal === "about" ? "About BankIQ" : activeModal === "contact" ? "Contact & Grievance Support" : "BankIQ"}
                </h3>
                <button
                  type="button"
                  className="circle-nav-btn"
                  id="closeModalBtn"
                  aria-label="Close modal"
                  onClick={() => setActiveModal(null)}
                >
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
              <div className="modal-body" id="modalBody">
                {activeModal === "about" && (
                  <>
                    <p>
                      BankIQ is an Indian Banking Intelligence Platform combining hybrid semantic search, verified bank MITCs, RBI Master Directions, deterministic loan math, and OCR document analysis.
                    </p>
                    <p>
                      Currently indexing 21 Indian public and private sector banks alongside official RBI and DFS regulatory sources.
                    </p>
                  </>
                )}
                {activeModal === "contact" && (
                  <>
                    <p>
                      For product questions, feedback, or DPDP Act 2023 data and privacy inquiries, reach the BankIQ operator at:
                    </p>
                    <div className="modal-note">
                      <strong>Email:</strong> privacy@bankiq.in (target acknowledgment within 7 business days)
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
    </div>
  );
};
