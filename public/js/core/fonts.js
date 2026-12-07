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
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  if (!host || host === 'localhost' || host === '127.0.0.1') return;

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
    if (document.querySelector('script[data-adsense-deferred="1"]')) return;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8407690253451748';
    script.crossOrigin = 'anonymous';
    script.dataset.adsenseDeferred = '1';
    document.head.appendChild(script);
  }

  const scheduleAfterLoad = () => {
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
