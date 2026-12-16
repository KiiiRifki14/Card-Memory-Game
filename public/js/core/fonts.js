for (const id of ['main-stylesheet', 'gfonts-stylesheet']) {
  const link = document.getElementById(id);
  if (!link) continue;
  const enable = () => {
    if (link.media === 'all') return;
    if (id === 'main-stylesheet') {
      const root = document.documentElement;
      root.classList.add('is-css-swapping');
      link.media = 'all';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          root.classList.remove('is-css-swapping');
        });
      });
    } else {
      link.media = 'all';
    }
  };
  if (link.sheet) {
    enable();
  } else {
    link.addEventListener('load', enable, { once: true });
    window.addEventListener('load', enable, { once: true });
  }
}

(() => {
  const BLOCKED_QUERY_KEYS = Object.freeze([
    'admin',
    'room',
    'tournament',
    'claim',
    'magic',
    'survey',
    'main',
    'game',
    'view'
  ]);

  function evaluateAdSenseEligibility({
    hostname = '',
    pathname = '/',
    search = '',
    isPlaying = false,
    isLanding = true,
    disableFlag = false,
    consentPref = ''
  } = {}) {
    if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1') {
      return { allowed: false, reason: 'non_production_host' };
    }
    if (disableFlag === true) {
      return { allowed: false, reason: 'kill_switch' };
    }
    if (consentPref === 'essential_only') {
      return { allowed: false, reason: 'consent_essential_only' };
    }
    if (pathname !== '/' && pathname !== '/index.html') {
      return { allowed: false, reason: 'non_landing_path' };
    }
    try {
      const params = new URLSearchParams(search || '');
      for (const key of BLOCKED_QUERY_KEYS) {
        if (params.has(key)) {
          return { allowed: false, reason: 'sensitive_or_app_query' };
        }
      }
    } catch {
      return { allowed: false, reason: 'invalid_query' };
    }
    if (isPlaying === true || isLanding === false) {
      return { allowed: false, reason: 'active_gameplay_or_non_landing_view' };
    }
    return { allowed: true, reason: 'eligible_landing' };
  }

  globalThis.__mejaAdsGuard = {
    evaluateAdSenseEligibility,
    BLOCKED_QUERY_KEYS
  };

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  function readRuntimeEligibility() {
    let disableFlag = window.__MEJA_DISABLE_ADS === true;
    let consentPref = '';
    try {
      if (window.localStorage?.getItem('meja-ads-disabled') === '1') {
        disableFlag = true;
      }
      consentPref = window.localStorage?.getItem('meja-privacy-ads-consent') || '';
    } catch {
      // Safe no-op when storage is blocked
    }
    const shell = document.getElementById('app-shell');
    const isPlaying = Boolean(shell && shell.classList.contains('is-playing'));
    const isLanding = shell ? shell.classList.contains('is-landing') : true;
    return evaluateAdSenseEligibility({
      hostname: window.location.hostname || '',
      pathname: window.location.pathname || '/',
      search: window.location.search || '',
      isPlaying,
      isLanding,
      disableFlag,
      consentPref
    });
  }

  if (!readRuntimeEligibility().allowed) return;

  let loaded = false;
  let timerId = null;
  const interactionEvents = ['pointerdown', 'keydown', 'scroll', 'touchstart'];

  const cleanup = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    for (const evt of interactionEvents) {
      window.removeEventListener(evt, loadAdSenseOnce, { capture: true });
    }
  };

  function loadAdSenseOnce() {
    if (loaded) return;
    loaded = true;
    cleanup();
    if (!readRuntimeEligibility().allowed) return;
    if (document.querySelector('script[data-adsense-deferred="1"]')) return;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8407690253451748';
    script.crossOrigin = 'anonymous';
    script.dataset.adsenseDeferred = '1';
    document.head.appendChild(script);
  }

  const scheduleAfterLoad = () => {
    if (!readRuntimeEligibility().allowed) return;
    for (const evt of interactionEvents) {
      window.addEventListener(evt, loadAdSenseOnce, { once: true, passive: true, capture: true });
    }
    timerId = setTimeout(loadAdSenseOnce, 3500);
  };

  if (document.readyState === 'complete') {
    scheduleAfterLoad();
  } else {
    window.addEventListener('load', scheduleAfterLoad, { once: true });
  }
})();
