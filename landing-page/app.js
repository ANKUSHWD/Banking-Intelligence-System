(() => {
  // 1. Mobile nav
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const mobileNav = document.getElementById('mobileNav');
  mobileMenuBtn?.addEventListener('click', () => {
    const expanded = mobileMenuBtn.getAttribute('aria-expanded') === 'true';
    mobileMenuBtn.setAttribute('aria-expanded', String(!expanded));
    if (mobileNav) mobileNav.hidden = expanded;
  });

  mobileNav?.querySelectorAll('a, button').forEach((el) => {
    el.addEventListener('click', () => {
      mobileNav.hidden = true;
      mobileMenuBtn?.setAttribute('aria-expanded', 'false');
    });
  });

  // 2. Top Full-Card Seamless Infinite Loop Slider
  const topShell = document.getElementById('topSliderShell');
  const topTrack = document.getElementById('topSliderTrack');
  const topPanels = Array.from(document.querySelectorAll('.top-slide-panel'));
  const topDots = Array.from(document.querySelectorAll('.top-slide-dot'));
  const topPrev = document.getElementById('topSliderPrev');
  const topNext = document.getElementById('topSliderNext');

  const topCount = topPanels.length;
  // trackPos uses 1..topCount for real slides, 0 for prepended last-clone, topCount+1 for appended first-clone
  let trackPos = topCount > 1 ? 1 : 0;
  let topAutoTimer = null;

  if (topTrack && topCount > 1) {
    const firstClone = topPanels[0].cloneNode(true);
    const lastClone = topPanels[topCount - 1].cloneNode(true);
    [firstClone, lastClone].forEach((clone) => {
      clone.setAttribute('aria-hidden', 'true');
      clone.querySelectorAll('button, a').forEach((el) => el.setAttribute('tabindex', '-1'));
    });
    topTrack.insertBefore(lastClone, topPanels[0]);
    topTrack.appendChild(firstClone);
  }

  function setTrackTransform(pos, animate) {
    if (!topTrack) return;
    if (!animate) {
      topTrack.style.transition = 'none';
      topTrack.style.transform = `translateX(-${pos * 100}%)`;
      void topTrack.offsetWidth;
      topTrack.style.transition = '';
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

  function renderTopSlider(logicalNext, animate = true) {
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
    topDots.forEach((dot, i) => dot.classList.toggle('is-active', i === activeDot));
  }

  topTrack?.addEventListener('transitionend', (e) => {
    if (e.propertyName === 'transform') {
      snapIfOnClone();
    }
  });

  function startTopAutoSlide() {
    stopTopAutoSlide();
    topAutoTimer = window.setInterval(() => renderTopSlider(currentLogicalIndex() + 1), 3000);
  }

  function stopTopAutoSlide() {
    if (topAutoTimer !== null) {
      window.clearInterval(topAutoTimer);
      topAutoTimer = null;
    }
  }

  topPrev?.addEventListener('click', () => {
    renderTopSlider(currentLogicalIndex() - 1);
    startTopAutoSlide();
  });

  topNext?.addEventListener('click', () => {
    renderTopSlider(currentLogicalIndex() + 1);
    startTopAutoSlide();
  });

  topDots.forEach((dot) => {
    dot.addEventListener('click', () => {
      renderTopSlider(Number(dot.dataset.slide || 0));
      startTopAutoSlide();
    });
  });

  topShell?.addEventListener('mousemove', (e) => {
    const rect = topShell.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    topShell.classList.toggle('show-left', ratio <= 0.42);
    topShell.classList.toggle('show-right', ratio >= 0.58);
  });

  topShell?.addEventListener('mouseenter', stopTopAutoSlide);
  topShell?.addEventListener('mouseleave', () => {
    topShell.classList.remove('show-left', 'show-right');
    startTopAutoSlide();
  });

  setTrackTransform(trackPos, false);
  topDots.forEach((dot, i) => dot.classList.toggle('is-active', i === 0));
  startTopAutoSlide();

  // 3. Vertical Feature Chapters: Jump Navigation
  const chapters = Array.from(document.querySelectorAll('.feature-chapter'));

  document.querySelectorAll('[data-jump-feature]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const idx = Number(el.getAttribute('data-jump-feature') || 0);
      const target = chapters[idx] || document.getElementById('features');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // 3b. Interactive Micro-Widgets inside Feature Chapters
  // Chapter 1: RAG Pipeline step readout
  const archSteps = Array.from(document.querySelectorAll('#archFlow .arch-step'));
  const archReadout = document.getElementById('archReadout');
  archSteps.forEach((step) => {
    step.addEventListener('click', () => {
      archSteps.forEach((s) => s.classList.toggle('is-active', s === step));
      if (archReadout) archReadout.textContent = step.getAttribute('data-arch') || '';
    });
  });

  // Chapter 2: AI Workspace prompt preview switcher
  const aiButtons = Array.from(document.querySelectorAll('.sw-prompts-interactive button'));
  const aiPromptActive = document.getElementById('aiPromptActive');
  const aiReplyPreview = document.getElementById('aiReplyPreview');
  aiButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      aiButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
      if (aiPromptActive) aiPromptActive.textContent = btn.getAttribute('data-ai-q') || '';
      if (aiReplyPreview) {
        const strong = aiReplyPreview.querySelector('strong');
        const p = aiReplyPreview.querySelector('p');
        if (strong) strong.textContent = btn.getAttribute('data-ai-cite') || '';
        if (p) p.textContent = btn.getAttribute('data-ai-ans') || '';
      }
    });
  });

  // Chapter 3: Verified Credit Card switcher (exact credit-cards.json values)
  const VERIFIED_CARDS = {
    regalia: {
      bank: 'HDFC Bank • Regalia Gold',
      reward: '2.67% Reward',
      fee: 'Rs. 2,500',
      waiver: 'Rs. 4L Spend',
      forex: '2.0%',
      lounge: '3/Qtr + 6/Yr',
    },
    simplyclick: {
      bank: 'SBI Card • SimplyCLICK',
      reward: '1.25% Reward',
      fee: 'Rs. 499',
      waiver: 'Rs. 1L Spend',
      forex: '3.5%',
      lounge: 'None',
    },
    amazonpay: {
      bank: 'ICICI Bank • Amazon Pay',
      reward: '5.0% Cashback',
      fee: 'Rs. 0',
      waiver: 'Lifetime Free',
      forex: '3.5%',
      lounge: 'None',
    },
  };
  const cardBtns = Array.from(document.querySelectorAll('#cardSwitcher button'));
  const cardBankLabel = document.getElementById('cardBankLabel');
  const cardRewardLabel = document.getElementById('cardRewardLabel');
  const cardLiveMetrics = document.getElementById('cardLiveMetrics');

  cardBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = VERIFIED_CARDS[btn.getAttribute('data-card') || 'regalia'];
      if (!card) return;
      cardBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      if (cardBankLabel) cardBankLabel.textContent = card.bank;
      if (cardRewardLabel) cardRewardLabel.textContent = card.reward;
      if (cardLiveMetrics) {
        const vals = cardLiveMetrics.querySelectorAll('b');
        if (vals[0]) vals[0].textContent = card.fee;
        if (vals[1]) vals[1].textContent = card.waiver;
        if (vals[2]) vals[2].textContent = card.forex;
        if (vals[3]) vals[3].textContent = card.lounge;
      }
    });
  });

  // Chapter 4: Live Deterministic EMI Mini-Simulator
  let emiPrincipal = 3000000;
  const emiRateAnnual = 8.75;
  const emiTenureSlider = document.getElementById('emiTenureSlider');
  const emiPresetBtns = Array.from(document.querySelectorAll('#loanPresets button'));
  const emiPrincipalDisplay = document.getElementById('emiPrincipalDisplay');
  const emiTenureDisplay = document.getElementById('emiTenureDisplay');
  const emiMonthlyDisplay = document.getElementById('emiMonthlyDisplay');
  const emiInterestDisplay = document.getElementById('emiInterestDisplay');
  const emiRatioBar = document.getElementById('emiRatioBar');

  function formatInr(n) {
    return 'Rs. ' + Math.round(n).toLocaleString('en-IN');
  }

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
    btn.addEventListener('click', () => {
      emiPrincipal = Number(btn.getAttribute('data-principal') || 3000000);
      emiPresetBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      updateEmiPreview();
    });
  });
  emiTenureSlider?.addEventListener('input', updateEmiPreview);
  updateEmiPreview();

  // Chapter 5: Document Analyzer Upload vs Chunk toggle
  const docModeBtns = Array.from(document.querySelectorAll('#docModeTabs button'));
  const docTabUpload = document.getElementById('docTabUpload');
  const docTabChunk = document.getElementById('docTabChunk');
  docModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-doc-tab');
      docModeBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      if (docTabUpload) docTabUpload.hidden = mode !== 'upload';
      if (docTabChunk) docTabChunk.hidden = mode !== 'chunk';
    });
  });

  // 4. Hero Question Bar Preview (Standalone, no backend call)
  const heroSearchForm = document.getElementById('heroSearchForm');
  const heroSearchInput = document.getElementById('heroSearchInput');
  const heroSearchFeedback = document.getElementById('heroSearchFeedback');

  heroSearchForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = (heroSearchInput?.value || '').trim();
    if (!heroSearchFeedback) return;
    heroSearchFeedback.hidden = false;
    if (!query) {
      heroSearchFeedback.textContent =
        'Try entering a question such as "HDFC Regalia Gold forex markup" or "RBI floating rate prepayment rules".';
      return;
    }
    heroSearchFeedback.textContent =
      `Preview mode: "${query}" will be routed through BankIQ Hybrid Search across 21 Indian banks and RBI circulars once connected to the BankIQ backend.`;
  });

  // 6. FAQ Accordion
  const faqTriggers = Array.from(document.querySelectorAll('.faq-trigger'));
  faqTriggers.forEach((btn) => {
    btn.addEventListener('click', () => {
      const isExpanded = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!isExpanded));
      const body = btn.nextElementSibling;
      if (body) body.hidden = isExpanded;
    });
  });

  // 7. Standalone Modal for Login / Get Started / About / Contact / Privacy / Terms
  const modal = document.getElementById('infoModal');
  const modalTitle = document.getElementById('modalTitle');
  const modalBody = document.getElementById('modalBody');
  const closeModalBtn = document.getElementById('closeModalBtn');

  const MODAL_CONTENT = {
    'get-started': {
      title: 'Get Started with BankIQ',
      html: `
        <p>This standalone landing page is ready for review on your local server and is intentionally disconnected from the BankIQ app routes right now.</p>
        <div class="modal-note">Next integration step: wire <strong>Get Started</strong> and <strong>Log in</strong> to your existing BankIQ React authentication flow.</div>
      `,
    },
    login: {
      title: 'Log in to BankIQ',
      html: `
        <p>Sign-in connects to your BankIQ account for saved conversations, document uploads, and personalized preferences.</p>
        <div class="modal-note">Standalone preview mode: authentication is not wired on this static landing page yet.</div>
      `,
    },
    about: {
      title: 'About BankIQ',
      html: `
        <p>BankIQ is an Indian Banking Intelligence Platform combining hybrid semantic search, verified bank MITCs, RBI Master Directions, deterministic loan math, and OCR document analysis.</p>
        <p>Currently indexing 21 Indian public and private sector banks alongside official RBI and DFS regulatory sources.</p>
      `,
    },
    contact: {
      title: 'Contact & Grievance Support',
      html: `
        <p>For product questions, feedback, or DPDP Act 2023 data and privacy inquiries, reach the BankIQ operator at:</p>
        <div class="modal-note"><strong>Email:</strong> privacy@bankiq.in (target acknowledgment within 7 business days)</div>
      `,
    },
    privacy: {
      title: 'Privacy Policy Summary',
      html: `
        <p>BankIQ aligns with India's Digital Personal Data Protection Act, 2023. It uses zero advertising or third-party tracking cookies and stores only account-scoped session and conversation data.</p>
        <p>Users must not submit sensitive credentials such as card numbers, CVV, PINs, OTPs, or Aadhaar/PAN numbers.</p>
      `,
    },
    terms: {
      title: 'Terms & Informational Disclaimer',
      html: `
        <p>BankIQ is an informational research platform. It is not a bank, NBFC, Payment Aggregator, credit bureau, or SEBI-registered investment adviser.</p>
        <p>Always verify binding rates, fees, and eligibility terms against the issuing bank's official MITC and Schedule of Charges.</p>
      `,
    },
  };

  function openModal(key) {
    const data = MODAL_CONTENT[key];
    if (!data || !modal || !modalTitle || !modalBody) return;
    modalTitle.textContent = data.title;
    modalBody.innerHTML = data.html;
    modal.hidden = false;
  }

  function closeModal() {
    if (modal) modal.hidden = true;
  }

  document.querySelectorAll('[data-modal]').forEach((btn) => {
    btn.addEventListener('click', () => openModal(btn.getAttribute('data-modal')));
  });

  // Auth-aware CTA redirect for "Get started with BankIQ"
  document.querySelectorAll('#howGetStartedBtn, [data-get-started="true"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const routes = window.BANKIQ_ROUTES;
      const hasSession =
        Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token')) ||
        Object.keys(sessionStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));

      if (routes && typeof routes === 'object') {
        window.location.href = hasSession ? routes.app || '/' : routes.signup || '/signup';
        return;
      }
      openModal('get-started');
    });
  });

  closeModalBtn?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
})();
