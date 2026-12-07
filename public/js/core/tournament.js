const STORAGE_KEY = 'meja-main-tournaments-v1';
const ADMIN_KEY_STORAGE = 'meja-main-trn-admin-key';
const POLL_INTERVAL_MS = 4000;
const DIRECTORY_POLL_MS = 30000;

function getAdminKey() {
  try {
    return sessionStorage.getItem(ADMIN_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

function setAdminKey(val) {
  try {
    if (val) sessionStorage.setItem(ADMIN_KEY_STORAGE, val);
    else sessionStorage.removeItem(ADMIN_KEY_STORAGE);
  } catch {
    // Ignore storage errors
  }
}

const STATUS_LABELS = {
  registration: 'Pendaftaran',
  active: 'Berlangsung',
  dispute_window: 'Masa Sanggah',
  payout_pending: 'Proses Hadiah',
  finished: 'Selesai'
};

const REASON_LABELS = {
  normal: 'Normal',
  wo: 'WO',
  timeout: 'Timeout',
  dispute_decision: 'Keputusan Panitia',
  dq: 'Diskualifikasi',
  bye: 'BYE'
};

const PAYOUT_STATUS_LABELS = {
  unpaid: 'Belum Diklaim',
  claim_sent: 'Tautan Klaim Terkirim',
  submitted: 'Data Rekening Diterima',
  paid: 'Hadiah Sudah Dibayar'
};

function readStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function getSavedEntry(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return null;
  const all = readStore();
  return all[clean] || null;
}

function saveEntry(code, patch) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  const all = readStore();
  const prev = all[clean] || {};
  all[clean] = { ...prev, ...patch, updatedAt: Date.now() };
  const keys = Object.keys(all);
  if (keys.length > 20) {
    keys.sort((a, b) => (all[a]?.updatedAt || 0) - (all[b]?.updatedAt || 0));
    for (const oldKey of keys.slice(0, keys.length - 20)) {
      delete all[oldKey];
    }
  }
  writeStore(all);
}

function removeSavedEntry(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  const all = readStore();
  delete all[clean];
  writeStore(all);
}

function normalizeTournamentCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const LETTERS_ONLY_RE = /^[A-Za-z]+(?:\s[A-Za-z]+)*$/;
const DIGITS_ONLY_RE = /^[0-9]+$/;

function bindDigitsOnlyInput(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('beforeinput', (e) => {
    if (e.isComposing || typeof e.data !== 'string') return;
    if (/[^0-9]/.test(e.data)) {
      e.preventDefault();
    }
  });
  inputEl.addEventListener('input', () => {
    const cleaned = inputEl.value.replace(/[^0-9]+/g, '');
    if (inputEl.value !== cleaned) {
      inputEl.value = cleaned;
    }
  });
}

function bindLettersOnlyInput(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('beforeinput', (e) => {
    if (e.isComposing || typeof e.data !== 'string') return;
    if (/[^A-Za-z ]/.test(e.data)) {
      e.preventDefault();
    }
  });
  inputEl.addEventListener('input', () => {
    const cleaned = inputEl.value.replace(/[^A-Za-z ]+/g, '').replace(/\s{2,}/g, ' ');
    if (inputEl.value !== cleaned) {
      inputEl.value = cleaned;
    }
  });
  inputEl.addEventListener('blur', () => {
    const trimmed = inputEl.value.replace(/[^A-Za-z ]+/g, '').replace(/\s+/g, ' ').trim();
    if (inputEl.value !== trimmed) {
      inputEl.value = trimmed;
    }
  });
}

function makeEl(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function formatDateTime(ts) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return '-';
  try {
    return new Date(num).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '-';
  }
}

async function apiRequest(url, { method = 'GET', body = null, hostToken = '', playerToken = '', adminKey = '' } = {}) {
  const headers = {};
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (hostToken) headers['X-Host-Token'] = hostToken;
  if (playerToken) headers['X-Player-Token'] = playerToken;
  const resolvedAdmin = adminKey || getAdminKey();
  if (resolvedAdmin) headers['X-Admin-Key'] = resolvedAdmin;

  const res = await fetch(url, {
    method,
    headers,
    cache: 'no-store',
    body: body !== null ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Permintaan gagal (${res.status}).`);
    err.status = res.status;
    err.code = data?.code || 'HTTP_ERROR';
    throw err;
  }
  return data;
}

export function initTournamentModule(bridge) {
  const els = {
    backBtn: document.getElementById('trn-back-btn'),
    backHubBtn: document.getElementById('trn-back-hub-btn'),
    crumb: document.getElementById('trn-crumb'),
    hero: document.getElementById('trn-hero'),
    lookupForm: document.getElementById('trn-code-lookup-form'),
    lookupCode: document.getElementById('trn-lookup-code'),
    lookupSubmitBtn: document.getElementById('trn-lookup-submit-btn'),
    homePanel: document.getElementById('trn-home-panel'),
    detailPanel: document.getElementById('trn-detail-panel'),
    adminPanel: document.getElementById('trn-admin-panel'),
    adminCloseBtn: document.getElementById('trn-admin-close-btn'),
    adminAuthForm: document.getElementById('trn-admin-auth-form'),
    adminKeyInput: document.getElementById('trn-admin-key-input'),
    adminAuthBtn: document.getElementById('trn-admin-auth-btn'),
    tabListPanel: document.getElementById('trn-tab-list-panel'),
    savedWrap: document.getElementById('trn-saved-wrap'),
    savedChips: document.getElementById('trn-saved-chips'),
    statusFilterBtns: Array.from(document.querySelectorAll('.trn-status-filter-btn')),
    filterGame: document.getElementById('trn-filter-game'),
    refreshListBtn: document.getElementById('trn-refresh-list-btn'),
    publicList: document.getElementById('trn-public-list'),

    createForm: document.getElementById('trn-create-form'),
    createTitle: document.getElementById('trn-create-title'),
    createHost: document.getElementById('trn-create-host'),
    createGame: document.getElementById('trn-create-game'),
    createFormat: document.getElementById('trn-create-format'),
    createMin: document.getElementById('trn-create-min'),
    createMax: document.getElementById('trn-create-max'),
    createTableSizeWrap: document.getElementById('trn-create-tablesize-wrap'),
    createTableSize: document.getElementById('trn-create-tablesize'),
    createRoundsWrap: document.getElementById('trn-create-rounds-wrap'),
    createRounds: document.getElementById('trn-create-rounds'),
    createPrize: document.getElementById('trn-create-prize'),
    createPrizeSource: document.getElementById('trn-create-prize-source'),
    createSchedule: document.getElementById('trn-create-schedule'),
    createDisputeHours: document.getElementById('trn-create-dispute-hours'),
    createVisibility: document.getElementById('trn-create-visibility'),
    createPrizeReady: document.getElementById('trn-create-prize-ready'),
    createRules: document.getElementById('trn-create-rules'),
    createSubmitBtn: document.getElementById('trn-create-submit-btn'),

    detailStatus: document.getElementById('trn-detail-status'),
    detailGame: document.getElementById('trn-detail-game'),
    detailFormat: document.getElementById('trn-detail-format'),
    detailPrize: document.getElementById('trn-detail-prize'),
    detailPrizeReady: document.getElementById('trn-detail-prize-ready'),
    detailTitle: document.getElementById('trn-detail-title'),
    detailMeta: document.getElementById('trn-detail-meta'),
    detailSchedule: document.getElementById('trn-detail-schedule'),
    detailRules: document.getElementById('trn-detail-rules'),
    detailCode: document.getElementById('trn-detail-code'),
    copyLinkBtn: document.getElementById('trn-copy-link-btn'),
    hostKeyBtn: document.getElementById('trn-host-key-btn'),
    detailRefreshBtn: document.getElementById('trn-detail-refresh-btn'),
    detailBackBtn: document.getElementById('trn-detail-back-btn'),
    hostTokenBox: document.getElementById('trn-host-token-box'),
    hostTokenInput: document.getElementById('trn-host-token-input'),
    applyHostTokenBtn: document.getElementById('trn-apply-host-token-btn'),
    copyHostTokenBtn: document.getElementById('trn-copy-host-token-btn'),

    detailTabBtns: Array.from(document.querySelectorAll('[data-trn-tab]')),
    tabCountPeserta: document.getElementById('trn-tab-count-peserta'),
    subPanels: {
      ringkasan: document.getElementById('trn-panel-ringkasan'),
      peserta: document.getElementById('trn-panel-peserta'),
      bagan: document.getElementById('trn-panel-bagan'),
      hasil: document.getElementById('trn-panel-hasil'),
      hadiah: document.getElementById('trn-panel-hadiah')
    },

    disputeBanner: document.getElementById('trn-dispute-banner'),
    nextMatchCard: document.getElementById('trn-next-match-card'),
    nextMatchTitle: document.getElementById('trn-next-match-title'),
    nextMatchSub: document.getElementById('trn-next-match-sub'),
    nextMatchActions: document.getElementById('trn-next-match-actions'),

    myTicketCard: document.getElementById('trn-my-ticket-card'),
    myDisplayName: document.getElementById('trn-my-display-name'),
    myParticipantCode: document.getElementById('trn-my-participant-code'),
    leaveBtn: document.getElementById('trn-leave-btn'),

    regCard: document.getElementById('trn-reg-card'),
    regPane: document.getElementById('trn-reg-pane'),
    otpStep1Form: document.getElementById('trn-otp-step1-form'),
    regFullName: document.getElementById('trn-reg-fullname'),
    regDisplayName: document.getElementById('trn-reg-displayname'),
    regEmail: document.getElementById('trn-reg-email'),
    regWa: document.getElementById('trn-reg-wa'),
    regAge: document.getElementById('trn-reg-age'),
    regRules: document.getElementById('trn-reg-rules'),
    otpRequestBtn: document.getElementById('trn-otp-request-btn'),

    otpStep2Form: document.getElementById('trn-otp-step2-form'),
    otpSentInfo: document.getElementById('trn-otp-sent-info'),
    otpCodeInput: document.getElementById('trn-otp-code'),
    otpVerifyBtn: document.getElementById('trn-otp-verify-btn'),
    otpResendBtn: document.getElementById('trn-otp-resend-btn'),
    otpBackBtn: document.getElementById('trn-otp-back-btn'),
    otpHelpBtn: document.getElementById('trn-otp-help-btn'),
    otpHelpBox: document.getElementById('trn-otp-help-box'),

    authCodePane: document.getElementById('trn-auth-code-pane'),
    authCodeForm: document.getElementById('trn-auth-code-form'),
    authParticipantCode: document.getElementById('trn-auth-participant-code'),
    authCodeBtn: document.getElementById('trn-auth-code-btn'),

    hostRegControls: document.getElementById('trn-host-reg-controls'),
    startBtn: document.getElementById('trn-start-btn'),
    deleteBtn: document.getElementById('trn-delete-btn'),
    hostAddForm: document.getElementById('trn-host-add-form'),
    hostAddName: document.getElementById('trn-host-add-name'),
    hostAddContact: document.getElementById('trn-host-add-contact'),
    hostAddBtn: document.getElementById('trn-host-add-btn'),

    rosterCount: document.getElementById('trn-roster-count'),
    rosterList: document.getElementById('trn-roster-list'),

    standingsWrap: document.getElementById('trn-standings-wrap'),
    standingsBody: document.getElementById('trn-standings-body'),
    stageTitle: document.getElementById('trn-stage-title'),
    drawProofPill: document.getElementById('trn-draw-proof-pill'),
    stageHint: document.getElementById('trn-stage-hint'),
    bracketGrid: document.getElementById('trn-bracket-grid'),
    pointsRounds: document.getElementById('trn-points-rounds'),

    resultsCount: document.getElementById('trn-results-count'),
    resultsList: document.getElementById('trn-results-list'),

    podiumCard: document.getElementById('trn-podium-card'),
    podiumGrid: document.getElementById('trn-podium-grid'),
    payoutBox: document.getElementById('trn-payout-box'),
    copyWinnerBtn: document.getElementById('trn-copy-winner-btn'),

    claimCard: document.getElementById('trn-claim-card'),
    claimForm: document.getElementById('trn-claim-form'),
    claimMethod: document.getElementById('trn-claim-method'),
    claimProvider: document.getElementById('trn-claim-provider'),
    claimAccount: document.getElementById('trn-claim-account'),
    claimHolder: document.getElementById('trn-claim-holder'),
    claimSubmitBtn: document.getElementById('trn-claim-submit-btn'),

    adminPayoutBox: document.getElementById('trn-admin-payout-box'),
    sendClaimBtn: document.getElementById('trn-send-claim-btn'),
    viewPayoutBtn: document.getElementById('trn-view-payout-btn'),
    adminPayoutDetail: document.getElementById('trn-admin-payout-detail'),
    markPaidForm: document.getElementById('trn-mark-paid-form'),
    paidProofNote: document.getElementById('trn-paid-proof-note'),
    markPaidBtn: document.getElementById('trn-mark-paid-btn'),

    rulesFullText: document.getElementById('trn-rules-full-text'),
    adminAuditCard: document.getElementById('trn-admin-audit-card'),
    auditLog: document.getElementById('trn-audit-log'),

    returnBanner: document.getElementById('trn-return-banner'),
    returnLabel: document.getElementById('trn-return-label'),
    returnBtn: document.getElementById('trn-return-btn')
  };

  const state = {
    activeView: false,
    activeDetailTab: 'ringkasan',
    statusFilter: '',
    currentCode: null,
    tournament: null,
    isHost: false,
    viewerParticipantId: null,
    pollTimer: null,
    directoryTimer: null,
    otpCountdownTimer: null,
    pendingOtp: null,
    activeClaimToken: '',
    activeMatchTournamentCode: null
  };

  const customSelectRegistry = new Map();

  function animatePanel(node) {
    if (!node || node.hidden) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;
    node.classList.remove('is-panel-entering');
    void node.offsetWidth;
    node.classList.add('is-panel-entering');
  }

  function setButtonLoading(btn, isLoading, loadingLabel = '') {
    if (!btn) return;
    if (isLoading) {
      if (!btn.dataset.origLabel) {
        btn.dataset.origLabel = btn.textContent;
      }
      btn.disabled = true;
      btn.classList.add('is-loading');
      if (loadingLabel) {
        btn.textContent = loadingLabel;
      }
    } else {
      btn.disabled = false;
      btn.classList.remove('is-loading');
      if (btn.dataset.origLabel) {
        btn.textContent = btn.dataset.origLabel;
        delete btn.dataset.origLabel;
      }
    }
  }

  function renderPublicSkeleton(count = 3) {
    if (!els.publicList) return;
    els.publicList.replaceChildren();
    for (let i = 0; i < count; i += 1) {
      const card = makeEl('div', 'trn-skeleton-card');
      card.setAttribute('aria-hidden', 'true');
      const pills = makeEl('div', 'trn-skeleton-pills');
      pills.append(makeEl('div', 'trn-skeleton-pill'), makeEl('div', 'trn-skeleton-pill'));
      card.append(
        pills,
        makeEl('div', 'trn-skeleton-line is-title'),
        makeEl('div', 'trn-skeleton-line is-md'),
        makeEl('div', 'trn-skeleton-line is-sm')
      );
      els.publicList.appendChild(card);
    }
  }

  function closeAllCustomSelects(except = null) {
    for (const [el, ctrl] of customSelectRegistry.entries()) {
      if (el !== except) ctrl.close();
    }
  }

  function enhanceCustomSelect(selectEl, { compact = false } = {}) {
    if (!selectEl) return null;
    if (customSelectRegistry.has(selectEl)) {
      const existing = customSelectRegistry.get(selectEl);
      existing.sync();
      return existing;
    }

    const wrapper = makeEl('div', `trn-select${compact ? ' is-compact' : ''}`);
    selectEl.parentNode.insertBefore(wrapper, selectEl);
    wrapper.appendChild(selectEl);
    selectEl.classList.add('trn-native-select-hidden');
    selectEl.tabIndex = -1;
    selectEl.setAttribute('aria-hidden', 'true');

    const trigger = makeEl('button', 'trn-select-trigger');
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const labelSpan = makeEl('span', 'trn-select-value');
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chevron.setAttribute('class', 'trn-select-chevron');
    chevron.setAttribute('width', '14');
    chevron.setAttribute('height', '14');
    chevron.setAttribute('viewBox', '0 0 24 24');
    chevron.setAttribute('fill', 'none');
    chevron.setAttribute('stroke', 'currentColor');
    chevron.setAttribute('stroke-width', '2.5');
    chevron.setAttribute('stroke-linecap', 'round');
    chevron.setAttribute('stroke-linejoin', 'round');
    chevron.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M6 9l6 6 6-6');
    chevron.appendChild(path);

    trigger.append(labelSpan, chevron);

    const menu = makeEl('div', 'trn-select-menu');
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;

    wrapper.append(trigger, menu);

    const close = () => {
      wrapper.classList.remove('is-open');
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    };

    const sync = () => {
      const options = Array.from(selectEl.options || []);
      const selectedOpt = options.find((o) => o.value === selectEl.value) || options[0];
      labelSpan.textContent = selectedOpt ? selectedOpt.textContent : '';
      menu.replaceChildren();

      for (const opt of options) {
        const isSelected = opt.value === selectEl.value;
        const optBtn = makeEl(
          'button',
          `trn-select-option${isSelected ? ' is-selected' : ''}`
        );
        optBtn.type = 'button';
        optBtn.setAttribute('role', 'option');
        optBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        optBtn.disabled = Boolean(opt.disabled);

        const textSpan = makeEl('span', '', opt.textContent);
        optBtn.appendChild(textSpan);
        if (isSelected) {
          optBtn.appendChild(makeEl('span', 'trn-select-check', '✓'));
        }

        optBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (opt.disabled) return;
          bridge.playClickSound?.();
          if (selectEl.value !== opt.value) {
            selectEl.value = opt.value;
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          }
          sync();
          close();
        });

        menu.appendChild(optBtn);
      }
    };

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      closeAllCustomSelects(selectEl);
      if (willOpen) {
        sync();
        wrapper.classList.add('is-open');
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
      } else {
        close();
      }
    });

    selectEl.addEventListener('change', sync);

    const ctrl = { sync, close };
    customSelectRegistry.set(selectEl, ctrl);
    sync();
    return ctrl;
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    if (!state.activeView || !state.currentCode) return;
    state.pollTimer = setInterval(() => {
      if (!state.activeView || !state.currentCode || document.hidden) return;
      loadDetail(state.currentCode, { silent: true });
    }, POLL_INTERVAL_MS);
  }

  function stopDirectoryPolling() {
    if (state.directoryTimer) {
      clearInterval(state.directoryTimer);
      state.directoryTimer = null;
    }
  }

  function startDirectoryPolling() {
    stopDirectoryPolling();
    if (!state.activeView || state.currentCode) return;
    state.directoryTimer = setInterval(() => {
      if (!state.activeView || state.currentCode || document.hidden) return;
      refreshPublicList({ silent: true });
    }, DIRECTORY_POLL_MS);
  }

  function clearOtpState() {
    if (state.otpCountdownTimer) {
      clearInterval(state.otpCountdownTimer);
      state.otpCountdownTimer = null;
    }
    state.pendingOtp = null;
    if (els.otpStep1Form) {
      els.otpStep1Form.hidden = false;
      animatePanel(els.otpStep1Form);
    }
    if (els.otpStep2Form) els.otpStep2Form.hidden = true;
    if (els.otpCodeInput) els.otpCodeInput.value = '';
    if (els.otpHelpBox) els.otpHelpBox.hidden = true;
  }

  function startOtpResendCountdown() {
    if (state.otpCountdownTimer) {
      clearInterval(state.otpCountdownTimer);
      state.otpCountdownTimer = null;
    }
    const tick = () => {
      if (!els.otpResendBtn || !state.pendingOtp) return;
      const secs = Math.max(0, Math.ceil((state.pendingOtp.resendUntil - Date.now()) / 1000));
      if (secs > 0) {
        els.otpResendBtn.disabled = true;
        els.otpResendBtn.textContent = `Kirim Ulang (${secs}s)`;
      } else {
        els.otpResendBtn.disabled = false;
        els.otpResendBtn.textContent = 'Kirim Ulang OTP';
        clearInterval(state.otpCountdownTimer);
        state.otpCountdownTimer = null;
      }
    };
    tick();
    state.otpCountdownTimer = setInterval(tick, 1000);
  }

  function setDetailTab(tabName) {
    const validTabs = ['ringkasan', 'peserta', 'bagan', 'hasil', 'hadiah'];
    const target = validTabs.includes(tabName) ? tabName : 'ringkasan';
    state.activeDetailTab = target;
    for (const btn of els.detailTabBtns) {
      const isActive = btn.dataset.trnTab === target;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    }
    for (const [key, panel] of Object.entries(els.subPanels)) {
      if (panel) {
        const show = key === target;
        panel.hidden = !show;
        if (show) animatePanel(panel);
      }
    }
  }

  function syncCreateFormOptions() {
    if (!els.createGame || !els.createFormat || !els.createMax) return;
    const isCatur = els.createGame.value === 'catur';
    const pointsOpt = els.createFormat.querySelector('option[value="points"]');
    if (pointsOpt) {
      pointsOpt.disabled = isCatur;
    }
    if (isCatur) {
      els.createFormat.value = 'bracket';
    }
    const isPoints = els.createFormat.value === 'points';
    if (els.createTableSizeWrap) els.createTableSizeWrap.hidden = !isPoints;
    if (els.createRoundsWrap) els.createRoundsWrap.hidden = !isPoints;

    const prevMax = els.createMax.value;
    const allowed = isPoints ? [4, 6, 8, 12, 16] : [4, 8, 16, 32];
    els.createMax.replaceChildren();
    for (const count of allowed) {
      const opt = document.createElement('option');
      opt.value = String(count);
      opt.textContent = `${count} Peserta`;
      els.createMax.appendChild(opt);
    }
    els.createMax.value = allowed.includes(Number(prevMax)) ? prevMax : '8';
    customSelectRegistry.get(els.createFormat)?.sync();
    customSelectRegistry.get(els.createMax)?.sync();
  }

  function syncAdminPanelUi(verified) {
    if (els.adminAuthForm) {
      els.adminAuthForm.hidden = Boolean(verified);
      if (!verified) animatePanel(els.adminAuthForm);
    }
    if (els.createForm) {
      els.createForm.hidden = !verified;
      if (verified) animatePanel(els.createForm);
    }
  }

  async function verifyAndUnlockAdmin(rawKey, { silent = false } = {}) {
    const clean = String(rawKey || '').trim();
    if (!clean) {
      syncAdminPanelUi(false);
      return false;
    }
    try {
      await apiRequest('/api/tournaments/admin/check', { adminKey: clean });
      setAdminKey(clean);
      syncAdminPanelUi(true);
      if (!silent) {
        bridge.showAlert?.('Mode Owner aktif! Silakan buat turnamen.', 'info', 3500);
      }
      return true;
    } catch (err) {
      setAdminKey('');
      syncAdminPanelUi(false);
      if (!silent) bridge.showAlert?.(err.message);
      return false;
    }
  }

  function renderSavedChips() {
    if (!els.savedWrap || !els.savedChips) return;
    const all = readStore();
    const entries = Object.entries(all)
      .filter(([, info]) => Boolean(info?.hostToken || info?.playerToken))
      .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
    if (entries.length === 0) {
      els.savedWrap.hidden = true;
      els.savedChips.replaceChildren();
      return;
    }
    els.savedWrap.hidden = false;
    els.savedChips.replaceChildren();
    for (const [code, info] of entries) {
      const btn = makeEl('button', 'trn-saved-chip');
      btn.type = 'button';
      const label = makeEl('span', '', `${info.title || 'Turnamen'} (${code})`);
      const role = makeEl('span', `trn-saved-role ${info.hostToken ? 'is-host' : ''}`, info.hostToken ? 'Panitia' : 'Peserta');
      btn.append(label, role);
      btn.addEventListener('click', () => {
        bridge.playClickSound?.();
        openByCode(code);
      });
      els.savedChips.appendChild(btn);
    }
  }

  function syncFilterGameOptions(availableGames = []) {
    if (!els.filterGame) return;
    const current = els.filterGame.value || '';
    const optionsList = [{ gameId: '', gameName: 'Semua Game' }];
    const seen = new Set(['']);
    for (const g of availableGames) {
      const id = g?.id || g?.gameId;
      const name = g?.name || g?.gameName || id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      optionsList.push({ gameId: id, gameName: Number.isFinite(g?.count) ? `${name} (${g.count})` : name });
    }
    els.filterGame.replaceChildren();
    for (const item of optionsList) {
      const opt = document.createElement('option');
      opt.value = item.gameId;
      opt.textContent = item.gameName;
      els.filterGame.appendChild(opt);
    }
    els.filterGame.value = seen.has(current) ? current : '';
    customSelectRegistry.get(els.filterGame)?.sync();
  }

  async function refreshPublicList({ silent = false } = {}) {
    if (!els.publicList) return;
    if (!silent) {
      renderPublicSkeleton(3);
      setButtonLoading(els.refreshListBtn, true, 'Memuat...');
    }
    const params = new URLSearchParams();
    const game = els.filterGame?.value || '';
    if (game) params.set('game', game);
    if (state.statusFilter) params.set('status', state.statusFilter);
    const qs = params.toString() ? `?${params.toString()}` : '';
    try {
      const data = await apiRequest(`/api/tournaments${qs}`);
      if (Array.isArray(data.availableGames)) {
        syncFilterGameOptions(data.availableGames);
      }
      renderPublicList(data.tournaments || [], { animate: !silent });
    } catch (err) {
      if (!silent) {
        els.publicList.replaceChildren();
        bridge.showAlert?.(err.message);
      }
    } finally {
      if (!silent) {
        setButtonLoading(els.refreshListBtn, false);
      }
    }
  }

  function renderPublicList(items, { animate = true } = {}) {
    if (!els.publicList) return;
    els.publicList.replaceChildren();
    if (!items.length) {
      const emptyBox = makeEl('div', 'trn-empty');
      emptyBox.appendChild(
        makeEl('p', '', 'Belum ada turnamen publik sesuai filter saat ini. Pantau terus atau masukkan kode turnamen dari panitia!')
      );
      els.publicList.appendChild(emptyBox);
      return;
    }
    for (const [idx, item] of items.entries()) {
      const card = makeEl('article', animate ? 'trn-card is-animated' : 'trn-card');
      if (animate) {
        card.style.setProperty('--stagger-i', String(idx));
      }
      const top = makeEl('div', 'trn-card-top');
      const statusClass =
        item.status === 'active' || item.status === 'dispute_window' || item.status === 'payout_pending'
          ? 'is-active'
          : item.status === 'finished'
          ? 'is-finished'
          : '';
      top.append(
        makeEl('span', `trn-status-pill ${statusClass}`, STATUS_LABELS[item.status] || item.status),
        makeEl('span', 'trn-prize-pill', `Hadiah: ${item.prize}`)
      );

      const title = makeEl('h4', '', item.title);
      const meta = makeEl('div', 'trn-card-meta');
      const fmtLabel = item.format === 'points' ? `Grup Poin (${item.totalRounds} Ronde)` : 'Bracket 1v1';
      meta.append(
        makeEl('span', 'trn-meta-pill', item.gameName || item.gameId),
        makeEl('span', 'trn-meta-pill', fmtLabel),
        makeEl('span', 'trn-meta-pill', `${item.participantCount}/${item.maxPlayers} Peserta`)
      );
      if (item.prizeReady) {
        meta.appendChild(makeEl('span', 'trn-escrow-pill', 'Hadiah Siap'));
      }

      const foot = makeEl('div', 'trn-card-foot');
      const footText = item.scheduleText
        ? `${item.scheduleText} (${item.code})`
        : `Panitia: ${item.hostName} (${item.code})`;
      foot.append(makeEl('small', '', footText));
      const openBtn = makeEl('button', 'btn btn-brass btn-compact', 'Buka');
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => {
        bridge.playClickSound?.();
        openByCode(item.code);
      });
      foot.appendChild(openBtn);

      card.append(top, title, meta, foot);
      els.publicList.appendChild(card);
    }
  }

  function syncTournamentChrome() {
    const inDetail = Boolean(state.currentCode);
    if (els.hero) els.hero.hidden = inDetail;

    if (inDetail) {
      if (els.backBtn) els.backBtn.textContent = '‹ Daftar Turnamen';
      if (els.backHubBtn) els.backHubBtn.hidden = true;
      if (els.crumb) {
        els.crumb.textContent = 'Mini Turnamen / ';
        els.crumb.appendChild(makeEl('strong', '', state.tournament?.title || state.currentCode || 'Detail'));
      }
      return;
    }

    const prevLabel = bridge.getPreviousViewLabel?.() || 'Beranda';
    if (els.backBtn) {
      els.backBtn.textContent = prevLabel === 'Kembali' ? '‹ Kembali' : `‹ ${prevLabel}`;
    }
    if (els.backHubBtn) {
      els.backHubBtn.hidden = prevLabel === 'Pilih Game';
    }
    if (els.crumb) {
      els.crumb.textContent = 'Meja Main / ';
      els.crumb.appendChild(makeEl('strong', '', 'Mini Turnamen'));
    }
  }

  function showHomeMode({ fromPopState = false } = {}) {
    const wasDetail = Boolean(els.homePanel?.hidden);
    state.currentCode = null;
    state.tournament = null;
    state.activeClaimToken = '';
    clearOtpState();
    stopPolling();
    if (els.homePanel) {
      els.homePanel.hidden = false;
      if (wasDetail) animatePanel(els.homePanel);
    }
    if (els.detailPanel) els.detailPanel.hidden = true;
    syncTournamentChrome();
    if (wasDetail && !fromPopState) {
      bridge.replaceSubHistory?.({ view: 'tournament', subView: 'home', code: '' });
    }
    renderSavedChips();
    refreshPublicList();
    startDirectoryPolling();
  }

  function showDetailMode() {
    const wasHidden = Boolean(els.detailPanel?.hidden);
    stopDirectoryPolling();
    if (els.homePanel) els.homePanel.hidden = true;
    if (els.detailPanel) {
      els.detailPanel.hidden = false;
      if (wasHidden) animatePanel(els.detailPanel);
    }
    syncTournamentChrome();
  }

  async function loadDetail(code, { silent = false, pushHistory = false } = {}) {
    const clean = normalizeTournamentCode(code);
    if (!clean) return false;
    const saved = getSavedEntry(clean);
    if (!silent) {
      setButtonLoading(els.detailRefreshBtn, true, 'Menyegarkan...');
    }
    try {
      const data = await apiRequest(`/api/tournaments/${encodeURIComponent(clean)}`, {
        hostToken: saved?.hostToken || '',
        playerToken: saved?.playerToken || ''
      });
      state.currentCode = clean;
      state.tournament = data.tournament;
      state.isHost = Boolean(data.isHost);
      state.viewerParticipantId = data.viewerParticipantId || null;
      if (saved) {
        saveEntry(clean, {
          title: data.tournament.title,
          gameId: data.tournament.gameId
        });
      }
      showDetailMode();
      renderDetail({ animate: !silent });
      if (pushHistory) {
        bridge.pushSubHistory?.({ view: 'tournament', subView: 'detail', code: clean });
      }
      startPolling();
      return true;
    } catch (err) {
      if (!silent) {
        bridge.showAlert?.(err.message);
      }
      if (err.status === 404) {
        removeSavedEntry(clean);
        showHomeMode();
      }
      return false;
    } finally {
      if (!silent) {
        setButtonLoading(els.detailRefreshBtn, false);
      }
    }
  }

  function getParticipantMap(t) {
    return new Map((t?.participants || []).map((p) => [p.id, p]));
  }

  function getViewerName(t) {
    const map = getParticipantMap(t);
    if (state.viewerParticipantId && map.has(state.viewerParticipantId)) {
      const p = map.get(state.viewerParticipantId);
      return p.displayName || p.name;
    }
    const saved = getSavedEntry(t.code);
    if (saved?.playerName) return saved.playerName;
    if (state.isHost) return t.hostName || 'Panitia';
    return 'Pemain';
  }

  function renderNextMatch(t, byId) {
    if (!els.nextMatchCard || !els.nextMatchActions) return;
    if (!state.viewerParticipantId || (t.status !== 'active' && t.status !== 'dispute_window')) {
      els.nextMatchCard.hidden = true;
      return;
    }
    const nextMatch = (t.matches || []).find(
      (m) =>
        (m.status === 'ready' || m.status === 'disputed') &&
        Array.isArray(m.playerIds) &&
        m.playerIds.includes(state.viewerParticipantId)
    );
    if (!nextMatch) {
      els.nextMatchCard.hidden = true;
      return;
    }
    els.nextMatchCard.hidden = false;
    const roundTitle = getRoundTitle(t, nextMatch.round);
    const label = t.format === 'bracket' ? `Match #${nextMatch.matchNumber}` : `Meja #${nextMatch.matchNumber}`;
    const opponents = nextMatch.playerIds
      .filter((pid) => pid && pid !== state.viewerParticipantId)
      .map((pid) => byId.get(pid)?.name || 'Peserta');

    if (els.nextMatchTitle) {
      els.nextMatchTitle.textContent = `${roundTitle} - ${label}`;
    }
    const checkedIn = Array.isArray(nextMatch.checkedInPlayerIds) && nextMatch.checkedInPlayerIds.includes(state.viewerParticipantId);
    if (els.nextMatchSub) {
      const oppText = opponents.length ? `Lawan: ${opponents.join(', ')}` : 'Menunggu lawan';
      const ciText = nextMatch.status === 'disputed' ? 'Sedang disengketakan' : checkedIn ? 'Check-in selesai' : 'Belum check-in';
      els.nextMatchSub.textContent = `${oppText} | ${ciText}`;
    }

    els.nextMatchActions.replaceChildren();
    if (nextMatch.status === 'ready' && !checkedIn) {
      const ciBtn = makeEl('button', 'btn btn-brass btn-compact', 'Check-in Siap');
      ciBtn.type = 'button';
      ciBtn.addEventListener('click', async () => {
        ciBtn.disabled = true;
        await handleCheckInMatch(t, nextMatch);
        ciBtn.disabled = false;
      });
      els.nextMatchActions.appendChild(ciBtn);
    }
    if (nextMatch.status === 'ready') {
      const roomBtn = makeEl('button', 'btn btn-forest btn-compact', nextMatch.roomCode ? `Masuk Meja (${nextMatch.roomCode})` : 'Buka Meja');
      roomBtn.type = 'button';
      roomBtn.addEventListener('click', async () => {
        roomBtn.disabled = true;
        await handleLaunchMatch(t, nextMatch);
        roomBtn.disabled = false;
      });
      els.nextMatchActions.appendChild(roomBtn);
    }
    const toBaganBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Buka Bagan');
    toBaganBtn.type = 'button';
    toBaganBtn.addEventListener('click', () => {
      bridge.playClickSound?.();
      setDetailTab('bagan');
    });
    els.nextMatchActions.appendChild(toBaganBtn);
  }

  function renderMyTicketAndRegistration(t, byId) {
    const isReg = t.status === 'registration';
    const viewer = state.viewerParticipantId ? byId.get(state.viewerParticipantId) : null;
    const saved = getSavedEntry(t.code);

    if (els.myTicketCard) {
      els.myTicketCard.hidden = !viewer;
      if (viewer) {
        if (els.myDisplayName) els.myDisplayName.textContent = viewer.displayName || viewer.name;
        if (els.myParticipantCode) {
          els.myParticipantCode.textContent = saved?.participantCode || 'Tersimpan di Email Konfirmasi';
        }
        if (els.leaveBtn) els.leaveBtn.hidden = !isReg;
      }
    }

    if (els.disputeBanner) {
      if (t.status === 'dispute_window') {
        els.disputeBanner.hidden = false;
        els.disputeBanner.textContent = `Turnamen memasuki Masa Sanggah sebelum pengesahan juara final (${formatDateTime(t.disputeWindowEndsAt)}). Peserta masih bisa melaporkan keberatan pada tab Bagan.`;
      } else {
        els.disputeBanner.hidden = true;
      }
    }

    const showRegCard = isReg || state.isHost;
    if (els.regCard) els.regCard.hidden = !showRegCard;
    if (!showRegCard) return;

    const alreadyJoined = Boolean(viewer);
    const isFull = t.participantCount >= t.maxPlayers;

    if (els.regPane) {
      els.regPane.hidden = !isReg || alreadyJoined;
    }
    if (els.authCodePane) {
      els.authCodePane.hidden = alreadyJoined && !state.isHost;
    }
    if (els.authCodeForm) {
      els.authCodeForm.hidden = alreadyJoined;
    }
    if (els.otpRequestBtn) {
      els.otpRequestBtn.disabled = isFull;
      els.otpRequestBtn.textContent = isFull ? 'Kuota Turnamen Penuh' : 'Kirim Kode OTP ke Email';
    }

    if (els.hostRegControls) {
      els.hostRegControls.hidden = !state.isHost;
    }
    if (els.startBtn) {
      const minNeed = Number(t.minPlayers || 2);
      els.startBtn.hidden = !isReg;
      els.startBtn.disabled = t.participantCount < minNeed;
      els.startBtn.textContent =
        t.participantCount < minNeed
          ? `Tunggu Peserta (${t.participantCount}/${minNeed} min)`
          : `Mulai Turnamen (${t.participantCount} Peserta)`;
    }
    if (els.hostAddForm) {
      els.hostAddForm.hidden = !isReg || !state.isHost;
    }
  }

  function renderRoster(t, { animate = false } = {}) {
    if (els.tabCountPeserta) {
      els.tabCountPeserta.textContent = String(t.participantCount || 0);
    }
    if (els.rosterCount) {
      els.rosterCount.textContent = `${t.participantCount} / ${t.maxPlayers}`;
    }
    if (!els.rosterList) return;
    els.rosterList.replaceChildren();
    if (!t.participants || !t.participants.length) {
      els.rosterList.appendChild(
        makeEl('li', 'trn-empty', 'Belum ada peserta terverifikasi. Bagikan Link Undangan untuk mulai mendaftar!')
      );
      return;
    }

    for (const [idx, p] of t.participants.entries()) {
      const li = makeEl('li', animate ? 'trn-roster-item is-animated' : 'trn-roster-item');
      if (animate) li.style.setProperty('--stagger-i', String(idx));
      const meta = makeEl('div', 'trn-roster-meta');
      const baseName = p.displayName || p.name;
      const titleText = p.id === state.viewerParticipantId ? `${idx + 1}. ${baseName} (Kamu)` : `${idx + 1}. ${baseName}`;
      const headRow = makeEl('div', 'trn-roster-title-row');
      headRow.appendChild(makeEl('strong', '', titleText));
      if (p.wins > 0 || p.losses > 0) {
        headRow.appendChild(makeEl('span', 'trn-meta-pill', `${p.wins}M - ${p.losses}K`));
      }
      if (p.status === 'eliminated' || p.status === 'wo' || p.status === 'dq') {
        headRow.appendChild(makeEl('span', 'trn-meta-pill', p.status.toUpperCase()));
      } else if (p.status === 'checked_in') {
        headRow.appendChild(makeEl('span', 'trn-checkin-badge', 'Checked-in'));
      }
      if (state.isHost && p.ipFlag) {
        headRow.appendChild(makeEl('span', 'trn-ip-flag', 'IP Sama'));
      }
      meta.appendChild(headRow);

      if (state.isHost || p.id === state.viewerParticipantId) {
        const privParts = [];
        if (p.fullName) privParts.push(`Nama: ${p.fullName}`);
        if (p.email) privParts.push(p.email);
        if (p.whatsapp) privParts.push(`WA: ${p.whatsapp}`);
        else if (p.contact) privParts.push(`Kontak: ${p.contact}`);
        if (privParts.length) {
          meta.appendChild(makeEl('span', 'trn-roster-contact', privParts.join(' | ')));
        }
      }
      li.appendChild(meta);

      if (state.isHost && t.status === 'registration') {
        const kickBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Keluarkan');
        kickBtn.type = 'button';
        kickBtn.addEventListener('click', async () => {
          const saved = getSavedEntry(t.code);
          try {
            await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/leave`, {
              method: 'POST',
              hostToken: saved?.hostToken || '',
              body: { participantId: p.id }
            });
            await loadDetail(t.code, { silent: true });
          } catch (err) {
            bridge.showAlert?.(err.message);
          }
        });
        li.appendChild(kickBtn);
      }
      els.rosterList.appendChild(li);
    }
  }

  async function handleCheckInMatch(t, match) {
    const saved = getSavedEntry(t.code);
    try {
      await apiRequest(
        `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/checkin`,
        {
          method: 'POST',
          playerToken: saved?.playerToken || '',
          body: {}
        }
      );
      bridge.showAlert?.('Check-in berhasil! Kamu siap bertanding.', 'info', 2500);
      await loadDetail(t.code, { silent: true });
    } catch (err) {
      bridge.showAlert?.(err.message);
    }
  }

  async function handleDisputeMatch(t, match) {
    const reason = window.prompt('Jelaskan alasan sengketa/keberatan secara singkat (min. 5 karakter):', '');
    if (reason === null) return;
    const clean = reason.trim();
    if (clean.length < 5) {
      bridge.showAlert?.('Alasan sengketa minimal 5 karakter.');
      return;
    }
    const saved = getSavedEntry(t.code);
    try {
      await apiRequest(
        `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/dispute`,
        {
          method: 'POST',
          playerToken: saved?.playerToken || '',
          body: { reason: clean }
        }
      );
      bridge.showAlert?.('Laporan sengketa dikirim ke Panitia untuk ditinjau.', 'info', 3500);
      await loadDetail(t.code, { silent: true });
    } catch (err) {
      bridge.showAlert?.(err.message);
    }
  }

  async function handleLaunchMatch(t, match) {
    const saved = getSavedEntry(t.code);
    const playerName = getViewerName(t);
    const isCreate = !match.roomCode;
    const maxPlayers =
      t.format === 'bracket' ? 2 : Math.max(2, match.playerIds.filter(Boolean).length);

    try {
      const room = await bridge.launchMatchRoom({
        gameId: t.gameId,
        roomCode: match.roomCode || null,
        playerName,
        maxPlayers,
        isCreate
      });

      if (isCreate && room?.code) {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/room`,
          {
            method: 'POST',
            hostToken: saved?.hostToken || '',
            playerToken: saved?.playerToken || '',
            body: { roomCode: room.code }
          }
        );
      }

      state.activeMatchTournamentCode = t.code;
      if (els.returnBanner && els.returnLabel) {
        els.returnLabel.textContent = `${t.title} (${t.code})`;
        els.returnBanner.hidden = false;
      }
    } catch (err) {
      bridge.showAlert?.(err.message);
    }
  }

  function renderMatchCard(t, match, byId, { animate = false, staggerIndex = 0 } = {}) {
    const statusCls =
      match.status === 'completed' ? 'is-completed' : match.status === 'pending' ? 'is-pending' : '';
    const card = makeEl(
      'div',
      `trn-match-card ${statusCls}${animate ? ' is-animated' : ''}`
    );
    if (animate) card.style.setProperty('--stagger-i', String(staggerIndex));

    const top = makeEl('div', 'trn-match-top');
    const labelText =
      t.format === 'bracket' ? `Match #${match.matchNumber}` : `Meja #${match.matchNumber}`;
    top.appendChild(makeEl('span', '', labelText));
    if (match.roomCode) {
      top.appendChild(makeEl('span', 'trn-room-pill', `ROOM ${match.roomCode}`));
    } else if (match.status === 'completed' && t.format === 'bracket' && match.playerIds.includes(null)) {
      top.appendChild(makeEl('span', 'trn-meta-pill', 'BYE'));
    } else if (match.status === 'disputed') {
      top.appendChild(makeEl('span', 'trn-ip-flag', 'SENGKETA'));
    }
    card.appendChild(top);

    const checkedIds = Array.isArray(match.checkedInPlayerIds) ? match.checkedInPlayerIds : [];
    const playersBox = makeEl('div', 'trn-match-players');
    const validIds = match.playerIds.filter(Boolean);
    if (t.format === 'bracket') {
      for (const pid of match.playerIds) {
        if (!pid) {
          playersBox.appendChild(makeEl('div', 'trn-slot is-bye', 'BYE (Lolos Otomatis)'));
        } else {
          const p = byId.get(pid);
          const isWinner = match.winnerId === pid;
          const isChecked = checkedIds.includes(pid);
          const slot = makeEl('div', `trn-slot ${isWinner ? 'is-winner' : ''}`);
          slot.appendChild(makeEl('span', '', p ? (p.displayName || p.name) : 'Peserta'));
          if (isWinner) {
            const rLabel = match.reasonType && match.reasonType !== 'normal' ? ` (${REASON_LABELS[match.reasonType] || match.reasonType})` : '';
            slot.appendChild(makeEl('span', '', `Menang${rLabel}`));
          } else if (match.status === 'ready' && isChecked) {
            slot.appendChild(makeEl('span', 'trn-checkin-badge', 'Siap'));
          }
          playersBox.appendChild(slot);
        }
      }
    } else {
      for (const pid of validIds) {
        const p = byId.get(pid);
        const rankIdx = Array.isArray(match.placements) ? match.placements.indexOf(pid) : -1;
        const isChecked = checkedIds.includes(pid);
        const slot = makeEl('div', `trn-slot ${rankIdx === 0 ? 'is-winner' : ''}`);
        slot.appendChild(makeEl('span', '', p ? (p.displayName || p.name) : 'Peserta'));
        if (rankIdx >= 0) {
          slot.appendChild(makeEl('span', '', `Juara ${rankIdx + 1}`));
        } else if (match.status === 'ready' && isChecked) {
          slot.appendChild(makeEl('span', 'trn-checkin-badge', 'Siap'));
        }
        playersBox.appendChild(slot);
      }
    }
    card.appendChild(playersBox);

    const isInMatch = Boolean(state.viewerParticipantId && validIds.includes(state.viewerParticipantId));
    const isRunningStage = t.status === 'active' || t.status === 'dispute_window';

    if (match.status === 'disputed' && match.dispute) {
      const dispBox = makeEl('div', 'trn-dispute-note');
      dispBox.appendChild(
        makeEl('span', '', `Sengketa dari ${match.dispute.byName}: ${match.dispute.reason}`)
      );
      card.appendChild(dispBox);
    }

    if (match.pendingReport) {
      const rep = match.pendingReport;
      const repBox = makeEl('div', 'trn-report-banner');
      if (t.format === 'bracket') {
        const wName = byId.get(rep.winnerId)?.name || 'Peserta';
        repBox.appendChild(
          makeEl('span', '', `Laporan dari ${rep.reportedByName}: Pemenang = ${wName}`)
        );
      } else {
        const orderText = (rep.placements || [])
          .map((pid, idx) => `${idx + 1}. ${byId.get(pid)?.name || 'Peserta'}`)
          .join(', ');
        repBox.appendChild(makeEl('span', '', `Laporan dari ${rep.reportedByName}: ${orderText}`));
      }
      if (state.isHost && isRunningStage) {
        const confirmBtn = makeEl('button', 'btn btn-forest btn-compact', 'Konfirmasi Sah');
        confirmBtn.type = 'button';
        confirmBtn.addEventListener('click', async () => {
          const saved = getSavedEntry(t.code);
          try {
            await apiRequest(
              `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/result`,
              {
                method: 'POST',
                hostToken: saved?.hostToken || '',
                body: { winnerId: rep.winnerId, placements: rep.placements, reasonType: 'normal' }
              }
            );
            await loadDetail(t.code, { silent: true });
          } catch (err) {
            bridge.showAlert?.(err.message);
          }
        });
        repBox.appendChild(confirmBtn);
      }
      card.appendChild(repBox);
    }

    if (isRunningStage && (match.status === 'ready' || match.status === 'disputed')) {
      const actions = makeEl('div', 'trn-match-actions');

      if (match.status === 'ready' && isInMatch && !checkedIds.includes(state.viewerParticipantId)) {
        const ciBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Check-in Siap');
        ciBtn.type = 'button';
        ciBtn.addEventListener('click', async () => {
          ciBtn.disabled = true;
          await handleCheckInMatch(t, match);
          ciBtn.disabled = false;
        });
        actions.appendChild(ciBtn);
      }

      if (match.status === 'ready' && (isInMatch || state.isHost)) {
        const launchLabel = match.roomCode ? `Masuk Meja (${match.roomCode})` : 'Buka Meja Tanding';
        const launchBtn = makeEl('button', 'btn btn-brass btn-compact', launchLabel);
        launchBtn.type = 'button';
        launchBtn.addEventListener('click', async () => {
          launchBtn.disabled = true;
          await handleLaunchMatch(t, match);
          launchBtn.disabled = false;
        });
        actions.appendChild(launchBtn);
      }

      if (t.format === 'bracket' && match.status === 'ready' && isInMatch) {
        for (const pid of validIds) {
          const pName = byId.get(pid)?.name || 'Pemain';
          const repBtn = makeEl('button', 'btn btn-linen-outline btn-compact', `Lapor: ${pName} Menang`);
          repBtn.type = 'button';
          repBtn.addEventListener('click', async () => {
            const saved = getSavedEntry(t.code);
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/report`,
                {
                  method: 'POST',
                  playerToken: saved?.playerToken || '',
                  body: { winnerId: pid }
                }
              );
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          actions.appendChild(repBtn);
        }
      }

      if (isInMatch && match.status !== 'disputed') {
        const disputeBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Lapor Sengketa');
        disputeBtn.type = 'button';
        disputeBtn.addEventListener('click', () => handleDisputeMatch(t, match));
        actions.appendChild(disputeBtn);
      }

      if (state.isHost && t.format === 'bracket') {
        const defaultReason = match.status === 'disputed' ? 'dispute_decision' : 'normal';
        for (const pid of validIds) {
          const pName = byId.get(pid)?.name || 'Pemain';
          const setBtn = makeEl('button', 'btn btn-forest btn-compact', `Sahkan: ${pName}`);
          setBtn.type = 'button';
          setBtn.addEventListener('click', async () => {
            const saved = getSavedEntry(t.code);
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/result`,
                {
                  method: 'POST',
                  hostToken: saved?.hostToken || '',
                  body: { winnerId: pid, reasonType: defaultReason }
                }
              );
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          actions.appendChild(setBtn);

          const woBtn = makeEl('button', 'btn btn-linen-outline btn-compact', `WO: ${pName}`);
          woBtn.type = 'button';
          woBtn.addEventListener('click', async () => {
            const saved = getSavedEntry(t.code);
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/result`,
                {
                  method: 'POST',
                  hostToken: saved?.hostToken || '',
                  body: { winnerId: pid, reasonType: 'wo' }
                }
              );
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          actions.appendChild(woBtn);
        }
      }

      card.appendChild(actions);

      if (t.format === 'points' && (isInMatch || state.isHost)) {
        const form = makeEl('form', 'trn-placements-form');
        const selects = [];
        for (let rank = 1; rank <= validIds.length; rank += 1) {
          const row = makeEl('div', 'trn-placement-row');
          row.appendChild(makeEl('span', '', `Juara ${rank}:`));
          const sel = document.createElement('select');
          validIds.forEach((pid, idx) => {
            const opt = document.createElement('option');
            opt.value = pid;
            opt.textContent = byId.get(pid)?.name || 'Peserta';
            if (idx === rank - 1) opt.selected = true;
            sel.appendChild(opt);
          });
          selects.push(sel);
          row.appendChild(sel);
          form.appendChild(row);
          enhanceCustomSelect(sel, { compact: true });
        }

        const btnRow = makeEl('div', 'trn-match-actions');
        if (isInMatch && match.status === 'ready') {
          const repBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Lapor Urutan');
          repBtn.type = 'button';
          repBtn.addEventListener('click', async () => {
            const placements = selects.map((s) => s.value);
            if (new Set(placements).size !== validIds.length) {
              bridge.showAlert?.('Setiap posisi juara harus diisi pemain yang berbeda.');
              return;
            }
            const saved = getSavedEntry(t.code);
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/report`,
                {
                  method: 'POST',
                  playerToken: saved?.playerToken || '',
                  body: { placements }
                }
              );
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          btnRow.appendChild(repBtn);
        }
        if (state.isHost) {
          const saveBtn = makeEl('button', 'btn btn-forest btn-compact', 'Sahkan Urutan');
          saveBtn.type = 'submit';
          btnRow.appendChild(saveBtn);
        }
        form.appendChild(btnRow);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const placements = selects.map((s) => s.value);
          if (new Set(placements).size !== validIds.length) {
            bridge.showAlert?.('Setiap posisi juara harus diisi pemain yang berbeda.');
            return;
          }
          const saved = getSavedEntry(t.code);
          try {
            await apiRequest(
              `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/result`,
              {
                method: 'POST',
                hostToken: saved?.hostToken || '',
                body: { placements, reasonType: match.status === 'disputed' ? 'dispute_decision' : 'normal' }
              }
            );
            await loadDetail(t.code, { silent: true });
          } catch (err) {
            bridge.showAlert?.(err.message);
          }
        });
        card.appendChild(form);
      }
    }

    return card;
  }

  function getRoundTitle(t, round) {
    if (t.format === 'points') return `Ronde ${round}`;
    const remaining = t.totalRounds - round;
    if (remaining === 0) return 'Final';
    if (remaining === 1) return 'Semifinal';
    if (remaining === 2) return 'Perempat Final';
    return `Babak ${round}`;
  }

  function renderStage(t, byId, { animate = false } = {}) {
    const isReg = t.status === 'registration';
    const isPoints = t.format === 'points';
    if (els.standingsWrap) els.standingsWrap.hidden = !isPoints || isReg;
    if (els.bracketGrid) els.bracketGrid.hidden = isPoints || isReg;
    if (els.pointsRounds) els.pointsRounds.hidden = !isPoints || isReg;

    if (els.drawProofPill) {
      if (t.drawSeedReveal && (t.status === 'finished' || t.status === 'payout_pending' || t.status === 'dispute_window')) {
        els.drawProofPill.hidden = false;
        els.drawProofPill.textContent = `Seed Terbuka: ${t.drawSeedReveal.slice(0, 16)}...`;
      } else if (t.drawCommitHash) {
        els.drawProofPill.hidden = false;
        els.drawProofPill.textContent = `Hash Komitmen Undian: ${t.drawCommitHash.slice(0, 16)}...`;
      } else {
        els.drawProofPill.hidden = true;
      }
    }

    if (els.stageTitle) {
      els.stageTitle.textContent = isPoints ? 'Jadwal Meja & Skor' : 'Bagan Pertandingan';
    }
    if (els.stageHint) {
      els.stageHint.textContent = isReg
        ? 'Bagan akan muncul otomatis setelah panitia mengundi peserta.'
        : t.status === 'finished'
        ? 'Turnamen selesai'
        : isPoints
        ? 'Juara 1 (+3), Juara 2 (+2), Juara 3 (+1)'
        : 'Check-in, klik Buka Meja Tanding, lalu lapor/sahkan pemenang';
    }

    if (isReg) return;

    if (isPoints && els.standingsBody) {
      els.standingsBody.replaceChildren();
      for (const row of t.standings || []) {
        const tr = document.createElement('tr');
        tr.append(
          makeEl('td', '', String(row.rank)),
          makeEl('td', '', row.id === state.viewerParticipantId ? `${row.name} (Kamu)` : row.name),
          makeEl('td', '', String(row.points)),
          makeEl('td', '', String(row.wins)),
          makeEl('td', '', String(row.matchesPlayed))
        );
        els.standingsBody.appendChild(tr);
      }
    }

    const roundsMap = new Map();
    for (const m of t.matches || []) {
      if (!roundsMap.has(m.round)) roundsMap.set(m.round, []);
      roundsMap.get(m.round).push(m);
    }

    if (!isPoints && els.bracketGrid) {
      els.bracketGrid.replaceChildren();
      let matchIdx = 0;
      for (const [round, matches] of Array.from(roundsMap.entries()).sort((a, b) => a[0] - b[0])) {
        const col = makeEl('div', 'trn-round-col');
        col.appendChild(makeEl('h4', 'trn-round-title', getRoundTitle(t, round)));
        for (const m of matches) {
          col.appendChild(renderMatchCard(t, m, byId, { animate, staggerIndex: matchIdx }));
          matchIdx += 1;
        }
        els.bracketGrid.appendChild(col);
      }
    } else if (isPoints && els.pointsRounds) {
      els.pointsRounds.replaceChildren();
      let matchIdx = 0;
      for (const [round, matches] of Array.from(roundsMap.entries()).sort((a, b) => a[0] - b[0])) {
        const wrap = makeEl('div', 'trn-points-round-block');
        wrap.appendChild(makeEl('h4', 'trn-round-title', getRoundTitle(t, round)));
        const grid = makeEl('div', 'trn-points-grid');
        for (const m of matches) {
          grid.appendChild(renderMatchCard(t, m, byId, { animate, staggerIndex: matchIdx }));
          matchIdx += 1;
        }
        wrap.appendChild(grid);
        els.pointsRounds.appendChild(wrap);
      }
    }
  }

  function renderResults(t, byId, { animate = false } = {}) {
    if (!els.resultsList) return;
    const doneMatches = (t.matches || []).filter((m) => m.status === 'completed');
    if (els.resultsCount) {
      els.resultsCount.textContent = `${doneMatches.length} Laga Selesai`;
    }
    els.resultsList.replaceChildren();
    if (!doneMatches.length) {
      els.resultsList.appendChild(
        makeEl('div', 'trn-empty', 'Belum ada pertandingan selesai.')
      );
      return;
    }

    for (const [idx, m] of doneMatches.slice().reverse().entries()) {
      const row = makeEl('div', animate ? 'trn-result-row is-animated' : 'trn-result-row');
      if (animate) row.style.setProperty('--stagger-i', String(idx));
      const left = makeEl('div', 'trn-result-main');
      const roundLabel = `${getRoundTitle(t, m.round)} - ${t.format === 'bracket' ? `Match #${m.matchNumber}` : `Meja #${m.matchNumber}`}`;
      left.appendChild(makeEl('small', '', roundLabel));

      let summaryText = '';
      if (t.format === 'bracket') {
        const p1 = m.playerIds[0] ? (byId.get(m.playerIds[0])?.name || 'Peserta') : 'BYE';
        const p2 = m.playerIds[1] ? (byId.get(m.playerIds[1])?.name || 'Peserta') : 'BYE';
        const wName = m.winnerId ? (byId.get(m.winnerId)?.name || 'Peserta') : '-';
        summaryText = `${p1} vs ${p2} (Pemenang: ${wName})`;
      } else {
        summaryText = (m.placements || [])
          .map((pid, idx) => `${idx + 1}. ${byId.get(pid)?.name || 'Peserta'}`)
          .join(', ');
      }
      left.appendChild(makeEl('strong', '', summaryText));

      const right = makeEl('div', 'trn-result-badges');
      if (m.reasonType) {
        right.appendChild(makeEl('span', 'trn-meta-pill', REASON_LABELS[m.reasonType] || m.reasonType));
      }
      if (m.roomCode) {
        right.appendChild(makeEl('span', 'trn-room-pill', `ROOM ${m.roomCode}`));
      }
      if (m.completedAt) {
        right.appendChild(makeEl('small', '', formatDateTime(m.completedAt)));
      }
      row.append(left, right);
      els.resultsList.appendChild(row);
    }
  }

  function renderPodiumAndPayout(t, byId) {
    const hasChamp = Boolean(t.championId);
    if (els.podiumCard && els.podiumGrid) {
      if (!hasChamp && t.status !== 'finished') {
        els.podiumCard.hidden = true;
      } else {
        els.podiumCard.hidden = false;
        els.podiumGrid.replaceChildren();
        const slots = [
          { rank: 'Juara 1', id: t.championId, first: true },
          { rank: 'Juara 2', id: t.runnerUpId, first: false },
          { rank: 'Juara 3', id: t.thirdPlaceId, first: false }
        ].filter((s) => Boolean(s.id));

        for (const slot of slots) {
          const p = byId.get(slot.id);
          if (!p) continue;
          const box = makeEl('div', `trn-podium-slot ${slot.first ? 'is-first' : ''}`);
          box.append(
            makeEl('span', 'trn-podium-rank', slot.rank),
            makeEl('strong', 'trn-podium-name', p.name)
          );
          if (t.format === 'points') {
            box.append(makeEl('small', '', `${p.points} Poin (${p.wins} Menang)`));
          }
          els.podiumGrid.appendChild(box);
        }

        if (els.payoutBox) {
          const payout = t.payout || { status: 'unpaid' };
          els.payoutBox.hidden = false;
          const statusLabel = PAYOUT_STATUS_LABELS[payout.status] || payout.status;
          const parts = [`Status Hadiah: ${statusLabel}`];
          if (payout.providerName && payout.accountMasked) {
            parts.push(`${payout.providerName} (${payout.accountMasked})`);
          }
          if (payout.proofNote) {
            parts.push(`Catatan: ${payout.proofNote}`);
          }
          els.payoutBox.textContent = parts.join(' | ');
        }
      }
    }

    if (els.claimCard) {
      const pStatus = t.payout?.status || 'unpaid';
      const canShowClaim = Boolean(state.activeClaimToken) && hasChamp && (pStatus === 'claim_sent' || pStatus === 'unpaid');
      els.claimCard.hidden = !canShowClaim;
    }

    if (els.adminPayoutBox) {
      els.adminPayoutBox.hidden = !(state.isHost && hasChamp);
      if (state.isHost && hasChamp) {
        const pStatus = t.payout?.status || 'unpaid';
        if (els.sendClaimBtn) {
          els.sendClaimBtn.disabled = pStatus === 'paid';
        }
        if (els.viewPayoutBtn) {
          els.viewPayoutBtn.disabled = pStatus === 'unpaid' || pStatus === 'claim_sent';
        }
        if (els.markPaidForm) {
          els.markPaidForm.hidden = pStatus !== 'submitted';
        }
      }
    }

    if (els.rulesFullText) {
      const baseRule = t.rules || 'Main sportif, dilarang AFK, dan patuhi jadwal check-in panitia.';
      const sourceText = t.prizeSource ? `Sumber Hadiah: ${t.prizeSource}. ` : '';
      els.rulesFullText.textContent = `${sourceText}${baseRule}`;
    }

    if (els.adminAuditCard && els.auditLog) {
      const logs = Array.isArray(t.auditLog) ? t.auditLog : [];
      els.adminAuditCard.hidden = !(state.isHost && logs.length > 0);
      if (state.isHost && logs.length > 0) {
        els.auditLog.replaceChildren();
        for (const entry of logs.slice().reverse()) {
          const li = makeEl('li', 'trn-audit-item');
          li.append(
            makeEl('small', '', formatDateTime(entry.at)),
            makeEl('strong', '', entry.action || 'AKSI'),
            makeEl('span', '', entry.detail || '')
          );
          els.auditLog.appendChild(li);
        }
      }
    }
  }

  function renderDetail({ animate = false } = {}) {
    const t = state.tournament;
    if (!t) return;
    const byId = getParticipantMap(t);

    if (els.detailStatus) {
      const statusClass =
        t.status === 'active' || t.status === 'dispute_window' || t.status === 'payout_pending'
          ? 'is-active'
          : t.status === 'finished'
          ? 'is-finished'
          : '';
      els.detailStatus.className = `trn-status-pill ${statusClass}`;
      els.detailStatus.textContent = STATUS_LABELS[t.status] || t.status;
    }
    if (els.detailGame) els.detailGame.textContent = t.gameName || t.gameId;
    if (els.detailFormat) {
      els.detailFormat.textContent =
        t.format === 'points' ? `Grup Poin (${t.totalRounds} Ronde)` : 'Bracket 1v1';
    }
    if (els.detailPrize) els.detailPrize.textContent = `Hadiah: ${t.prize}`;
    if (els.detailPrizeReady) els.detailPrizeReady.hidden = !t.prizeReady;
    if (els.detailTitle) els.detailTitle.textContent = t.title;
    if (els.detailMeta) {
      els.detailMeta.textContent = `Panitia: ${t.hostName} | ${t.participantCount}/${t.maxPlayers} Peserta (Min. ${t.minPlayers || 2})`;
    }
    if (els.detailSchedule) {
      els.detailSchedule.hidden = !t.scheduleText;
      els.detailSchedule.textContent = t.scheduleText ? `Jadwal: ${t.scheduleText}` : '';
    }
    if (els.detailRules) {
      els.detailRules.hidden = !t.rules;
      els.detailRules.textContent = t.rules ? `Aturan: ${t.rules}` : '';
    }
    if (els.detailCode) els.detailCode.textContent = t.code;

    const saved = getSavedEntry(t.code);
    if (els.hostTokenInput && saved?.hostToken) {
      els.hostTokenInput.value = saved.hostToken;
    }

    renderNextMatch(t, byId);
    renderMyTicketAndRegistration(t, byId);
    renderRoster(t, { animate });
    renderStage(t, byId, { animate });
    renderResults(t, byId, { animate });
    renderPodiumAndPayout(t, byId);
  }

  function bindEvents() {
    els.backBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      if (state.currentCode) {
        bridge.navigateBack?.({
          fallbackAction: () => showHomeMode({ fromPopState: true })
        });
        return;
      }
      bridge.navigateBack?.({ fallbackView: 'landing' });
    });
    els.backHubBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      bridge.navigateWithTransition('Membuka Arena Pilih Game...', () => {
        bridge.setView('hub');
      });
    });

    bindLettersOnlyInput(els.regFullName);
    bindLettersOnlyInput(els.regDisplayName);
    bindLettersOnlyInput(els.claimProvider);
    bindLettersOnlyInput(els.claimHolder);
    bindDigitsOnlyInput(els.regWa);
    bindDigitsOnlyInput(els.otpCodeInput);
    bindDigitsOnlyInput(els.claimAccount);
    els.regEmail?.addEventListener('input', () => {
      const noSpace = els.regEmail.value.replace(/\s+/g, '');
      if (els.regEmail.value !== noSpace) {
        els.regEmail.value = noSpace;
      }
    });

    els.adminCloseBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      if (els.adminPanel) els.adminPanel.hidden = true;
    });

    els.adminAuthForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      setButtonLoading(els.adminAuthBtn, true, 'Memeriksa...');
      try {
        await verifyAndUnlockAdmin(els.adminKeyInput?.value || '');
      } finally {
        setButtonLoading(els.adminAuthBtn, false);
      }
    });

    els.createGame?.addEventListener('change', syncCreateFormOptions);
    els.createFormat?.addEventListener('change', syncCreateFormOptions);
    syncCreateFormOptions();

    enhanceCustomSelect(els.filterGame);
    enhanceCustomSelect(els.createGame);
    enhanceCustomSelect(els.createFormat);
    enhanceCustomSelect(els.createMin);
    enhanceCustomSelect(els.createMax);
    enhanceCustomSelect(els.createTableSize);
    enhanceCustomSelect(els.createRounds);
    enhanceCustomSelect(els.createDisputeHours);
    enhanceCustomSelect(els.createVisibility);
    enhanceCustomSelect(els.claimMethod);

    document.addEventListener('click', () => closeAllCustomSelects());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllCustomSelects();
    });

    for (const btn of els.statusFilterBtns) {
      btn.addEventListener('click', () => {
        bridge.playClickSound?.();
        state.statusFilter = btn.dataset.trnStatus || '';
        for (const peer of els.statusFilterBtns) {
          peer.classList.toggle('is-active', peer === btn);
        }
        refreshPublicList();
      });
    }

    for (const btn of els.detailTabBtns) {
      btn.addEventListener('click', () => {
        bridge.playClickSound?.();
        setDetailTab(btn.dataset.trnTab || 'ringkasan');
      });
    }

    els.filterGame?.addEventListener('change', refreshPublicList);
    els.refreshListBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      refreshPublicList();
    });

    els.lookupForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = normalizeTournamentCode(els.lookupCode?.value || '');
      if (code.length < 4) {
        bridge.showAlert?.('Masukkan kode turnamen yang valid.');
        return;
      }
      setButtonLoading(els.lookupSubmitBtn, true, 'Membuka...');
      try {
        await openByCode(code);
      } finally {
        setButtonLoading(els.lookupSubmitBtn, false);
      }
    });

    els.createForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!els.createSubmitBtn) return;
      setButtonLoading(els.createSubmitBtn, true, 'Membuat Turnamen...');
      try {
        const data = await apiRequest('/api/tournaments', {
          method: 'POST',
          body: {
            title: els.createTitle?.value || 'Piala Santai 10K',
            hostName: els.createHost?.value || 'Panitia',
            gameId: els.createGame?.value || 'catur',
            format: els.createFormat?.value || 'bracket',
            minPlayers: Number(els.createMin?.value || 2),
            maxPlayers: Number(els.createMax?.value || 8),
            tableSize: Number(els.createTableSize?.value || 4),
            totalRounds: Number(els.createRounds?.value || 2),
            prize: els.createPrize?.value || 'Rp 10.000',
            prizeSource: els.createPrizeSource?.value || 'Dana Komunitas Meja Main',
            scheduleText: els.createSchedule?.value || '',
            disputeWindowHours: Number(els.createDisputeHours?.value ?? 24),
            prizeReady: Boolean(els.createPrizeReady?.checked),
            visibility: els.createVisibility?.value || 'public',
            rules: els.createRules?.value || ''
          }
        });
        saveEntry(data.code, {
          hostToken: data.hostToken,
          title: data.tournament?.title,
          gameId: data.tournament?.gameId,
          playerName: data.tournament?.hostName
        });
        bridge.showAlert?.(`Turnamen ${data.code} berhasil dibuat!`, 'info', 4500);
        setDetailTab('ringkasan');
        await loadDetail(data.code, { pushHistory: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.createSubmitBtn, false);
      }
    });

    els.detailBackBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      bridge.navigateBack?.({
        fallbackAction: () => showHomeMode({ fromPopState: true })
      });
    });
    els.detailRefreshBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      if (state.currentCode) loadDetail(state.currentCode);
    });

    els.copyLinkBtn?.addEventListener('click', async () => {
      if (!state.tournament) return;
      const shareUrl = `${window.location.origin}/?tournament=${encodeURIComponent(state.tournament.code)}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        bridge.showAlert?.('Link undangan turnamen disalin!', 'info', 3000);
      } catch {
        bridge.showAlert?.(`Link undangan: ${shareUrl}`, 'info', 6000);
      }
    });

    els.hostKeyBtn?.addEventListener('click', () => {
      if (!els.hostTokenBox) return;
      els.hostTokenBox.hidden = !els.hostTokenBox.hidden;
      if (!els.hostTokenBox.hidden) animatePanel(els.hostTokenBox);
    });

    els.applyHostTokenBtn?.addEventListener('click', async () => {
      if (!state.currentCode) return;
      const token = String(els.hostTokenInput?.value || '').trim();
      if (!token) {
        bridge.showAlert?.('Tempel Token Panitia terlebih dahulu.');
        return;
      }
      saveEntry(state.currentCode, { hostToken: token });
      await loadDetail(state.currentCode);
      if (!state.isHost) {
        bridge.showAlert?.('Token Panitia tidak cocok dengan turnamen ini.');
      } else {
        bridge.showAlert?.('Mode Panitia aktif!', 'info', 3000);
      }
    });

    els.copyHostTokenBtn?.addEventListener('click', async () => {
      const token = String(els.hostTokenInput?.value || '').trim();
      if (!token) {
        bridge.showAlert?.('Belum ada Token Panitia tersimpan.');
        return;
      }
      try {
        await navigator.clipboard.writeText(token);
        bridge.showAlert?.('Token Panitia disalin! Simpan baik-baik.', 'info', 3000);
      } catch {
        bridge.showAlert?.(`Token Panitia: ${token}`, 'info', 6000);
      }
    });

    els.otpStep1Form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.otpRequestBtn) return;

      const cleanFull = String(els.regFullName?.value || '').replace(/\s+/g, ' ').trim();
      const cleanDisplay = String(els.regDisplayName?.value || '').replace(/\s+/g, ' ').trim();
      const cleanWa = String(els.regWa?.value || '').trim();
      if (!LETTERS_ONLY_RE.test(cleanFull) || cleanFull.length < 3 || cleanFull.length > 60) {
        bridge.showAlert?.('Nama lengkap hanya boleh berisi huruf dan spasi (3-60 huruf).');
        els.regFullName?.focus();
        return;
      }
      if (cleanDisplay && (!LETTERS_ONLY_RE.test(cleanDisplay) || cleanDisplay.length < 2 || cleanDisplay.length > 24)) {
        bridge.showAlert?.('Nama tampilan hanya boleh berisi huruf dan spasi (2-24 huruf).');
        els.regDisplayName?.focus();
        return;
      }
      if (cleanWa && (!DIGITS_ONLY_RE.test(cleanWa) || cleanWa.length < 8 || cleanWa.length > 16)) {
        bridge.showAlert?.('Nomor WhatsApp hanya boleh berisi angka (8-16 digit).');
        els.regWa?.focus();
        return;
      }

      setButtonLoading(els.otpRequestBtn, true, 'Mengirim OTP...');
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/register/request-otp`,
          {
            method: 'POST',
            body: {
              fullName: cleanFull,
              displayName: cleanDisplay,
              email: els.regEmail?.value?.trim() || '',
              whatsapp: cleanWa,
              ageConfirmed: Boolean(els.regAge?.checked),
              rulesAccepted: Boolean(els.regRules?.checked)
            }
          }
        );
        state.pendingOtp = {
          pendingId: data.pendingId,
          maskedEmail: data.maskedEmail || 'email kamu',
          resendUntil: Date.now() + Number(data.resendAfterSecs || 60) * 1000
        };
        if (els.otpSentInfo) {
          els.otpSentInfo.textContent = `Kode OTP 6 digit telah dikirim ke ${state.pendingOtp.maskedEmail}. Masukkan kode sebelum 10 menit.`;
        }
        if (els.otpStep1Form) els.otpStep1Form.hidden = true;
        if (els.otpStep2Form) {
          els.otpStep2Form.hidden = false;
          animatePanel(els.otpStep2Form);
        }
        if (els.otpCodeInput) {
          els.otpCodeInput.value = '';
          els.otpCodeInput.focus();
        }
        startOtpResendCountdown();
        bridge.showAlert?.(`OTP dikirim ke ${state.pendingOtp.maskedEmail}.`, 'info', 4000);
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.otpRequestBtn, false);
      }
    });

    els.otpStep2Form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !state.pendingOtp || !els.otpVerifyBtn) return;
      setButtonLoading(els.otpVerifyBtn, true, 'Memverifikasi...');
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/register/verify-otp`,
          {
            method: 'POST',
            body: {
              pendingId: state.pendingOtp.pendingId,
              otp: els.otpCodeInput?.value || ''
            }
          }
        );
        saveEntry(state.currentCode, {
          participantId: data.participantId,
          participantCode: data.participantCode || '',
          playerToken: data.playerToken,
          playerName: data.tournament?.participants?.find((p) => p.id === data.participantId)?.displayName || '',
          title: data.tournament?.title,
          gameId: data.tournament?.gameId
        });
        clearOtpState();
        bridge.showAlert?.(
          `Pendaftaran berhasil! Kode Pesertamu: ${data.participantCode || '-'}. Cek email untuk Magic Link.`,
          'info',
          6000
        );
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.otpVerifyBtn, false);
      }
    });

    els.otpResendBtn?.addEventListener('click', async () => {
      if (!state.currentCode || !state.pendingOtp) return;
      els.otpResendBtn.disabled = true;
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/register/resend-otp`,
          {
            method: 'POST',
            body: { pendingId: state.pendingOtp.pendingId }
          }
        );
        state.pendingOtp.resendUntil = Date.now() + Number(data.resendAfterSecs || 60) * 1000;
        startOtpResendCountdown();
        bridge.showAlert?.('Kode OTP baru telah dikirim ulang.', 'info', 3500);
      } catch (err) {
        bridge.showAlert?.(err.message);
        els.otpResendBtn.disabled = false;
      }
    });

    els.otpBackBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      clearOtpState();
    });

    els.otpHelpBtn?.addEventListener('click', () => {
      if (!els.otpHelpBox) return;
      els.otpHelpBox.hidden = !els.otpHelpBox.hidden;
      if (!els.otpHelpBox.hidden) animatePanel(els.otpHelpBox);
    });

    els.authCodeForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.authCodeBtn) return;
      setButtonLoading(els.authCodeBtn, true, 'Masuk...');
      try {
        const pCode = String(els.authParticipantCode?.value || '').trim().toUpperCase();
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/auth/code`,
          {
            method: 'POST',
            body: { participantCode: pCode }
          }
        );
        saveEntry(state.currentCode, {
          participantId: data.participantId,
          participantCode: pCode,
          playerToken: data.playerToken,
          playerName: data.displayName || '',
          title: data.tournament?.title,
          gameId: data.tournament?.gameId
        });
        if (els.authParticipantCode) els.authParticipantCode.value = '';
        bridge.showAlert?.(`Selamat datang kembali, ${data.displayName || 'Peserta'}!`, 'info', 3500);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.authCodeBtn, false);
      }
    });

    els.hostAddForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.hostAddBtn) return;
      const saved = getSavedEntry(state.currentCode);
      const name = els.hostAddName?.value?.trim() || '';
      if (!name) {
        bridge.showAlert?.('Masukkan nama peserta terlebih dahulu.');
        return;
      }
      els.hostAddBtn.disabled = true;
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/join`,
          {
            method: 'POST',
            hostToken: saved?.hostToken || '',
            body: {
              name,
              contact: els.hostAddContact?.value || ''
            }
          }
        );
        if (els.hostAddName) els.hostAddName.value = '';
        if (els.hostAddContact) els.hostAddContact.value = '';
        bridge.showAlert?.(`Peserta ${name} ditambahkan panitia.`, 'info', 3000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        els.hostAddBtn.disabled = false;
      }
    });

    els.leaveBtn?.addEventListener('click', async () => {
      if (!state.currentCode) return;
      const saved = getSavedEntry(state.currentCode);
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/leave`,
          {
            method: 'POST',
            playerToken: saved?.playerToken || '',
            body: {}
          }
        );
        saveEntry(state.currentCode, { participantId: null, playerToken: null, participantCode: null });
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });

    els.startBtn?.addEventListener('click', async () => {
      if (!state.currentCode) return;
      const saved = getSavedEntry(state.currentCode);
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/start`,
          {
            method: 'POST',
            hostToken: saved?.hostToken || '',
            body: {}
          }
        );
        bridge.showAlert?.('Turnamen dimulai! Bagan sudah diundi.', 'info', 4000);
        setDetailTab('bagan');
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });

    els.deleteBtn?.addEventListener('click', async () => {
      if (!state.currentCode) return;
      const saved = getSavedEntry(state.currentCode);
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/delete`,
          {
            method: 'POST',
            hostToken: saved?.hostToken || '',
            body: {}
          }
        );
        removeSavedEntry(state.currentCode);
        bridge.showAlert?.('Turnamen dihapus.', 'info', 3000);
        showHomeMode();
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });

    els.claimForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !state.activeClaimToken || !els.claimSubmitBtn) return;

      const cleanProvider = String(els.claimProvider?.value || '').replace(/\s+/g, ' ').trim();
      const cleanAccount = String(els.claimAccount?.value || '').trim();
      const cleanHolder = String(els.claimHolder?.value || '').replace(/\s+/g, ' ').trim();
      if (!LETTERS_ONLY_RE.test(cleanProvider) || cleanProvider.length < 2) {
        bridge.showAlert?.('Nama provider / bank hanya boleh berisi huruf dan spasi.');
        els.claimProvider?.focus();
        return;
      }
      if (!DIGITS_ONLY_RE.test(cleanAccount) || cleanAccount.length < 6 || cleanAccount.length > 24) {
        bridge.showAlert?.('Nomor akun / rekening hanya boleh berisi angka (6-24 digit).');
        els.claimAccount?.focus();
        return;
      }
      if (!LETTERS_ONLY_RE.test(cleanHolder) || cleanHolder.length < 3) {
        bridge.showAlert?.('Nama pemilik akun hanya boleh berisi huruf dan spasi.');
        els.claimHolder?.focus();
        return;
      }

      setButtonLoading(els.claimSubmitBtn, true, 'Menyimpan...');
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/submit`,
          {
            method: 'POST',
            body: {
              claimToken: state.activeClaimToken,
              methodType: els.claimMethod?.value || 'ewallet',
              providerName: cleanProvider,
              accountNumber: cleanAccount,
              accountName: cleanHolder
            }
          }
        );
        state.activeClaimToken = '';
        if (els.claimCard) els.claimCard.hidden = true;
        bridge.showAlert?.('Data pencairan berhasil disimpan secara terenkripsi!', 'info', 5000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.claimSubmitBtn, false);
      }
    });

    els.sendClaimBtn?.addEventListener('click', async () => {
      if (!state.currentCode) return;
      const saved = getSavedEntry(state.currentCode);
      els.sendClaimBtn.disabled = true;
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/send-claim`,
          {
            method: 'POST',
            hostToken: saved?.hostToken || '',
            body: {}
          }
        );
        if (data.claimToken) {
          const claimUrl = `${window.location.origin}/?tournament=${encodeURIComponent(state.currentCode)}&claim=${encodeURIComponent(data.claimToken)}`;
          bridge.showAlert?.(`Juara belum memiliki email. Salin tautan klaim: ${claimUrl}`, 'info', 8000);
        } else {
          bridge.showAlert?.('Link klaim hadiah telah dikirim ke email Juara 1!', 'info', 4000);
        }
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
        els.sendClaimBtn.disabled = false;
      }
    });

    els.viewPayoutBtn?.addEventListener('click', async () => {
      if (!state.currentCode || !els.adminPayoutDetail) return;
      const saved = getSavedEntry(state.currentCode);
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/admin`,
          { hostToken: saved?.hostToken || '' }
        );
        const d = data.payoutDetail;
        if (d) {
          els.adminPayoutDetail.hidden = false;
          const matchBadge = d.nameMatches === true ? 'Cocok' : d.nameMatches === false ? 'Beda Nama' : '-';
          els.adminPayoutDetail.textContent = `${d.methodType || '-'} | ${d.providerName || '-'} | ${d.accountNumber || '-'} | a.n. ${d.accountName || '-'} (Terdaftar: ${d.registeredFullName || '-'}, Cek Nama: ${matchBadge})`;
        }
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });

    els.markPaidForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.markPaidBtn) return;
      const saved = getSavedEntry(state.currentCode);
      els.markPaidBtn.disabled = true;
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/mark-paid`,
          {
            method: 'POST',
            hostToken: saved?.hostToken || '',
            body: { proofNote: els.paidProofNote?.value || '' }
          }
        );
        if (els.paidProofNote) els.paidProofNote.value = '';
        if (els.adminPayoutDetail) els.adminPayoutDetail.hidden = true;
        bridge.showAlert?.('Status hadiah ditandai Sudah Dibayar!', 'info', 4000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        els.markPaidBtn.disabled = false;
      }
    });

    els.copyWinnerBtn?.addEventListener('click', async () => {
      const t = state.tournament;
      if (!t || !t.championId) return;
      const byId = getParticipantMap(t);
      const champ = byId.get(t.championId)?.name || '-';
      const runner = byId.get(t.runnerUpId)?.name;
      const third = byId.get(t.thirdPlaceId)?.name;
      const lines = [
        `Hasil ${t.title} (${t.gameName})`,
        `Hadiah: ${t.prize}`,
        `Juara 1: ${champ}`
      ];
      if (runner) lines.push(`Juara 2: ${runner}`);
      if (third) lines.push(`Juara 3: ${third}`);
      lines.push(`Detail: ${window.location.origin}/?tournament=${t.code}`);
      const text = lines.join('\n');
      try {
        await navigator.clipboard.writeText(text);
        bridge.showAlert?.('Pengumuman juara disalin!', 'info', 3000);
      } catch {
        bridge.showAlert?.(text, 'info', 6000);
      }
    });

    els.returnBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      const targetCode = state.activeMatchTournamentCode || state.currentCode;
      if (els.returnBanner) els.returnBanner.hidden = true;
      if (targetCode) {
        openByCode(targetCode);
      } else {
        openHome();
      }
    });
  }

  function openHome({ fromPopState = false, replaceHistory = false } = {}) {
    bridge.navigateWithTransition('Membuka Arena Turnamen...', () => {
      bridge.setView('tournament', { fromPopState, replaceHistory, subView: 'home', code: '' });
      if (els.adminPanel) els.adminPanel.hidden = true;
      showHomeMode({ fromPopState: true });
    });
  }

  async function openAdmin({ replaceHistory = true } = {}) {
    bridge.setView('tournament', { replaceHistory, subView: 'home', code: '' });
    showHomeMode({ fromPopState: true });
    if (els.adminPanel) {
      els.adminPanel.hidden = false;
      animatePanel(els.adminPanel);
    }
    const savedKey = getAdminKey();
    if (savedKey) {
      await verifyAndUnlockAdmin(savedKey, { silent: true });
    } else {
      syncAdminPanelUi(false);
      els.adminKeyInput?.focus();
    }
  }

  async function openByCode(code, { fromPopState = false } = {}) {
    const clean = normalizeTournamentCode(code);
    if (!clean) {
      openHome({ fromPopState });
      return;
    }
    bridge.setView('tournament', { fromPopState: true });
    setDetailTab('ringkasan');
    await loadDetail(clean, { pushHistory: !fromPopState });
  }

  async function openWithDeepLink({ code, magicToken = '', claimToken = '' } = {}) {
    const clean = normalizeTournamentCode(code);
    if (!clean) {
      openHome({ replaceHistory: true });
      return;
    }
    bridge.setView('tournament', { fromPopState: true });
    state.activeClaimToken = claimToken || '';
    if (magicToken) {
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(clean)}/auth/code`,
          {
            method: 'POST',
            body: { magicToken }
          }
        );
        saveEntry(clean, {
          participantId: data.participantId,
          playerToken: data.playerToken,
          playerName: data.displayName || '',
          title: data.tournament?.title,
          gameId: data.tournament?.gameId
        });
        bridge.showAlert?.(`Masuk sebagai ${data.displayName || 'Peserta'}!`, 'info', 3500);
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    }
    setDetailTab(claimToken ? 'hadiah' : 'ringkasan');
    await loadDetail(clean, { pushHistory: true });
  }

  function onViewChange(viewName) {
    state.activeView = viewName === 'tournament';
    if (!state.activeView) {
      stopPolling();
      stopDirectoryPolling();
    } else {
      syncTournamentChrome();
      if (state.currentCode) {
        startPolling();
      } else {
        startDirectoryPolling();
      }
    }
  }

  function clearActiveMatch() {
    state.activeMatchTournamentCode = null;
    if (els.returnBanner) els.returnBanner.hidden = true;
  }

  bindEvents();

  return {
    openHome,
    openAdmin,
    openByCode,
    openWithDeepLink,
    onViewChange,
    clearActiveMatch,
    isInDetail: () => Boolean(state.currentCode),
    getCurrentCode: () => state.currentCode,
    showHomeFromPopState: () => showHomeMode({ fromPopState: true }),
    syncChrome: syncTournamentChrome
  };
}
