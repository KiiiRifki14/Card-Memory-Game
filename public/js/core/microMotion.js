/**
 * Amicro-inspired tactile micro-interactions for Meja Main:
 * magnetic glare buttons, 3D tilt cards, expand-ring click feedback,
 * copy-button morphing checkmark, input shake, and topbar scroll progress.
 */

const MAGNETIC_SELECTOR = [
  '.btn-brass',
  '.btn-forest',
  '.btn-clay-server',
  '.btn-create-room',
  '.hub-play-pill',
  '.pop-go-btn',
  '.flow-go-btn',
  '.hub-carousel-nav'
].join(', ');

const TILT_CARD_SELECTOR = [
  '.hub-game-card:not(.is-upcoming)',
  '.pop-game-card:not(.is-soon)',
  '.featured-spotlight-card',
  '.flow-track',
  '.server-room-card',
  '.trn-card'
].join(', ');

const RING_SELECTOR = [
  '.btn',
  '.hub-play-pill',
  '.pop-go-btn',
  '.flow-go-btn',
  '.hub-carousel-nav',
  '.count-pill',
  '.skill-switch',
  '.filter-pill',
  '.mode-tab',
  '.nav-link'
].join(', ');

const CHECK_ICON_SVG =
  '<svg class="am-copy-check-svg" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>';

let bound = false;
let soundRef = null;
let appShellRef = null;
let topbarRef = null;
let scrollBarEl = null;
let scrollRaf = 0;

function isMotionDisabled() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return true;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  if (document.body?.classList?.contains('is-reduced-motion')) return true;
  if (document.documentElement?.classList?.contains('is-reduced-motion')) return true;
  if (soundRef?.isReducedMotionPreferred?.()) return true;
  return false;
}

function isInPlayingStage(node) {
  if (!node) return false;
  if (appShellRef?.classList?.contains('is-playing') && !node.closest?.('.modal-backdrop')) {
    return true;
  }
  return Boolean(node.closest?.('.play-stage'));
}

function clearMagnetic(el) {
  if (!el) return;
  el.classList.remove('is-am-magnetic');
  el.style.removeProperty('--am-mx');
  el.style.removeProperty('--am-my');
}

function clearTilt(el) {
  if (!el) return;
  el.classList.remove('is-am-tilting');
  el.style.removeProperty('--am-rx');
  el.style.removeProperty('--am-ry');
}

function updateScrollProgress() {
  scrollRaf = 0;
  if (!scrollBarEl || typeof window === 'undefined' || typeof document === 'undefined') return;
  if (appShellRef?.classList?.contains('is-playing') || isMotionDisabled()) {
    scrollBarEl.classList.remove('is-active');
    scrollBarEl.style.setProperty('--am-scroll-p', '0');
    return;
  }
  const docEl = document.documentElement;
  const maxScroll = Math.max(0, (docEl?.scrollHeight || 0) - window.innerHeight);
  if (maxScroll < 80) {
    scrollBarEl.classList.remove('is-active');
    scrollBarEl.style.setProperty('--am-scroll-p', '0');
    return;
  }
  const progress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
  scrollBarEl.classList.toggle('is-active', window.scrollY > 4);
  scrollBarEl.style.setProperty('--am-scroll-p', progress.toFixed(4));
}

function scheduleScrollProgress() {
  if (typeof window === 'undefined' || scrollRaf) return;
  scrollRaf = window.requestAnimationFrame(updateScrollProgress);
}

/**
 * Morphs a copy button into a spring checkmark badge ("Tersalin") and restores it cleanly.
 */
export function triggerCopyMorph(btn, originalLabel, durationMs = 1500) {
  if (!btn) return;
  if (btn._copyMorphTimer) {
    clearTimeout(btn._copyMorphTimer);
    btn._copyMorphTimer = null;
  }
  if (btn.dataset && btn.dataset.origCopyHtml === undefined) {
    btn.dataset.origCopyHtml = typeof btn.innerHTML === 'string' ? btn.innerHTML : String(originalLabel ?? btn.textContent ?? '');
  }
  if (btn.dataset && btn.dataset.origCopyText === undefined) {
    btn.dataset.origCopyText = String(originalLabel ?? btn.textContent ?? 'Salin');
  }

  btn.classList?.remove('is-copied');
  if (typeof btn.offsetWidth === 'number') {
    void btn.offsetWidth;
  }
  btn.classList?.add('is-copied');

  if (typeof document !== 'undefined' && typeof btn.innerHTML === 'string') {
    btn.innerHTML = `<span class="am-copy-morph-inner">${CHECK_ICON_SVG}<span>Tersalin</span></span>`;
  } else {
    btn.textContent = 'Tersalin';
  }

  btn._copyMorphTimer = setTimeout(() => {
    btn._copyMorphTimer = null;
    btn.classList?.remove('is-copied');
    const origHtml = btn.dataset?.origCopyHtml;
    const origText = originalLabel ?? btn.dataset?.origCopyText ?? 'Salin';
    if (typeof document !== 'undefined' && typeof origHtml === 'string' && origHtml.includes('<')) {
      btn.innerHTML = origHtml;
    } else {
      btn.textContent = origText;
    }
    if (btn.dataset) {
      delete btn.dataset.origCopyHtml;
      delete btn.dataset.origCopyText;
    }
  }, Math.max(400, Number(durationMs) || 1500));
}

/**
 * Applies a short spring horizontal shake to highlight validation errors on an element.
 */
export function triggerInputShake(targetEl) {
  if (!targetEl || isMotionDisabled()) return;
  if (targetEl._amShakeTimer) {
    clearTimeout(targetEl._amShakeTimer);
    targetEl._amShakeTimer = null;
  }
  targetEl.classList?.remove('am-shake');
  if (typeof targetEl.offsetWidth === 'number') {
    void targetEl.offsetWidth;
  }
  targetEl.classList?.add('am-shake');
  const clear = () => {
    targetEl.classList?.remove('am-shake');
    if (targetEl._amShakeTimer) {
      clearTimeout(targetEl._amShakeTimer);
      targetEl._amShakeTimer = null;
    }
  };
  if (typeof targetEl.addEventListener === 'function') {
    targetEl.addEventListener('animationend', clear, { once: true });
  }
  targetEl._amShakeTimer = setTimeout(clear, 320);
}

/**
 * Refreshes scroll progress indicator and clears lingering interactive states when switching views.
 */
export function refreshMicroMotion() {
  scheduleScrollProgress();
}

/**
 * Attaches delegated Amicro hover, press, validation, and scroll micro-interactions.
 */
export function initMicroMotion({ sound = null, appShell = null, topbar = null } = {}) {
  soundRef = sound || soundRef;
  appShellRef = appShell || (typeof document !== 'undefined' ? document.querySelector('.app-shell') : null);
  topbarRef = topbar || (typeof document !== 'undefined' ? document.querySelector('.site-header') : null);

  if (typeof document === 'undefined' || bound) {
    scheduleScrollProgress();
    return;
  }
  bound = true;

  if (topbarRef && !topbarRef.querySelector('.am-scroll-progress')) {
    scrollBarEl = document.createElement('span');
    scrollBarEl.className = 'am-scroll-progress';
    scrollBarEl.setAttribute('aria-hidden', 'true');
    topbarRef.appendChild(scrollBarEl);
  }

  let activeMagnetic = null;
  let activeMagneticRect = null;
  let activeTilt = null;
  let activeTiltRect = null;
  let lastPointerEvt = null;
  let moveRaf = 0;

  const processPointerMove = () => {
    moveRaf = 0;
    const e = lastPointerEvt;
    if (!e || e.pointerType === 'touch' || isMotionDisabled()) return;
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const magBtn = target.closest(MAGNETIC_SELECTOR);
    const validMag = magBtn && !magBtn.disabled && !isInPlayingStage(magBtn) && !magBtn.closest('.play-hamburger-menu') ? magBtn : null;
    if (activeMagnetic && activeMagnetic !== validMag) {
      clearMagnetic(activeMagnetic);
      activeMagnetic = null;
      activeMagneticRect = null;
    }
    if (validMag) {
      if (activeMagnetic !== validMag || !activeMagneticRect) {
        activeMagneticRect = validMag.getBoundingClientRect();
      }
      const rect = activeMagneticRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        const relX = (e.clientX - rect.left) / rect.width;
        const relY = (e.clientY - rect.top) / rect.height;
        const dx = Math.max(-3.5, Math.min(3.5, (relX - 0.5) * 7));
        const dy = Math.max(-3.5, Math.min(3.5, (relY - 0.5) * 7));
        validMag.classList.add('is-am-magnetic');
        validMag.style.setProperty('--am-mx', `${dx.toFixed(2)}px`);
        validMag.style.setProperty('--am-my', `${dy.toFixed(2)}px`);
        activeMagnetic = validMag;
      }
    }

    const card = target.closest(TILT_CARD_SELECTOR);
    const validCard =
      card && !isInPlayingStage(card) && !card.classList.contains('is-stagger-in') && !card.classList.contains('is-animated')
        ? card
        : null;
    if (activeTilt && activeTilt !== validCard) {
      clearTilt(activeTilt);
      activeTilt = null;
      activeTiltRect = null;
    }
    if (validCard) {
      if (activeTilt !== validCard || !activeTiltRect) {
        activeTiltRect = validCard.getBoundingClientRect();
      }
      const rect = activeTiltRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const rx = (0.5 - relY) * 4.4;
        const ry = (relX - 0.5) * 4.8;
        validCard.classList.add('is-am-tilting');
        validCard.style.setProperty('--am-rx', `${rx.toFixed(2)}deg`);
        validCard.style.setProperty('--am-ry', `${ry.toFixed(2)}deg`);
        activeTilt = validCard;
      }
    }
  };

  document.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      lastPointerEvt = e;
      if (!moveRaf && typeof window !== 'undefined') {
        moveRaf = window.requestAnimationFrame(processPointerMove);
      }
    },
    { passive: true }
  );

  const resetAllHover = () => {
    if (activeMagnetic) {
      clearMagnetic(activeMagnetic);
      activeMagnetic = null;
      activeMagneticRect = null;
    }
    if (activeTilt) {
      clearTilt(activeTilt);
      activeTilt = null;
      activeTiltRect = null;
    }
  };

  document.addEventListener('pointerleave', resetAllHover);
  window.addEventListener('blur', resetAllHover);
  window.addEventListener('scroll', () => {
    activeMagneticRect = null;
    activeTiltRect = null;
  }, { passive: true });

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (isMotionDisabled()) return;
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const el = target.closest(RING_SELECTOR);
      if (!el || el.disabled || isInPlayingStage(el) || el.closest('[data-no-ring]')) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        el.style.setProperty('--am-ring-x', `${Math.max(0, Math.min(100, x)).toFixed(1)}%`);
        el.style.setProperty('--am-ring-y', `${Math.max(0, Math.min(100, y)).toFixed(1)}%`);
      }
      if (el._amRingTimer) {
        clearTimeout(el._amRingTimer);
        el._amRingTimer = null;
      }
      el.classList.remove('am-click-ring');
      void el.offsetWidth;
      el.classList.add('am-click-ring');
      const clearRing = () => {
        el.classList.remove('am-click-ring');
        if (el._amRingTimer) {
          clearTimeout(el._amRingTimer);
          el._amRingTimer = null;
        }
      };
      el.addEventListener('animationend', clearRing, { once: true });
      el._amRingTimer = setTimeout(clearRing, 300);
    },
    true
  );

  document.addEventListener(
    'invalid',
    (e) => {
      const target = e.target;
      if (!target) return;
      triggerInputShake(target);
      soundRef?.playError?.();
    },
    true
  );

  document.addEventListener(
    'toggle',
    (e) => {
      const details = e.target;
      if (!details || details.tagName !== 'DETAILS') return;
      if (details.open) {
        soundRef?.playDropdownOpen?.();
      } else {
        soundRef?.playDropdownClose?.();
      }
    },
    true
  );

  window.addEventListener('scroll', scheduleScrollProgress, { passive: true });
  window.addEventListener('resize', scheduleScrollProgress, { passive: true });
  scheduleScrollProgress();
}
