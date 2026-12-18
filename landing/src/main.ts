import './styles/index.css';

interface CookieConsentRecord {
  version: 1;
  necessary: true;
  analytics: boolean;
  updatedAt: string;
  expiresAt: number;
}

const CONSENT_STORAGE_KEY = 'ancora_cookie_consent_v1';
const THEME_STORAGE_KEY = 'ancora_landing_theme';
const LOCALE_PREF_STORAGE_KEY = 'ancora_landing_locale_pref_v1';
const CONSENT_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 giorni (Garante Privacy)

function resolveAppBaseUrl(): string {
  const configured = import.meta.env.VITE_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    const { hostname, port, protocol } = window.location;
    if (hostname === '127.0.0.1' || hostname === 'localhost') {
      if (port === '3002') {
        return `${protocol}//${hostname}:3000`;
      }
      if (port === '5174' || port === '4174') {
        return `${protocol}//${hostname}:5173`;
      }
    }
  }
  return 'https://app.ancora.study';
}

function wireAppLinks(): void {
  const baseUrl = resolveAppBaseUrl();
  const links = document.querySelectorAll<HTMLAnchorElement>('a[data-app-path]');
  for (const link of links) {
    const path = link.dataset.appPath;
    if (path) {
      link.href = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    }
  }
}

function wireThemeToggle(): void {
  const btn = document.querySelector<HTMLButtonElement>('[data-testid="theme-toggle"]');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const freeze = document.createElement('style');
    freeze.textContent = '*,*::before,*::after{transition:none!important}';
    document.head.appendChild(freeze);

    const root = document.documentElement;
    const isDark = root.classList.toggle('dark');
    void root.offsetHeight;
    freeze.remove();

    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignora storage disabilitato
    }
  });
}

function wireMobileMenu(): void {
  const toggle = document.querySelector<HTMLButtonElement>('[data-testid="mobile-menu-toggle"]');
  const drawer = document.getElementById('mobile-nav-drawer');
  if (!toggle || !drawer) return;

  const setOpen = (open: boolean) => {
    drawer.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  toggle.addEventListener('click', () => {
    setOpen(drawer.hidden);
  });

  drawer.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => setOpen(false));
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !drawer.hidden) {
      setOpen(false);
    }
  });
}

function wireInteractiveWorkspaceShowcase(): void {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-demo-tab]'));
  const panels = Array.from(document.querySelectorAll<HTMLElement>('[data-demo-panel]'));
  if (tabs.length === 0 || panels.length === 0) return;

  const activeClasses = [
    'bg-[#1F3A5F]',
    'text-white',
    'border-[#1F3A5F]',
    'dark:bg-[#8FB3E0]',
    'dark:text-[#121417]',
    'dark:border-[#8FB3E0]',
  ];
  const inactiveClasses = ['bg-surface', 'text-text', 'border-border', 'hover:bg-surface-muted'];

  const activateTab = (targetKey: string, focusTab = false) => {
    for (const tab of tabs) {
      const isSelected = tab.dataset.demoTab === targetKey;
      tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      tab.tabIndex = isSelected ? 0 : -1;
      if (isSelected) {
        tab.classList.remove(...inactiveClasses);
        tab.classList.add(...activeClasses);
        if (focusTab) tab.focus();
      } else {
        tab.classList.remove(...activeClasses);
        tab.classList.add(...inactiveClasses);
      }
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.demoPanel !== targetKey;
    }
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      if (tab.dataset.demoTab) {
        activateTab(tab.dataset.demoTab);
      }
    });
    tab.addEventListener('keydown', (e) => {
      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') nextIdx = (index + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (index - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx !== null) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        if (nextTab?.dataset.demoTab) {
          activateTab(nextTab.dataset.demoTab, true);
        }
      }
    });
  });

  // Salto incrociato tra sorgenti nel Tab 1
  const docCormen = document.getElementById('demo-doc-cormen');
  const docSlides = document.getElementById('demo-doc-slides');
  const subtitle = document.getElementById('demo-header-subtitle');
  const toast = document.getElementById('demo-cross-toast');
  const srcBtnCormen = document.querySelector<HTMLButtonElement>('[data-demo-source="cormen"]');
  const srcBtnSlides = document.querySelector<HTMLButtonElement>('[data-demo-source="slides"]');
  const pillCormen = document.querySelector<HTMLElement>('[data-active-pill="cormen"]');
  const pillSlides = document.querySelector<HTMLElement>('[data-active-pill="slides"]');

  const switchDemoSource = (source: 'cormen' | 'slides', fromCitation: boolean) => {
    const isSlides = source === 'slides';
    if (docCormen) docCormen.hidden = isSlides;
    if (docSlides) docSlides.hidden = !isSlides;
    if (pillCormen) pillCormen.hidden = isSlides;
    if (pillSlides) pillSlides.hidden = !isSlides;

    if (srcBtnCormen && srcBtnSlides) {
      srcBtnCormen.classList.toggle('border-ink', !isSlides);
      srcBtnCormen.classList.toggle('bg-surface-muted', !isSlides);
      srcBtnCormen.classList.toggle('border-border', isSlides);
      srcBtnCormen.classList.toggle('bg-surface', isSlides);

      srcBtnSlides.classList.toggle('border-ink', isSlides);
      srcBtnSlides.classList.toggle('bg-surface-muted', isSlides);
      srcBtnSlides.classList.toggle('border-border', !isSlides);
      srcBtnSlides.classList.toggle('bg-surface', !isSlides);
    }

    if (subtitle) {
      subtitle.textContent = isSlides
        ? (subtitle.dataset.subSlides ?? '')
        : (subtitle.dataset.subCormen ?? '');
    }

    if (toast && fromCitation) {
      toast.textContent = isSlides
        ? (toast.dataset.toastSlides ?? '')
        : (toast.dataset.toastCormen ?? '');
    }
  };

  srcBtnCormen?.addEventListener('click', () => switchDemoSource('cormen', false));
  srcBtnSlides?.addEventListener('click', () => switchDemoSource('slides', false));
  document
    .querySelectorAll<HTMLButtonElement>('[data-demo-jump]')
    .forEach((btn) =>
      btn.addEventListener('click', () => {
        const target = btn.dataset.demoJump === 'slides' ? 'slides' : 'cormen';
        switchDemoSource(target, true);
      })
    );

  // Mini-quiz interattivo nel Tab 3
  const quizFeedback = document.getElementById('demo-quiz-feedback');
  document.querySelectorAll<HTMLButtonElement>('[data-quiz-option]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!quizFeedback) return;
      const isCorrect = btn.dataset.quizOption === 'correct';
      quizFeedback.hidden = false;
      quizFeedback.textContent = isCorrect
        ? (quizFeedback.dataset.msgRight ?? '')
        : (quizFeedback.dataset.msgWrong ?? '');
      quizFeedback.classList.toggle('border-ink', isCorrect);
    });
  });

  // Flashcard FSRS interattiva nel Tab 4
  const fsrsToggle = document.getElementById('demo-fsrs-toggle');
  const fsrsAnswer = document.getElementById('demo-fsrs-answer');
  const fsrsRatingsWrap = document.getElementById('demo-fsrs-ratings');
  const fsrsFeedback = document.getElementById('demo-fsrs-feedback');
  const fsrsRatingBtns = document.querySelectorAll<HTMLButtonElement>('[data-demo-fsrs-rating]');
  if (fsrsToggle && fsrsAnswer) {
    fsrsToggle.addEventListener('click', () => {
      const willShow = fsrsAnswer.hidden;
      fsrsAnswer.hidden = !willShow;
      if (fsrsRatingsWrap) fsrsRatingsWrap.hidden = !willShow;
      if (!willShow && fsrsFeedback) {
        fsrsFeedback.hidden = true;
        fsrsRatingBtns.forEach((b) => {
          b.setAttribute('aria-pressed', 'false');
          b.classList.remove('border-ink', 'bg-ink-tint', 'text-ink');
        });
      }
      fsrsToggle.textContent = willShow
        ? (fsrsToggle.dataset.labelHide ?? '')
        : (fsrsToggle.dataset.labelShow ?? '');
    });
  }
  fsrsRatingBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const rating = btn.dataset.demoFsrsRating ?? '';
      fsrsRatingBtns.forEach((other) => {
        const selected = other === btn;
        other.setAttribute('aria-pressed', String(selected));
        other.classList.toggle('border-ink', selected);
        other.classList.toggle('bg-ink-tint', selected);
        other.classList.toggle('text-ink', selected);
      });
      if (fsrsFeedback) {
        const tpl = fsrsFeedback.dataset.template ?? '{rating}';
        fsrsFeedback.textContent = tpl.replace('{rating}', rating);
        fsrsFeedback.hidden = false;
      }
    });
  });

  // Velo anti-sbirciata interattivo e salto citazione nel Tab 5 (Metodo Feynman)
  const feynmanVeil = document.getElementById('demo-feynman-veil');
  const feynmanBook = document.getElementById('demo-feynman-book');
  const feynmanToggle = document.getElementById('demo-feynman-veil-toggle');
  const feynmanCite = document.getElementById('demo-feynman-cite');
  const feynmanHighlight = document.getElementById('demo-feynman-highlight');

  const setFeynmanRevealed = (revealed: boolean, spotlight = false) => {
    if (feynmanVeil) feynmanVeil.hidden = revealed;
    if (feynmanBook) feynmanBook.hidden = !revealed;
    if (feynmanToggle) {
      feynmanToggle.setAttribute('aria-pressed', revealed ? 'true' : 'false');
      feynmanToggle.textContent = revealed
        ? (feynmanToggle.dataset.labelHide ?? '')
        : (feynmanToggle.dataset.labelShow ?? '');
    }
    if (feynmanHighlight) {
      feynmanHighlight.classList.toggle('border-ink', spotlight);
      feynmanHighlight.classList.toggle('border-border', !spotlight);
    }
  };

  feynmanToggle?.addEventListener('click', () => {
    const willReveal = feynmanBook ? feynmanBook.hidden : false;
    setFeynmanRevealed(willReveal, false);
  });

  feynmanCite?.addEventListener('click', () => {
    setFeynmanRevealed(true, true);
  });

  // Termometro di padronanza FSRS interattivo sull'Indice nel Tab 6 (Modalità Esame)
  const examButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-demo-exam-chapter]')
  );
  const examDetailTitle = document.getElementById('demo-exam-detail-title');
  const examDetailBody = document.getElementById('demo-exam-detail-body');
  const examDetailAction = document.getElementById('demo-exam-detail-action');

  for (const btn of examButtons) {
    btn.addEventListener('click', () => {
      for (const other of examButtons) {
        const isCurrent = other === btn;
        other.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
        other.classList.toggle('border-ink', isCurrent);
        other.classList.toggle('bg-surface-muted', isCurrent);
        other.classList.toggle('border-border', !isCurrent);
        other.classList.toggle('bg-surface', !isCurrent);
      }
      if (examDetailTitle) examDetailTitle.textContent = btn.dataset.detailTitle ?? '';
      if (examDetailBody) examDetailBody.textContent = btn.dataset.detailBody ?? '';
      if (examDetailAction) examDetailAction.textContent = btn.dataset.detailAction ?? '';
    });
  }
}

function readConsent(): CookieConsentRecord | null {
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CookieConsentRecord>;
    if (
      parsed.version !== 1 ||
      typeof parsed.analytics !== 'boolean' ||
      typeof parsed.expiresAt !== 'number' ||
      Date.now() > parsed.expiresAt
    ) {
      localStorage.removeItem(CONSENT_STORAGE_KEY);
      return null;
    }
    return {
      version: 1,
      necessary: true,
      analytics: parsed.analytics,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function loadOptionalAnalyticsIfConsented(analyticsAllowed: boolean): void {
  const existing = document.getElementById('ancora-umami-script');
  if (!analyticsAllowed) {
    existing?.remove();
    return;
  }
  if (existing) return;

  const scriptUrl = import.meta.env.VITE_UMAMI_SCRIPT_URL?.trim();
  const websiteId = import.meta.env.VITE_UMAMI_WEBSITE_ID?.trim();
  if (!scriptUrl || !websiteId) return;

  const script = document.createElement('script');
  script.id = 'ancora-umami-script';
  script.defer = true;
  script.src = scriptUrl;
  script.setAttribute('data-website-id', websiteId);
  document.head.appendChild(script);
}

function wireCookieConsentBanner(): void {
  const banner = document.getElementById('cookie-banner');
  const customizePanel = document.getElementById('cookie-customize-panel');
  const customizeBtn = document.getElementById('cookie-customize-btn');
  const savePrefsBtn = document.getElementById('cookie-save-prefs-btn');
  const rejectBtn = document.getElementById('cookie-reject-btn');
  const acceptBtn = document.getElementById('cookie-accept-btn');
  const closeXBtn = document.getElementById('cookie-close-x');
  const analyticsCheckbox = document.getElementById(
    'cookie-analytics-checkbox'
  ) as HTMLInputElement | null;
  const toast = document.getElementById('cookie-toast');

  if (!banner) return;

  let toastTimer: number | null = null;
  const showSavedToast = () => {
    if (!toast) return;
    toast.hidden = false;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 3200);
  };

  const setCustomizeExpanded = (expanded: boolean) => {
    if (customizePanel) customizePanel.hidden = !expanded;
    if (savePrefsBtn) savePrefsBtn.hidden = !expanded;
    if (customizeBtn) customizeBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  };

  const persistChoice = (analytics: boolean, notifyToast: boolean) => {
    const record: CookieConsentRecord = {
      version: 1,
      necessary: true,
      analytics,
      updatedAt: new Date().toISOString(),
      expiresAt: Date.now() + CONSENT_TTL_MS,
    };
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
    } catch {
      // Ignora in navigazione ristretta
    }
    banner.hidden = true;
    setCustomizeExpanded(false);
    loadOptionalAnalyticsIfConsented(analytics);
    if (notifyToast) showSavedToast();
  };

  const current = readConsent();
  if (current) {
    banner.hidden = true;
    if (analyticsCheckbox) analyticsCheckbox.checked = current.analytics;
    loadOptionalAnalyticsIfConsented(current.analytics);
  } else {
    banner.hidden = false;
    if (analyticsCheckbox) analyticsCheckbox.checked = false;
  }

  // Garante Privacy: sia «Rifiuta» sia la «✕» mantengono solo i tecnici necessari (analytics = false)
  rejectBtn?.addEventListener('click', () => persistChoice(false, true));
  closeXBtn?.addEventListener('click', () => persistChoice(false, false));
  acceptBtn?.addEventListener('click', () => persistChoice(true, true));

  customizeBtn?.addEventListener('click', () => {
    const willExpand = customizePanel ? customizePanel.hidden : false;
    setCustomizeExpanded(willExpand);
  });

  savePrefsBtn?.addEventListener('click', () => {
    persistChoice(Boolean(analyticsCheckbox?.checked), true);
  });

  document.querySelectorAll<HTMLElement>('[data-open-cookie-prefs]').forEach((opener) => {
    opener.addEventListener('click', () => {
      const latest = readConsent();
      if (analyticsCheckbox) {
        analyticsCheckbox.checked = Boolean(latest?.analytics);
      }
      banner.hidden = false;
      setCustomizeExpanded(true);
      analyticsCheckbox?.focus();
    });
  });
}

function resolvePreferredLandingLocale(): 'it' | 'en' | null {
  if (typeof navigator === 'undefined') return null;
  const candidates: string[] = [];
  if (typeof navigator.language === 'string' && navigator.language.trim().length > 0) {
    candidates.push(navigator.language.trim().toLowerCase());
  }
  if (Array.isArray(navigator.languages)) {
    for (const entry of navigator.languages) {
      if (typeof entry === 'string' && entry.trim().length > 0) {
        const normalized = entry.trim().toLowerCase();
        if (!candidates.includes(normalized)) {
          candidates.push(normalized);
        }
      }
    }
  }
  if (candidates.length === 0) return null;
  for (const candidate of candidates) {
    if (candidate === 'it' || candidate.startsWith('it-')) return 'it';
    if (candidate === 'en' || candidate.startsWith('en-')) return 'en';
  }
  return 'en';
}

function wireLocaleSuggestionBar(): void {
  const pageLocale: 'it' | 'en' = document.documentElement.lang === 'en' ? 'en' : 'it';
  const saveLocalePref = (pref: 'it' | 'en') => {
    try {
      localStorage.setItem(LOCALE_PREF_STORAGE_KEY, pref);
    } catch {
      // Ignora in navigazione ristretta
    }
  };

  document
    .querySelectorAll<HTMLAnchorElement>('a[data-locale-switch-target]')
    .forEach((link) => {
      link.addEventListener('click', () => {
        const target = link.dataset.localeSwitchTarget;
        if (target === 'it' || target === 'en') {
          saveLocalePref(target);
        }
      });
    });

  const bar = document.getElementById('locale-suggestion-bar');
  if (!bar) return;

  let savedPref: string | null = null;
  try {
    savedPref = localStorage.getItem(LOCALE_PREF_STORAGE_KEY);
  } catch {
    savedPref = null;
  }

  const preferred = resolvePreferredLandingLocale();
  if (savedPref !== 'it' && savedPref !== 'en' && preferred && preferred !== pageLocale) {
    bar.hidden = false;
  }

  const dismissBtn = document.getElementById('locale-suggestion-dismiss');
  dismissBtn?.addEventListener('click', () => {
    saveLocalePref(pageLocale);
    bar.hidden = true;
  });
}

wireAppLinks();
wireThemeToggle();
wireMobileMenu();
wireInteractiveWorkspaceShowcase();
wireCookieConsentBanner();
wireLocaleSuggestionBar();
