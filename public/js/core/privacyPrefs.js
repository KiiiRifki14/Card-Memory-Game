const ADS_CONSENT_KEY = 'meja-privacy-ads-consent';

function getConsentState() {
  try {
    return window.localStorage?.getItem(ADS_CONSENT_KEY) === 'essential_only'
      ? 'essential_only'
      : 'default';
  } catch {
    return 'default';
  }
}

function renderStatus(el) {
  if (!el) return;
  const state = getConsentState();
  el.textContent =
    state === 'essential_only'
      ? 'Status saat ini: Hanya penyimpanan esensial (pemuatan skrip iklan dinonaktifkan di browser ini).'
      : 'Status saat ini: Mode standar (preferensi permainan aktif; penayangan iklan mengikuti kebijakan halaman & kesiapan situs).';
}

export function initPrivacyPrefs() {
  const statusEl = document.getElementById('pref-status');
  const defaultBtn = document.getElementById('pref-ads-default');
  const essentialBtn = document.getElementById('pref-ads-essential');
  const clearBtn = document.getElementById('pref-clear-local');

  renderStatus(statusEl);

  defaultBtn?.addEventListener('click', () => {
    try {
      window.localStorage?.setItem(ADS_CONSENT_KEY, 'default');
      window.localStorage?.removeItem('meja-ads-disabled');
    } catch {
      // ignore storage errors
    }
    renderStatus(statusEl);
  });

  essentialBtn?.addEventListener('click', () => {
    try {
      window.localStorage?.setItem(ADS_CONSENT_KEY, 'essential_only');
    } catch {
      // ignore storage errors
    }
    renderStatus(statusEl);
  });

  clearBtn?.addEventListener('click', () => {
    try {
      window.localStorage?.clear();
      window.sessionStorage?.clear();
    } catch {
      // ignore storage errors
    }
    if (statusEl) {
      statusEl.textContent = 'Preferensi lokal browser telah dibersihkan.';
    }
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPrivacyPrefs, { once: true });
  } else {
    initPrivacyPrefs();
  }
}
