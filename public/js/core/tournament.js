import {
  APP_VERSION,
  FEEDBACK_LIMITS,
  charCount,
  normalizeFeedbackText,
  detectLowQuality,
  validateWinnerClaimFeedback,
  validatePostMatchFeedback,
  validateSurveyFeedback,
  validateProblemReport
} from './feedbackValidation.js?v=1';

const STORAGE_KEY = 'meja-main-tournaments-v1';
const ADMIN_KEY_STORAGE = 'meja-main-trn-admin-key';
const POLL_INTERVAL_MS = 4000;
const DIRECTORY_POLL_MS = 30000;

function claimTokenStorageKey(code) {
  return `meja-main-trn-claim-${String(code || '').toUpperCase()}`;
}

function getSavedClaimToken(code) {
  try {
    return sessionStorage.getItem(claimTokenStorageKey(code)) || '';
  } catch {
    return '';
  }
}

function setSavedClaimToken(code, tok) {
  try {
    if (code && tok) sessionStorage.setItem(claimTokenStorageKey(code), tok);
  } catch {
    // Ignore storage errors
  }
}

function clearSavedClaimToken(code) {
  try {
    if (code) sessionStorage.removeItem(claimTokenStorageKey(code));
  } catch {
    // Ignore storage errors
  }
}

function draftStorageKey(code) {
  return `meja-main-trn-fb-draft-${String(code || '').toUpperCase()}`;
}

function readFbDraft(code) {
  try {
    const raw = sessionStorage.getItem(draftStorageKey(code));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeFbDraft(code, draft) {
  try {
    if (code && draft) sessionStorage.setItem(draftStorageKey(code), JSON.stringify(draft));
  } catch {
    // Ignore storage errors
  }
}

function clearFbDraft(code) {
  try {
    if (code) sessionStorage.removeItem(draftStorageKey(code));
  } catch {
    // Ignore storage errors
  }
}

function postMatchDismissKey(code, pid) {
  return `meja-main-trn-pm-dismiss-${String(code || '').toUpperCase()}-${String(pid || '')}`;
}

function isPostMatchDismissed(code, pid) {
  try {
    return localStorage.getItem(postMatchDismissKey(code, pid)) === '1';
  } catch {
    return false;
  }
}

function setPostMatchDismissed(code, pid) {
  try {
    if (code && pid) localStorage.setItem(postMatchDismissKey(code, pid), '1');
  } catch {
    // Ignore storage errors
  }
}

function getBrowserFamilyAndVersion() {
  const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
  const patterns = [
    ['Edge', /Edg\/(\d+)/],
    ['Opera', /OPR\/(\d+)/],
    ['Chrome', /Chrome\/(\d+)/],
    ['Firefox', /Firefox\/(\d+)/],
    ['Safari', /Version\/(\d+).*Safari/]
  ];
  for (const [name, re] of patterns) {
    const m = ua.match(re);
    if (m) return `${name} ${m[1]}`;
  }
  return 'Browser Web';
}

function buildClientTechContext() {
  const w = typeof window !== 'undefined' ? window.innerWidth : 0;
  const h = typeof window !== 'undefined' ? window.innerHeight : 0;
  return {
    browserFamily: getBrowserFamilyAndVersion(),
    viewport: `${w}x${h}`,
    appVersion: APP_VERSION,
    timestamp: new Date().toISOString()
  };
}

function makeClientRequestId(prefix = 'fb') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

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
  registration: 'Pendaftaran Dibuka',
  registration_closed: 'Pendaftaran Ditutup',
  bracket_draft: 'Draf Bagan (Privat)',
  bracket_published: 'Bagan Diumumkan',
  active: 'Berlangsung',
  paused: 'Dijeda',
  dispute_window: 'Selesai',
  payout_pending: 'Selesai',
  finished: 'Selesai',
  cancelled: 'Dibatalkan'
};

function isFinishedLikeStatus(status) {
  return status === 'dispute_window' || status === 'payout_pending' || status === 'finished';
}

const REASON_LABELS = {
  SELESAI_NORMAL: 'Normal',
  MENANG_BIASA: 'Normal',
  LAWAN_MENYERAH: 'Lawan Menyerah',
  MUNDUR: 'Mundur',
  LAWAN_MUNDUR: 'Lawan Mundur',
  LAWAN_WAKTU_HABIS: 'Waktu Lawan Habis',
  LAWAN_TIDAK_HADIR: 'Tidak Hadir (WO)',
  LAWAN_DISKUALIFIKASI: 'Diskualifikasi',
  LAWAN_TERPUTUS: 'Terputus',
  KEPUTUSAN_ADMIN: 'Keputusan Admin',
  TANPA_PEMENANG: 'Tanpa Pemenang',
  normal: 'Normal',
  wo: 'WO',
  timeout: 'Timeout',
  dispute_decision: 'Keputusan Admin',
  dq: 'Diskualifikasi',
  bye: 'Lolos Otomatis'
};

const PAYOUT_STATUS_LABELS = {
  unpaid: 'Belum Diklaim',
  claim_sent: 'Tautan Klaim Terkirim',
  payout_submitted: 'Rekening Tersimpan (Menunggu Masukan)',
  submitted: 'Data Rekening Diterima',
  claim_complete: 'Klaim Lengkap',
  correction_requested: 'Perlu Koreksi Data (3 Hari)',
  forfeited: 'Hak Klaim Hangus',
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

const PAYOUT_PROVIDERS_BY_METHOD = {
  ewallet: [
    { value: 'DANA', label: 'DANA' },
    { value: 'GoPay', label: 'GoPay' },
    { value: 'OVO', label: 'OVO' },
    { value: 'ShopeePay', label: 'ShopeePay' },
    { value: 'LinkAja', label: 'LinkAja' }
  ],
  bank: [
    { value: 'BCA', label: 'BCA (10 digit)', min: 10, max: 10, example: '1234567890' },
    { value: 'BRI', label: 'BRI (15 digit)', min: 15, max: 15, example: '123401000123456' },
    { value: 'BNI', label: 'BNI (10 digit)', min: 10, max: 10, example: '0123456789' },
    { value: 'Mandiri', label: 'Mandiri (13 digit)', min: 13, max: 13, example: '1370012345678' },
    { value: 'BSI', label: 'BSI (10 digit)', min: 10, max: 10, example: '7123456789' },
    { value: 'CIMB Niaga', label: 'CIMB Niaga (10-13 digit)', min: 10, max: 13, example: '701234567890' },
    { value: 'Permata', label: 'Permata (10 digit)', min: 10, max: 10, example: '4123456789' },
    { value: 'Danamon', label: 'Danamon (10-12 digit)', min: 10, max: 12, example: '003512345678' },
    { value: 'BTN', label: 'BTN (16 digit)', min: 16, max: 16, example: '0012301501234567' },
    { value: 'OCBC', label: 'OCBC (12 digit)', min: 12, max: 12, example: '123456789012' },
    { value: 'Maybank', label: 'Maybank (10 digit)', min: 10, max: 10, example: '2123456789' },
    { value: 'OTHER', label: 'Bank Lainnya (10-16 digit)', min: 10, max: 16, example: '123456789012' }
  ],
  digital_bank: [
    { value: 'SeaBank', label: 'SeaBank (12 digit)', min: 12, max: 12, example: '901234567890' },
    { value: 'Bank Jago', label: 'Bank Jago (12 digit)', min: 12, max: 12, example: '101234567890' },
    { value: 'Blu by BCA Digital', label: 'Blu by BCA Digital (12 digit)', min: 12, max: 12, example: '001234567890' },
    { value: 'Bank Neo Commerce', label: 'Bank Neo Commerce (11-16 digit)', min: 11, max: 16, example: '88012345678901' },
    { value: 'Jenius', label: 'Jenius / SMBC (11 digit)', min: 11, max: 11, example: '90012345678' },
    { value: 'Allo Bank', label: 'Allo Bank (10-14 digit)', min: 10, max: 14, example: '081234567890' },
    { value: 'Superbank', label: 'Superbank (12 digit)', min: 12, max: 12, example: '001234567890' },
    { value: 'Line Bank', label: 'Line Bank (11-12 digit)', min: 11, max: 12, example: '112345678901' },
    { value: 'Krom Bank', label: 'Krom Bank (12 digit)', min: 12, max: 12, example: '771234567890' },
    { value: 'Bank Saqu', label: 'Bank Saqu (10-12 digit)', min: 10, max: 12, example: '101234567890' }
  ]
};

function hasSpamDigitPattern(digits, { checkSequential = false } = {}) {
  if (!digits || !DIGITS_ONLY_RE.test(digits)) return true;
  if (/^(\d)\1+$/.test(digits)) return true;
  if (/(\d)\1{6,}/.test(digits)) return true;
  if (new Set(digits).size <= 2) return true;
  if (checkSequential) {
    const asc = '01234567890123456789';
    const desc = '98765432109876543210';
    if (asc.includes(digits) || desc.includes(digits)) return true;
  }
  return false;
}

function validateIndonesianMobileDigits(digits) {
  const clean = String(digits || '').trim();
  if (!DIGITS_ONLY_RE.test(clean)) return { ok: false, message: 'Nomor harus hanya berisi angka.' };
  const is08 = /^08[1-9][0-9]{7,11}$/.test(clean);
  const is628 = /^628[1-9][0-9]{7,11}$/.test(clean);
  if (!is08 && !is628) {
    return {
      ok: false,
      message: 'Nomor HP/E-Wallet Indonesia harus diawali 08 atau 628 (10–14 digit).'
    };
  }
  const suffix = clean.startsWith('628') ? clean.slice(3) : clean.slice(2);
  if (hasSpamDigitPattern(clean) || /^(\d)\1+$/.test(suffix)) {
    return { ok: false, message: 'Nomor HP/E-Wallet terlihat tidak valid atau pola angka berulang.' };
  }
  return { ok: true };
}

function getBankRule(methodType, providerName) {
  const list = PAYOUT_PROVIDERS_BY_METHOD[methodType] || [];
  const exact = list.find((item) => item.value.toLowerCase() === String(providerName || '').toLowerCase());
  if (exact) return exact;
  return { value: 'OTHER', label: 'Bank Lainnya', min: 10, max: 16, example: '123456789012' };
}

function validateBankAccountDigits(methodType, providerName, digits) {
  const clean = String(digits || '').trim();
  if (!DIGITS_ONLY_RE.test(clean)) {
    return { ok: false, message: 'Nomor rekening hanya boleh berisi angka.' };
  }
  const rule = getBankRule(methodType, providerName);
  if (clean.length < rule.min || clean.length > rule.max) {
    const lenLabel = rule.min === rule.max ? `tepat ${rule.min} digit` : `${rule.min}–${rule.max} digit`;
    const nameLabel = rule.value === 'OTHER' ? (providerName || 'Bank') : rule.value;
    return {
      ok: false,
      message: `Nomor rekening ${nameLabel} harus ${lenLabel} angka.`
    };
  }
  if (hasSpamDigitPattern(clean, { checkSequential: true })) {
    return {
      ok: false,
      message: 'Nomor rekening terlihat tidak valid (angka berulang atau berurutan).'
    };
  }
  return { ok: true };
}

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

async function apiRequest(
  url,
  { method = 'GET', body = null, hostToken = '', playerToken = '', adminKey = '', claimToken = '' } = {}
) {
  const headers = {};
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (hostToken) headers['X-Host-Token'] = hostToken;
  if (playerToken) headers['X-Player-Token'] = playerToken;
  if (claimToken) headers['X-Claim-Token'] = claimToken;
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
    createScheduleMode: document.getElementById('trn-create-schedule-mode'),
    createCheckinDelay: document.getElementById('trn-create-checkin-delay'),
    createCheckinTol: document.getElementById('trn-create-checkin-tol'),
    createChessFormatWrap: document.getElementById('trn-create-chess-format-wrap'),
    createChessFormat: document.getElementById('trn-create-chess-format'),
    createChessTimeWrap: document.getElementById('trn-create-chess-time-wrap'),
    createChessTime: document.getElementById('trn-create-chess-time'),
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
    openProblemBtn: document.getElementById('trn-open-problem-btn'),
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

    pauseBanner: document.getElementById('trn-pause-banner'),
    adminStepperCard: document.getElementById('trn-admin-stepper-card'),
    disputeBanner: document.getElementById('trn-dispute-banner'),
    nextMatchCard: document.getElementById('trn-next-match-card'),
    nextMatchTitle: document.getElementById('trn-next-match-title'),
    nextMatchSub: document.getElementById('trn-next-match-sub'),
    nextMatchActions: document.getElementById('trn-next-match-actions'),

    myTicketCard: document.getElementById('trn-my-ticket-card'),
    myDisplayName: document.getElementById('trn-my-display-name'),
    myParticipantCode: document.getElementById('trn-my-participant-code'),
    leaveBtn: document.getElementById('trn-leave-btn'),

    postMatchFbCard: document.getElementById('trn-postmatch-fb-card'),
    postMatchFbSub: document.getElementById('trn-postmatch-fb-sub'),
    postMatchCloseBtn: document.getElementById('trn-postmatch-close-btn'),
    postMatchFbForm: document.getElementById('trn-postmatch-fb-form'),
    postMatchRatingGroup: document.getElementById('trn-postmatch-rating-group'),
    postMatchComment: document.getElementById('trn-postmatch-comment'),
    postMatchSubmitBtn: document.getElementById('trn-postmatch-submit-btn'),

    surveyCard: document.getElementById('trn-survey-card'),
    surveySub: document.getElementById('trn-survey-sub'),
    surveyCloseBtn: document.getElementById('trn-survey-close-btn'),
    surveyForm: document.getElementById('trn-survey-form'),
    surveyRatingGroup: document.getElementById('trn-survey-rating-group'),
    surveyMain: document.getElementById('trn-survey-main'),
    surveyBugGroup: document.getElementById('trn-survey-bug-group'),
    surveyBugDetailWrap: document.getElementById('trn-survey-bug-detail-wrap'),
    surveyBugDetail: document.getElementById('trn-survey-bug-detail'),
    surveySubmitBtn: document.getElementById('trn-survey-submit-btn'),
    surveyDoneBox: document.getElementById('trn-survey-done-box'),

    regCard: document.getElementById('trn-reg-card'),
    regPane: document.getElementById('trn-reg-pane'),
    regFeedbackNotice: document.getElementById('trn-reg-feedback-notice'),
    otpStep1Form: document.getElementById('trn-otp-step1-form'),
    regFullName: document.getElementById('trn-reg-fullname'),
    regDisplayName: document.getElementById('trn-reg-displayname'),
    regEmail: document.getElementById('trn-reg-email'),
    regWa: document.getElementById('trn-reg-wa'),
    regAge: document.getElementById('trn-reg-age'),
    regRules: document.getElementById('trn-reg-rules'),
    regFeedbackRow: document.getElementById('trn-reg-feedback-row'),
    regFeedback: document.getElementById('trn-reg-feedback'),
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
    authEmail: document.getElementById('trn-auth-email'),
    authCodeBtn: document.getElementById('trn-auth-code-btn'),
    toggleResendAccessBtn: document.getElementById('trn-toggle-resend-access-btn'),
    resendAccessForm: document.getElementById('trn-resend-access-form'),
    resendAccessEmail: document.getElementById('trn-resend-access-email'),
    resendAccessBtn: document.getElementById('trn-resend-access-btn'),

    hostRegControls: document.getElementById('trn-host-reg-controls'),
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
    winnerPayoutActions: document.getElementById('trn-winner-payout-actions'),
    resendClaimBtn: document.getElementById('trn-resend-claim-btn'),
    copyWinnerBtn: document.getElementById('trn-copy-winner-btn'),

    claimCard: document.getElementById('trn-claim-card'),
    claimStepBadge: document.getElementById('trn-claim-step-badge'),
    claimSubtitle: document.getElementById('trn-claim-subtitle'),
    claimForm: document.getElementById('trn-claim-form'),
    claimMethod: document.getElementById('trn-claim-method'),
    claimProvider: document.getElementById('trn-claim-provider'),
    claimProviderOtherWrap: document.getElementById('trn-claim-provider-other-wrap'),
    claimProviderOther: document.getElementById('trn-claim-provider-other'),
    claimAccount: document.getElementById('trn-claim-account'),
    claimAccountHint: document.getElementById('trn-claim-account-hint'),
    claimHolder: document.getElementById('trn-claim-holder'),
    claimSubmitBtn: document.getElementById('trn-claim-submit-btn'),

    claimFbForm: document.getElementById('trn-claim-feedback-form'),
    claimFbRatingGroup: document.getElementById('trn-claim-fb-rating-group'),
    claimFbTopic: document.getElementById('trn-claim-fb-topic'),
    claimFbMain: document.getElementById('trn-claim-fb-main'),
    claimFbMainHint: document.getElementById('trn-claim-fb-main-hint'),
    claimFbBugGroup: document.getElementById('trn-claim-fb-bug-group'),
    claimFbBugDetailWrap: document.getElementById('trn-claim-fb-bug-detail-wrap'),
    claimFbBugDetail: document.getElementById('trn-claim-fb-bug-detail'),
    claimFbOther: document.getElementById('trn-claim-fb-other'),
    claimFbTech: document.getElementById('trn-claim-fb-tech'),
    claimQualityNudge: document.getElementById('trn-claim-quality-nudge'),
    claimNudgeFixBtn: document.getElementById('trn-claim-nudge-fix-btn'),
    claimNudgeSendBtn: document.getElementById('trn-claim-nudge-send-btn'),
    claimFbRetryBox: document.getElementById('trn-claim-fb-retry-box'),
    claimFbRetryMsg: document.getElementById('trn-claim-fb-retry-msg'),
    claimFbRetryBtn: document.getElementById('trn-claim-fb-retry-btn'),
    claimFbSubmitBtn: document.getElementById('trn-claim-fb-submit-btn'),
    claimCompleteBox: document.getElementById('trn-claim-complete-box'),

    adminPayoutBox: document.getElementById('trn-admin-payout-box'),
    adminFbBadge: document.getElementById('trn-admin-fb-badge'),
    adminReadyBadge: document.getElementById('trn-admin-ready-badge'),
    sendClaimBtn: document.getElementById('trn-send-claim-btn'),
    viewPayoutBtn: document.getElementById('trn-view-payout-btn'),
    forfeitRunnerupBtn: document.getElementById('trn-forfeit-runnerup-btn'),
    adminPayoutDetail: document.getElementById('trn-admin-payout-detail'),
    exemptFeedbackForm: document.getElementById('trn-exempt-feedback-form'),
    exemptReasonInput: document.getElementById('trn-exempt-reason-input'),
    exemptFeedbackBtn: document.getElementById('trn-exempt-feedback-btn'),
    requestCorrectionForm: document.getElementById('trn-request-correction-form'),
    correctionReasonInput: document.getElementById('trn-correction-reason-input'),
    requestCorrectionBtn: document.getElementById('trn-request-correction-btn'),
    markPaidForm: document.getElementById('trn-mark-paid-form'),
    paidProofNote: document.getElementById('trn-paid-proof-note'),
    markPaidBtn: document.getElementById('trn-mark-paid-btn'),

    rulesFullText: document.getElementById('trn-rules-full-text'),
    rulesFeedbackBullet: document.getElementById('trn-rules-feedback-bullet'),
    adminAuditCard: document.getElementById('trn-admin-audit-card'),
    auditLog: document.getElementById('trn-audit-log'),

    returnBanner: document.getElementById('trn-return-banner'),
    returnLabel: document.getElementById('trn-return-label'),
    matchProblemBtn: document.getElementById('trn-match-problem-btn'),
    returnBtn: document.getElementById('trn-return-btn'),

    problemModal: document.getElementById('trn-problem-modal'),
    problemCloseBtn: document.getElementById('trn-problem-close-btn'),
    problemMeta: document.getElementById('trn-problem-meta'),
    problemForm: document.getElementById('trn-problem-form'),
    problemTopic: document.getElementById('trn-problem-topic'),
    problemDesc: document.getElementById('trn-problem-desc'),
    problemTech: document.getElementById('trn-problem-tech'),
    problemSubmitBtn: document.getElementById('trn-problem-submit-btn')
  };

  const state = {
    activeView: false,
    activeDetailTab: 'ringkasan',
    statusFilter: '',
    currentCode: null,
    tournament: null,
    isHost: false,
    viewerParticipantId: null,
    claimTokenValid: false,
    viewerFeedback: null,
    pollTimer: null,
    directoryTimer: null,
    otpCountdownTimer: null,
    pendingOtp: null,
    activeClaimToken: '',
    activeMatchTournamentCode: null,
    activeMatchId: null,
    activeSurveyToken: '',
    surveyInfo: null,
    surveyCompleted: false,
    claimFbRating: null,
    claimFbAdaBug: null,
    claimFeedbackClientReqId: '',
    lowQualityPromptShown: false,
    draftRestoredCode: '',
    postMatchRating: null,
    surveyRating: null,
    surveyAdaBug: null
  };

  const customSelectRegistry = new Map();

  function animatePanel(node) {
    if (!node || node.hidden) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;
    if (node._trnPanelTimer) {
      clearTimeout(node._trnPanelTimer);
      node._trnPanelTimer = null;
    }
    node.classList.remove('is-panel-entering');
    void node.offsetWidth;
    node.classList.add('is-panel-entering');
    const clearPanel = (e) => {
      if (e && e.target !== node) return;
      node.classList.remove('is-panel-entering');
      if (node._trnPanelTimer) {
        clearTimeout(node._trnPanelTimer);
        node._trnPanelTimer = null;
      }
    };
    node.addEventListener('animationend', clearPanel, { once: true });
    node._trnPanelTimer = setTimeout(clearPanel, 420);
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
    const bracketOnly = isCatur || els.createGame.value === 'urut-kilat';
    const pointsOpt = els.createFormat.querySelector('option[value="points"]');
    if (pointsOpt) {
      pointsOpt.disabled = bracketOnly;
    }
    if (bracketOnly) {
      els.createFormat.value = 'bracket';
    }
    const isPoints = els.createFormat.value === 'points';
    if (els.createTableSizeWrap) els.createTableSizeWrap.hidden = !isPoints;
    if (els.createRoundsWrap) els.createRoundsWrap.hidden = !isPoints;
    if (els.createChessFormatWrap) els.createChessFormatWrap.hidden = !isCatur;
    if (els.createChessTimeWrap) els.createChessTimeWrap.hidden = !isCatur;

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
        const slot = Math.min(idx, 5);
        card.style.setProperty('--stagger-i', String(slot));
        const clearAnim = () => card.classList.remove('is-animated');
        card.addEventListener('animationend', clearAnim, { once: true });
        setTimeout(clearAnim, 520 + slot * 32);
      }
      const top = makeEl('div', 'trn-card-top');
      const statusClass =
        item.status === 'active' || item.status === 'paused' || item.status === 'bracket_published'
          ? 'is-active'
          : isFinishedLikeStatus(item.status)
          ? 'is-finished'
          : item.status === 'cancelled'
          ? 'is-cancelled'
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
    state.claimTokenValid = false;
    state.viewerFeedback = null;
    state.activeSurveyToken = '';
    state.surveyInfo = null;
    state.surveyCompleted = false;
    state.claimFeedbackClientReqId = '';
    state.lowQualityPromptShown = false;
    state.draftRestoredCode = '';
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
      const claimTok = state.activeClaimToken || getSavedClaimToken(clean);
      if (claimTok && !state.activeClaimToken) {
        state.activeClaimToken = claimTok;
      }
      const data = await apiRequest(`/api/tournaments/${encodeURIComponent(clean)}`, {
        hostToken: saved?.hostToken || '',
        playerToken: saved?.playerToken || '',
        claimToken: claimTok
      });
      state.currentCode = clean;
      state.tournament = data.tournament;
      state.isHost = Boolean(data.isHost);
      state.viewerParticipantId = data.viewerParticipantId || null;
      state.claimTokenValid = Boolean(data.claimTokenValid);
      state.viewerFeedback = data.viewerFeedback || null;
      const pSt = data.tournament?.payout?.status;
      if (pSt === 'claim_complete' || pSt === 'paid' || pSt === 'forfeited') {
        clearSavedClaimToken(clean);
      }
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

  function formatMatchTime(ts) {
    if (!ts) return '-';
    try {
      return new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '-';
    }
  }

  function renderAdminStepper(t, byId) {
    if (!els.adminStepperCard) return;
    if (!state.isHost) {
      els.adminStepperCard.hidden = true;
      return;
    }
    els.adminStepperCard.hidden = false;
    els.adminStepperCard.replaceChildren();

    const saved = getSavedEntry(t.code);
    const hostToken = saved?.hostToken || '';

    const head = makeEl('div', 'trn-roster-head');
    head.appendChild(makeEl('h3', '', 'Kontrol Panitia (5 Tahap Resmi)'));
    const badges = makeEl('div', 'trn-host-btn-row');
    badges.appendChild(makeEl('span', 'trn-meta-pill', `Versi ${t.version || 1}`));
    head.appendChild(badges);
    els.adminStepperCard.appendChild(head);

    const stepsRow = makeEl('div', 'trn-admin-stepper');
    const stepDefs = [
      { id: 'registration', label: '1. Tutup Daftar' },
      { id: 'registration_closed', label: '2. Undi Bagan' },
      { id: 'bracket_draft', label: '3. Umumkan Bagan' },
      { id: 'bracket_published', label: '4. Mulai Turnamen' }
    ];
    const order = ['registration', 'registration_closed', 'bracket_draft', 'bracket_published', 'active', 'paused', 'dispute_window', 'payout_pending', 'finished'];
    const curRank = order.indexOf(t.status);
    for (const [idx, s] of stepDefs.entries()) {
      const done = curRank > idx;
      const current = curRank === idx;
      const chip = makeEl('span', `trn-step-chip${done ? ' is-done' : current ? ' is-current' : ''}`, s.label);
      stepsRow.appendChild(chip);
    }
    els.adminStepperCard.appendChild(stepsRow);

    if (t.bracketSummary?.summaryText) {
      els.adminStepperCard.appendChild(makeEl('p', 'modal-subtitle', `Ringkasan Bagan: ${t.bracketSummary.summaryText}`));
    }

    const btnRow = makeEl('div', 'trn-host-btn-row');
    if (t.status === 'registration') {
      const minNeed = Number(t.minPlayers || 2);
      const closeBtn = makeEl(
        'button',
        'btn btn-brass btn-compact',
        t.participantCount < minNeed
          ? `1. Tutup Pendaftaran (${t.participantCount}/${minNeed} min)`
          : `1. Tutup Pendaftaran (${t.participantCount} Peserta)`
      );
      closeBtn.type = 'button';
      closeBtn.disabled = t.participantCount < minNeed;
      closeBtn.addEventListener('click', async () => {
        closeBtn.disabled = true;
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/close-registration`, {
            method: 'POST',
            hostToken,
            body: {}
          });
          bridge.showAlert?.('Pendaftaran ditutup! Lanjut ke Langkah 2: Undi Bagan.', 'info', 3500);
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        } finally {
          closeBtn.disabled = false;
        }
      });
      btnRow.appendChild(closeBtn);
    }

    if (t.status === 'registration_closed' || t.status === 'bracket_draft') {
      const drawLabel = t.status === 'bracket_draft' ? 'Undi Ulang Bagan (Draf)' : '2. Undi Bagan (Draf Privat)';
      const drawBtn = makeEl('button', 'btn btn-brass btn-compact', drawLabel);
      drawBtn.type = 'button';
      drawBtn.addEventListener('click', async () => {
        drawBtn.disabled = true;
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/draw-bracket`, {
            method: 'POST',
            hostToken,
            body: {}
          });
          bridge.showAlert?.('Draf bagan dibuat (hanya terlihat Panitia). Periksa lalu Umumkan!', 'info', 4000);
          setDetailTab('bagan');
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        } finally {
          drawBtn.disabled = false;
        }
      });
      btnRow.appendChild(drawBtn);
    }

    if (t.status === 'bracket_draft') {
      const pubBtn = makeEl('button', 'btn btn-forest btn-compact', '3. Umumkan & Kunci Bagan');
      pubBtn.type = 'button';
      pubBtn.addEventListener('click', async () => {
        pubBtn.disabled = true;
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/publish-bracket`, {
            method: 'POST',
            hostToken,
            body: {}
          });
          bridge.showAlert?.('Bagan diumumkan ke publik & email dikirim ke peserta!', 'info', 4000);
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        } finally {
          pubBtn.disabled = false;
        }
      });
      btnRow.appendChild(pubBtn);
    }

    if (t.status === 'bracket_published') {
      const startBtn = makeEl('button', 'btn btn-forest btn-compact', '4. Mulai Turnamen Sekarang');
      startBtn.type = 'button';
      startBtn.addEventListener('click', async () => {
        startBtn.disabled = true;
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/start`, {
            method: 'POST',
            hostToken,
            body: {}
          });
          bridge.showAlert?.('Turnamen resmi dimulai! Check-in dibuka.', 'info', 4000);
          setDetailTab('bagan');
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        } finally {
          startBtn.disabled = false;
        }
      });
      btnRow.appendChild(startBtn);
    }

    if (t.status === 'active' || t.status === 'dispute_window') {
      const pauseBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Jeda Turnamen');
      pauseBtn.type = 'button';
      pauseBtn.addEventListener('click', async () => {
        const reason = window.prompt('Tuliskan alasan jeda sementara:', 'Kendala teknis sementara');
        if (!reason || reason.trim().length < 3) return;
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/pause`, {
            method: 'POST',
            hostToken,
            body: { reason: reason.trim() }
          });
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        }
      });
      btnRow.appendChild(pauseBtn);
    }

    if (t.status === 'paused') {
      const resumeBtn = makeEl('button', 'btn btn-forest btn-compact', 'Lanjutkan Turnamen');
      resumeBtn.type = 'button';
      resumeBtn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/resume`, {
            method: 'POST',
            hostToken,
            body: {}
          });
          bridge.showAlert?.('Turnamen dilanjutkan! Semua tenggat check-in disesuaikan.', 'info', 3500);
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        }
      });
      btnRow.appendChild(resumeBtn);
    }

    if (t.status !== 'finished' && t.status !== 'cancelled') {
      const cancelBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Batalkan Turnamen');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', async () => {
        const reason = window.prompt('Alasan pembatalan turnamen:', 'Dibatalkan oleh panitia');
        if (reason === null) return;
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/cancel`, {
            method: 'POST',
            hostToken,
            body: { reason: reason.trim() || 'Dibatalkan oleh panitia' }
          });
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        }
      });
      btnRow.appendChild(cancelBtn);
    }

    const delBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Hapus');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      if (!window.confirm('Hapus turnamen ini secara permanen?')) return;
      try {
        await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/delete`, {
          method: 'POST',
          hostToken,
          body: {}
        });
        removeSavedEntry(t.code);
        showHomeMode();
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });
    btnRow.appendChild(delBtn);
    els.adminStepperCard.appendChild(btnRow);

    if (t.status === 'bracket_draft' && t.format === 'bracket' && (t.participants || []).length >= 2) {
      const swapWrap = makeEl('div', 'trn-host-token-row');
      swapWrap.style.marginTop = '8px';
      const activeP = (t.participants || []).filter((p) => p.status !== 'withdrawn');
      const selA = document.createElement('select');
      const selB = document.createElement('select');
      activeP.forEach((p, i) => {
        const oA = document.createElement('option');
        oA.value = p.id;
        oA.textContent = `#${p.seed || i + 1} ${p.displayName || p.name}`;
        selA.appendChild(oA);
        const oB = document.createElement('option');
        oB.value = p.id;
        oB.textContent = `#${p.seed || i + 1} ${p.displayName || p.name}`;
        if (i === 1) oB.selected = true;
        selB.appendChild(oB);
      });
      const swapBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Tukar Posisi Seed');
      swapBtn.type = 'button';
      swapBtn.addEventListener('click', async () => {
        if (selA.value === selB.value) {
          bridge.showAlert?.('Pilih dua peserta yang berbeda untuk ditukar.');
          return;
        }
        try {
          await apiRequest(`/api/tournaments/${encodeURIComponent(t.code)}/draw-bracket`, {
            method: 'POST',
            hostToken,
            body: { swapA: selA.value, swapB: selB.value }
          });
          await loadDetail(t.code, { silent: true });
        } catch (err) {
          bridge.showAlert?.(err.message);
        }
      });
      swapWrap.append(selA, selB, swapBtn);
      els.adminStepperCard.appendChild(swapWrap);
    }

    const openReports = (t.reports || []).filter((r) => r.status === 'open');
    if (openReports.length > 0) {
      const repHead = makeEl('p', 'modal-subtitle', `Kotak Laporan Masuk (${openReports.length}):`);
      repHead.style.marginTop = '10px';
      els.adminStepperCard.appendChild(repHead);
      const list = makeEl('ul', 'trn-audit-list');
      for (const rep of openReports) {
        const li = makeEl('li', 'trn-audit-item');
        const reporter = rep.reportedByName ?? rep.reporterName ?? 'Peserta';
        const reportType = (rep.heldMatch ?? (rep.kind !== 'live_ticket')) ? 'Sengketa' : 'Tiket pertandingan';
        li.append(
          makeEl('strong', '', `${rep.matchId} • ${reporter}`),
          makeEl('span', '', `${rep.reason} (${reportType})`)
        );
        list.appendChild(li);
      }
      els.adminStepperCard.appendChild(list);
    }
  }

  function buildMatchStatusSentence(t, m, byId) {
    const validIds = (m.playerIds || []).filter(Boolean);
    const viewerId = state.viewerParticipantId;
    const isOwner = Boolean(viewerId && validIds.includes(viewerId));
    const oppNames = validIds
      .filter((pid) => pid !== viewerId)
      .map((pid) => byId.get(pid)?.displayName || byId.get(pid)?.name || 'Lawan');
    const oppText = oppNames.join(', ') || 'Lawan';

    if (m.heldByDisputeMatchId) {
      return 'Menunggu penyelesaian sengketa pada match sebelumnya.';
    }
    if (m.status === 'waiting') {
      const srcs = (m.sourceMatchIds || [])
        .filter(Boolean)
        .map((sid) => (t.matches || []).find((x) => x.id === sid))
        .filter(Boolean);
      if (srcs.length) {
        const first = srcs[0];
        const names = (first.playerIds || [])
          .filter(Boolean)
          .map((pid) => byId.get(pid)?.displayName || byId.get(pid)?.name || 'Peserta');
        return `Menunggu pemenang Match #${first.matchNumber}${names.length ? ` (${names.join(' vs ')})` : ''}.`;
      }
      return 'Menunggu pemenang babak sebelumnya.';
    }
    if (m.status === 'ready') {
      const openTxt = m.checkinOpensAt ? `Check-in dibuka ${formatMatchTime(m.checkinOpensAt)}.` : 'Menunggu jadwal check-in dibuka.';
      return isOwner ? `Lawanmu: ${oppText}. ${openTxt}` : openTxt;
    }
    if (m.status === 'checkin') {
      const checkedIds = m.checkedInPlayerIds || [];
      const meChecked = viewerId && checkedIds.includes(viewerId);
      const deadlineTxt = m.checkinDeadlineAt ? formatMatchTime(m.checkinDeadlineAt) : '-';
      if (isOwner && !meChecked) {
        const oppCheckedCount = checkedIds.filter((pid) => pid !== viewerId).length;
        const oppState = oppCheckedCount > 0 ? `${oppText} sudah check-in` : `${oppText} belum check-in`;
        return `Check-in dibuka sampai ${deadlineTxt}. ${oppState}.`;
      }
      if (isOwner && meChecked) {
        const allReady = validIds.every((pid) => checkedIds.includes(pid));
        if (allReady && m.scheduledStartAt && Date.now() < m.scheduledStartAt) {
          return `Menunggu jam mulai ${formatMatchTime(m.scheduledStartAt)}.`;
        }
        return 'Kamu sudah check-in. Menunggu lawan...';
      }
      return `Check-in terbuka (${checkedIds.length}/${validIds.length} siap).`;
    }
    if (m.status === 'playing') {
      return isOwner ? `Pertandingan berlangsung vs ${oppText}.` : 'Pertandingan sedang berlangsung.';
    }
    if (m.status === 'disputed') {
      return 'Match sedang ditinjau admin.';
    }
    if (m.status === 'completed') {
      if (!m.winnerId || m.reasonType === 'TANPA_PEMENANG') {
        return 'Match selesai tanpa pemenang.';
      }
      const rLabel = REASON_LABELS[m.reasonType] || m.reasonType || 'Normal';
      if (isOwner) {
        if (m.winnerId === viewerId) {
          const nextM = m.nextMatchId ? (t.matches || []).find((x) => x.id === m.nextMatchId) : null;
          let nextInfo = m.nextMatchId ? 'menunggu lawan' : 'Juara!';
          if (nextM) {
            const nextOpp = (nextM.playerIds || []).find((pid) => pid && pid !== viewerId);
            if (nextOpp) nextInfo = byId.get(nextOpp)?.displayName || byId.get(nextOpp)?.name || 'menunggu lawan';
          }
          return `Kamu menang vs ${oppText} (${rLabel}). Berikutnya: ${nextInfo}.`;
        }
        const winnerName = byId.get(m.winnerId)?.displayName || byId.get(m.winnerId)?.name || 'Lawan';
        return `Kamu kalah vs ${winnerName} (${rLabel}). Kamu gugur di ${m.roundName || getRoundTitle(t, m.round)}.`;
      }
      const wName = byId.get(m.winnerId)?.displayName || byId.get(m.winnerId)?.name || 'Pemenang';
      return `Dimenangkan ${wName} (${rLabel})${m.score ? ` • Skor ${m.score}` : ''}`;
    }
    return '';
  }

  function renderNextMatch(t, byId) {
    if (!els.nextMatchCard || !els.nextMatchActions) return;
    if (!state.viewerParticipantId || (t.status !== 'active' && t.status !== 'paused')) {
      els.nextMatchCard.hidden = true;
      return;
    }
    const viewerP = byId.get(state.viewerParticipantId);
    const activeMatch = (t.matches || []).find(
      (m) =>
        ['checkin', 'playing', 'ready', 'disputed'].includes(m.status) &&
        Array.isArray(m.playerIds) &&
        m.playerIds.includes(state.viewerParticipantId)
    );
    if (!activeMatch) {
      if (viewerP?.autoAdvanceRound) {
        els.nextMatchCard.hidden = false;
        const targetTitle = getRoundTitle(t, viewerP.autoAdvanceRound);
        if (els.nextMatchTitle) els.nextMatchTitle.textContent = `Lolos Otomatis ke ${targetTitle}`;
        if (els.nextMatchSub) {
          els.nextMatchSub.textContent = `Kamu lolos otomatis ke ${targetTitle} (Unggulan #${viewerP.seed || 1}).`;
        }
        els.nextMatchActions.replaceChildren();
        return;
      }
      els.nextMatchCard.hidden = true;
      return;
    }

    els.nextMatchCard.hidden = false;
    const roundTitle = activeMatch.roundName || getRoundTitle(t, activeMatch.round);
    const label = t.format === 'bracket' ? `Match #${activeMatch.matchNumber}` : `Meja #${activeMatch.matchNumber}`;
    if (els.nextMatchTitle) {
      els.nextMatchTitle.textContent = `${roundTitle} - ${label}`;
    }
    if (els.nextMatchSub) {
      els.nextMatchSub.textContent = buildMatchStatusSentence(t, activeMatch, byId);
    }

    const checkedIds = Array.isArray(activeMatch.checkedInPlayerIds) ? activeMatch.checkedInPlayerIds : [];
    const meChecked = checkedIds.includes(state.viewerParticipantId);
    els.nextMatchActions.replaceChildren();

    if (activeMatch.status === 'checkin' && !meChecked && !activeMatch.heldByDisputeMatchId && t.status === 'active') {
      const ciBtn = makeEl('button', 'btn btn-brass btn-compact', 'Check-in');
      ciBtn.type = 'button';
      ciBtn.addEventListener('click', async () => {
        ciBtn.disabled = true;
        await handleCheckInMatch(t, activeMatch);
        ciBtn.disabled = false;
      });
      els.nextMatchActions.appendChild(ciBtn);
    }

    if (activeMatch.status === 'playing' && t.status === 'active') {
      const roomBtn = makeEl('button', 'btn btn-forest btn-compact', 'Masuk Meja');
      roomBtn.type = 'button';
      roomBtn.addEventListener('click', async () => {
        roomBtn.disabled = true;
        await handleLaunchMatch(t, activeMatch, false);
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

    if (els.pauseBanner) {
      if (t.status === 'paused') {
        els.pauseBanner.hidden = false;
        els.pauseBanner.textContent = `Turnamen Dijeda Sementara: ${t.pauseReason || 'Pemeliharaan panitia'} — Seluruh jam & tenggat check-in dibekukan sementara.`;
      } else {
        els.pauseBanner.hidden = true;
      }
    }

    renderAdminStepper(t, byId);

    if (els.myTicketCard) {
      els.myTicketCard.hidden = !viewer;
      if (viewer) {
        if (els.myDisplayName) els.myDisplayName.textContent = viewer.displayName || viewer.name;
        if (els.myParticipantCode) {
          els.myParticipantCode.textContent = saved?.participantCode || 'Tersimpan di Email Konfirmasi';
        }
        const canWithdraw =
          viewer.status !== 'withdrawn' &&
          viewer.status !== 'dq' &&
          !isFinishedLikeStatus(t.status) &&
          t.status !== 'cancelled';
        if (els.leaveBtn) {
          els.leaveBtn.hidden = !canWithdraw;
          els.leaveBtn.textContent = isReg ? 'Batalkan Pendaftaran' : 'Mundur dari Turnamen';
        }
      }
    }

    if (els.disputeBanner) {
      if (t.status === 'dispute_window') {
        els.disputeBanner.hidden = false;
        els.disputeBanner.textContent = `Turnamen memasuki Masa Sanggah sebelum pencairan hadiah (${formatDateTime(t.disputeWindowEndsAt)}). Peserta masih bisa melaporkan keberatan pada tab Bagan.`;
      } else if (t.status === 'cancelled') {
        els.disputeBanner.hidden = false;
        els.disputeBanner.textContent = `Turnamen Dibatalkan: ${t.cancelReason || 'Dibatalkan oleh panitia.'}`;
      } else {
        els.disputeBanner.hidden = true;
      }
    }

    const showRegCard = isReg || (!viewer && !state.isHost) || state.isHost;
    if (els.regCard) els.regCard.hidden = !showRegCard;
    if (!showRegCard) return;

    const alreadyJoined = Boolean(viewer);
    const isFull = Boolean(t.isFull || t.participantCount >= t.maxPlayers);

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
      els.otpRequestBtn.disabled = false;
      els.otpRequestBtn.textContent = isFull
        ? `Daftar ke Daftar Tunggu (${t.waitlistCount || 0} antre)`
        : 'Kirim Kode OTP ke Email';
    }

    if (els.hostRegControls) {
      els.hostRegControls.hidden = !(state.isHost && isReg);
    }
    if (els.hostAddForm) {
      els.hostAddForm.hidden = !isReg || !state.isHost;
    }

    const fbRequired = t.feedbackRequired !== false;
    if (els.regFeedbackNotice) {
      els.regFeedbackNotice.textContent = fbRequired
        ? 'Turnamen ini bagian dari uji coba sistem. Pemenang wajib mengisi masukan singkat saat klaim hadiah.'
        : 'Turnamen ini bagian dari uji coba sistem. Pemenang sangat diharapkan mengisi masukan singkat saat klaim hadiah.';
    }
    if (els.regFeedbackRow) {
      els.regFeedbackRow.hidden = !fbRequired;
    }
    if (els.regFeedback) {
      els.regFeedback.required = fbRequired;
      if (!fbRequired) els.regFeedback.checked = true;
    }

    renderPostMatchAndSurvey(t);
  }

  function setRatingButtons(groupEl, value) {
    if (!groupEl) return;
    groupEl.querySelectorAll('.trn-star-btn').forEach((btn) => {
      const r = Number(btn.dataset.rating);
      const selected = Number.isInteger(value) && r === value;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function setYesNoButtons(groupEl, value) {
    if (!groupEl) return;
    groupEl.querySelectorAll('[data-bug]').forEach((btn) => {
      const b = btn.dataset.bug === 'true';
      const selected = typeof value === 'boolean' && b === value;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function updateMainCharHint() {
    if (!els.claimFbMain || !els.claimFbMainHint) return;
    const len = charCount(normalizeFeedbackText(els.claimFbMain.value));
    els.claimFbMainHint.textContent = `${len} / ${FEEDBACK_LIMITS.mainAnswerMax} karakter (minimal ${FEEDBACK_LIMITS.mainAnswerMin} karakter)`;
  }

  function saveCurrentClaimDraft() {
    if (!state.currentCode) return;
    writeFbDraft(state.currentCode, {
      rating: state.claimFbRating,
      topik: els.claimFbTopic?.value || '',
      jawabanUtama: els.claimFbMain?.value || '',
      adaBug: state.claimFbAdaBug,
      detailBug: els.claimFbBugDetail?.value || '',
      saranLain: els.claimFbOther?.value || '',
      includeTech: els.claimFbTech ? Boolean(els.claimFbTech.checked) : true
    });
  }

  function restoreClaimDraftIfNeeded(code) {
    if (!code || state.draftRestoredCode === code) return;
    state.draftRestoredCode = code;
    const draft = readFbDraft(code);
    if (!draft) return;
    if (Number.isInteger(draft.rating)) {
      state.claimFbRating = draft.rating;
      setRatingButtons(els.claimFbRatingGroup, state.claimFbRating);
    }
    if (els.claimFbTopic && draft.topik) {
      els.claimFbTopic.value = draft.topik;
      customSelectRegistry.get(els.claimFbTopic)?.sync();
    }
    if (els.claimFbMain && draft.jawabanUtama) {
      els.claimFbMain.value = draft.jawabanUtama;
      updateMainCharHint();
    }
    if (typeof draft.adaBug === 'boolean') {
      state.claimFbAdaBug = draft.adaBug;
      setYesNoButtons(els.claimFbBugGroup, state.claimFbAdaBug);
      if (els.claimFbBugDetailWrap) els.claimFbBugDetailWrap.hidden = !state.claimFbAdaBug;
    }
    if (els.claimFbBugDetail && draft.detailBug) {
      els.claimFbBugDetail.value = draft.detailBug;
    }
    if (els.claimFbOther && draft.saranLain) {
      els.claimFbOther.value = draft.saranLain;
    }
    if (els.claimFbTech && typeof draft.includeTech === 'boolean') {
      els.claimFbTech.checked = draft.includeTech;
    }
  }

  function renderPostMatchAndSurvey(t) {
    if (els.postMatchFbCard) {
      const vf = state.viewerFeedback;
      const pid = state.viewerParticipantId;
      const canShowPm = Boolean(
        pid &&
          vf?.eligibleForPostMatch &&
          !vf.postMatchSubmitted &&
          !isPostMatchDismissed(t.code, pid)
      );
      els.postMatchFbCard.hidden = !canShowPm;
      if (canShowPm && els.postMatchFbSub) {
        els.postMatchFbSub.textContent = vf.lastCompletedMatchId
          ? `Match ${vf.lastCompletedMatchId} sudah selesai. Beri rating 1 ketukan untuk membantu sistem Meja Main.`
          : 'Pertandinganmu sudah selesai. Beri rating 1 ketukan untuk membantu sistem Meja Main.';
      }
    }

    if (els.surveyCard) {
      const showSurvey = Boolean(state.activeSurveyToken && state.surveyInfo);
      els.surveyCard.hidden = !showSurvey;
      if (showSurvey) {
        if (els.surveySub) {
          els.surveySub.textContent = `Hai ${state.surveyInfo.displayName}, hanya 3 pertanyaan singkat (semua opsional) untuk ${state.surveyInfo.tournamentTitle}.`;
        }
        if (els.surveyForm) els.surveyForm.hidden = Boolean(state.surveyCompleted);
        if (els.surveyDoneBox) els.surveyDoneBox.hidden = !state.surveyCompleted;
      }
    }
  }

  function renderRoster(t, { animate = false } = {}) {
    if (els.tabCountPeserta) {
      els.tabCountPeserta.textContent = String(t.participantCount || 0);
    }
    if (els.rosterCount) {
      const wlNote = t.waitlistCount ? ` | +${t.waitlistCount} Tunggu` : '';
      els.rosterCount.textContent = `${t.participantCount} / ${t.maxPlayers}${wlNote}`;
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
      const seedTxt = p.seed ? `[#${p.seed}] ` : '';
      const titleText =
        p.id === state.viewerParticipantId
          ? `${idx + 1}. ${seedTxt}${baseName} (Kamu)`
          : `${idx + 1}. ${seedTxt}${baseName}`;
      const headRow = makeEl('div', 'trn-roster-title-row');
      headRow.appendChild(makeEl('strong', '', titleText));
      if (p.wins > 0 || p.losses > 0) {
        headRow.appendChild(makeEl('span', 'trn-meta-pill', `${p.wins}M - ${p.losses}K`));
      }
      if (p.autoAdvanceRound && p.status === 'auto_advance') {
        headRow.appendChild(
          makeEl('span', 'trn-checkin-badge', `Lolos Otomatis -> ${getRoundTitle(t, p.autoAdvanceRound)}`)
        );
      } else if (p.status === 'champion') {
        headRow.appendChild(makeEl('span', 'trn-escrow-pill', 'Juara 1'));
      } else if (p.status === 'withdrawn') {
        headRow.appendChild(makeEl('span', 'trn-meta-pill', 'Mundur'));
      } else if (p.status === 'dq') {
        headRow.appendChild(makeEl('span', 'trn-ip-flag', 'Diskualifikasi'));
      } else if (p.status === 'eliminated' || p.status === 'wo') {
        const gLabel = p.eliminatedRoundName ? `Gugur di ${p.eliminatedRoundName}` : p.status.toUpperCase();
        headRow.appendChild(makeEl('span', 'trn-meta-pill', gLabel));
      } else if (p.status === 'checked_in') {
        headRow.appendChild(makeEl('span', 'trn-checkin-badge', 'Checked-in'));
      } else if (p.status === 'playing') {
        headRow.appendChild(makeEl('span', 'trn-checkin-badge', 'Bertanding'));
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

      if (state.isHost && p.status !== 'withdrawn' && p.status !== 'dq') {
        const saved = getSavedEntry(t.code);
        if (['registration', 'registration_closed', 'bracket_draft'].includes(t.status)) {
          const kickBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Keluarkan');
          kickBtn.type = 'button';
          kickBtn.addEventListener('click', async () => {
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
        } else if (['active', 'paused', 'dispute_window'].includes(t.status)) {
          const dqBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Diskualifikasi');
          dqBtn.type = 'button';
          dqBtn.addEventListener('click', async () => {
            const reason = window.prompt(`Alasan diskualifikasi ${baseName}:`, 'Pelanggaran aturan turnamen');
            if (!reason) return;
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/participants/${encodeURIComponent(p.id)}/disqualify`,
                {
                  method: 'POST',
                  hostToken: saved?.hostToken || '',
                  body: { reason: reason.trim() }
                }
              );
              bridge.showAlert?.(`${baseName} didiskualifikasi.`, 'info', 3500);
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          li.appendChild(dqBtn);
        }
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
      bridge.showAlert?.('Check-in berhasil!', 'info', 2500);
      await loadDetail(t.code, { silent: true });
    } catch (err) {
      bridge.showAlert?.(err.message);
    }
  }

  async function handleDisputeMatch(t, match, isLive = false) {
    const promptTitle = isLive
      ? 'Laporkan kendala/pelanggaran ke Panitia (laga tetap berjalan):'
      : 'Ajukan sengketa hasil laga (min. 5 karakter):';
    const reason = window.prompt(promptTitle, '');
    if (reason === null) return;
    const clean = reason.trim();
    if (clean.length < 5) {
      bridge.showAlert?.('Tuliskan alasan laporan minimal 5 karakter.');
      return;
    }
    const saved = getSavedEntry(t.code);
    try {
      await apiRequest(
        `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/ticket-report`,
        {
          method: 'POST',
          playerToken: saved?.playerToken || '',
          body: { reason: clean }
        }
      );
      bridge.showAlert?.(
        isLive ? 'Laporan terkirim ke kotak masuk Panitia.' : 'Sengketa diajukan untuk ditinjau Panitia.',
        'info',
        3500
      );
      await loadDetail(t.code, { silent: true });
    } catch (err) {
      bridge.showAlert?.(err.message);
    }
  }

  async function handleLaunchMatch(t, match, isSpectator = false) {
    const saved = getSavedEntry(t.code);
    const playerName = getViewerName(t);
    try {
      if (typeof bridge.launchTournamentMatchRoom === 'function') {
        await bridge.launchTournamentMatchRoom({
          gameId: t.gameId,
          tournamentCode: t.code,
          matchId: match.id,
          roomCode: match.roomCode,
          playerToken: saved?.playerToken || '',
          isSpectator,
          playerName
        });
      } else {
        await bridge.launchMatchRoom({
          gameId: t.gameId,
          roomCode: match.roomCode || null,
          playerName,
          maxPlayers: t.format === 'bracket' ? 2 : Math.max(2, match.playerIds.filter(Boolean).length),
          isCreate: false
        });
      }

      state.activeMatchTournamentCode = t.code;
      state.activeMatchId = match.id || null;
      if (els.returnBanner && els.returnLabel) {
        els.returnLabel.textContent = t.code;
        els.returnBanner.hidden = false;
      }
    } catch (err) {
      bridge.showAlert?.(err.message);
    }
  }

  function renderMatchCard(t, match, byId, { animate = false, staggerIndex = 0 } = {}) {
    const statusCls =
      match.status === 'completed'
        ? 'is-completed'
        : match.status === 'waiting' || match.status === 'pending'
          ? 'is-pending'
          : '';
    const card = makeEl('div', `trn-match-card ${statusCls}${animate ? ' is-animated' : ''}`);
    if (animate) card.style.setProperty('--stagger-i', String(staggerIndex));

    const top = makeEl('div', 'trn-match-top');
    const labelText = t.format === 'bracket' ? `Match #${match.matchNumber}` : `Meja #${match.matchNumber}`;
    top.appendChild(makeEl('span', '', labelText));
    if (match.matchFormat === 'bo3') {
      top.appendChild(makeEl('span', 'trn-meta-pill', match.score ? `Bo3 (${match.score})` : 'Bo3'));
    }
    if (match.status === 'playing' && match.roomCode) {
      top.appendChild(makeEl('span', 'trn-room-pill', `LIVE • ${match.roomCode}`));
    } else if (match.status === 'checkin') {
      top.appendChild(makeEl('span', 'trn-checkin-badge', 'Check-in'));
    } else if (match.status === 'disputed') {
      top.appendChild(makeEl('span', 'trn-ip-flag', 'DISENGKETAKAN'));
    }
    card.appendChild(top);

    const checkedIds = Array.isArray(match.checkedInPlayerIds) ? match.checkedInPlayerIds : [];
    const playersBox = makeEl('div', 'trn-match-players');
    const validIds = (match.playerIds || []).filter(Boolean);

    if (t.format === 'bracket') {
      (match.playerIds || []).forEach((pid, sIdx) => {
        if (!pid) {
          const isEmpty = Boolean(match.slotEmpty?.[sIdx]);
          const srcId = match.sourceMatchIds?.[sIdx];
          const srcM = srcId ? (t.matches || []).find((x) => x.id === srcId) : null;
          const ph = isEmpty
            ? 'Slot Kosong (Tanpa Lawan)'
            : srcM
              ? `Pemenang Match #${srcM.matchNumber}`
              : 'Menunggu Peserta';
          playersBox.appendChild(makeEl('div', 'trn-slot is-waiting', ph));
        } else {
          const p = byId.get(pid);
          const isWinner = match.winnerId === pid;
          const isChecked = checkedIds.includes(pid);
          const slot = makeEl('div', `trn-slot ${isWinner ? 'is-winner' : ''}`);
          slot.appendChild(makeEl('span', '', p ? (p.displayName || p.name) : 'Peserta'));
          if (isWinner) {
            const rLabel =
              match.reasonType && match.reasonType !== 'SELESAI_NORMAL'
                ? ` (${REASON_LABELS[match.reasonType] || match.reasonType})`
                : '';
            slot.appendChild(makeEl('span', '', `Menang${rLabel}`));
          } else if (match.status === 'checkin' && isChecked) {
            slot.appendChild(makeEl('span', 'trn-checkin-badge', 'Siap'));
          }
          playersBox.appendChild(slot);
        }
      });
    } else {
      for (const pid of validIds) {
        const p = byId.get(pid);
        const rankIdx = Array.isArray(match.placements) ? match.placements.indexOf(pid) : -1;
        const isChecked = checkedIds.includes(pid);
        const slot = makeEl('div', `trn-slot ${rankIdx === 0 ? 'is-winner' : ''}`);
        slot.appendChild(makeEl('span', '', p ? (p.displayName || p.name) : 'Peserta'));
        if (rankIdx >= 0) {
          slot.appendChild(makeEl('span', '', `Juara ${rankIdx + 1}`));
        } else if (match.status === 'checkin' && isChecked) {
          slot.appendChild(makeEl('span', 'trn-checkin-badge', 'Siap'));
        }
        playersBox.appendChild(slot);
      }
    }
    card.appendChild(playersBox);

    const statusLine = makeEl('p', 'trn-match-status-text', buildMatchStatusSentence(t, match, byId));
    card.appendChild(statusLine);

    const isInMatch = Boolean(state.viewerParticipantId && validIds.includes(state.viewerParticipantId));
    const isRunningStage = t.status === 'active' || t.status === 'dispute_window' || t.status === 'paused';

    if (match.status === 'disputed' && match.dispute) {
      const dispBox = makeEl('div', 'trn-dispute-note');
      dispBox.appendChild(
        makeEl('span', '', `Sengketa (${match.dispute.reportedByName || 'Panitia'}): ${match.dispute.reason}`)
      );
      card.appendChild(dispBox);
    }

    if (isRunningStage) {
      const actions = makeEl('div', 'trn-match-actions');

      // Participant Check-in (ONLY when status === checkin and both slots filled)
      if (
        t.status === 'active' &&
        match.status === 'checkin' &&
        isInMatch &&
        !checkedIds.includes(state.viewerParticipantId) &&
        !match.heldByDisputeMatchId
      ) {
        const ciBtn = makeEl('button', 'btn btn-brass btn-compact', 'Check-in');
        ciBtn.type = 'button';
        ciBtn.addEventListener('click', async () => {
          ciBtn.disabled = true;
          await handleCheckInMatch(t, match);
          ciBtn.disabled = false;
        });
        actions.appendChild(ciBtn);
      }

      // Masuk Meja ONLY during `playing` for seat owners; Visitors/Admin get read-only `Tonton`
      if (match.status === 'playing' && match.roomCode) {
        if (isInMatch && !state.isHost && t.status === 'active') {
          const playBtn = makeEl('button', 'btn btn-forest btn-compact', 'Masuk Meja');
          playBtn.type = 'button';
          playBtn.addEventListener('click', async () => {
            playBtn.disabled = true;
            await handleLaunchMatch(t, match, false);
            playBtn.disabled = false;
          });
          actions.appendChild(playBtn);
        } else {
          const watchBtn = makeEl('button', 'btn btn-linen-outline btn-compact', state.isHost ? 'Pantau Meja' : 'Tonton');
          watchBtn.type = 'button';
          watchBtn.addEventListener('click', async () => {
            watchBtn.disabled = true;
            await handleLaunchMatch(t, match, true);
            watchBtn.disabled = false;
          });
          actions.appendChild(watchBtn);
        }
      }

      // Report (live ticket) vs Dispute (within 5m window after completed)
      if (isInMatch && match.status === 'playing') {
        const repBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Lapor');
        repBtn.type = 'button';
        repBtn.addEventListener('click', () => handleDisputeMatch(t, match, true));
        actions.appendChild(repBtn);
      } else if (
        isInMatch &&
        match.status === 'completed' &&
        !(match.reportedByPlayerIds || []).includes(state.viewerParticipantId) &&
        ((!match.nextMatchId && t.status === 'dispute_window') ||
          (match.reportWindowEndsAt && Date.now() <= match.reportWindowEndsAt))
      ) {
        const dispBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Ajukan Sengketa');
        dispBtn.type = 'button';
        dispBtn.addEventListener('click', () => handleDisputeMatch(t, match, false));
        actions.appendChild(dispBtn);
      }

      // Admin controls
      if (state.isHost) {
        const saved = getSavedEntry(t.code);
        const hostToken = saved?.hostToken || '';

        if (match.status === 'playing' || match.status === 'checkin') {
          const flagBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Tandai Sengketa');
          flagBtn.type = 'button';
          flagBtn.addEventListener('click', async () => {
            const reason = window.prompt('Alasan peninjauan admin:', 'Pemeriksaan panitia');
            if (!reason) return;
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/admin-dispute`,
                { method: 'POST', hostToken, body: { reason: reason.trim() } }
              );
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          actions.appendChild(flagBtn);
        }

        if (match.status === 'disputed') {
          if (match.completedAt) {
            const rejBtn = makeEl('button', 'btn btn-forest btn-compact', 'Tolak Laporan');
            rejBtn.type = 'button';
            rejBtn.addEventListener('click', async () => {
              try {
                await apiRequest(
                  `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/admin-resolve`,
                  { method: 'POST', hostToken, body: { action: 'reject_report', note: 'Hasil sah sesuai log' } }
                );
                await loadDetail(t.code, { silent: true });
              } catch (err) {
                bridge.showAlert?.(err.message);
              }
            });
            actions.appendChild(rejBtn);
          }
          if (match.roomCode) {
            const resBtn = makeEl('button', 'btn btn-forest btn-compact', 'Lanjutkan Laga');
            resBtn.type = 'button';
            resBtn.addEventListener('click', async () => {
              try {
                await apiRequest(
                  `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/admin-resolve`,
                  { method: 'POST', hostToken, body: { action: 'resume_match' } }
                );
                await loadDetail(t.code, { silent: true });
              } catch (err) {
                bridge.showAlert?.(err.message);
              }
            });
            actions.appendChild(resBtn);
          }
          const isFinal = !match.nextMatchId;
          const remBtn = makeEl(
            'button',
            'btn btn-brass btn-compact',
            isFinal && match.reasonType === 'TANPA_PEMENANG' ? 'Jadwal Ulang Final (1x)' : 'Tanding Ulang'
          );
          remBtn.type = 'button';
          remBtn.addEventListener('click', async () => {
            const act = isFinal && match.reasonType === 'TANPA_PEMENANG' ? 'reschedule_final' : 'rematch';
            try {
              await apiRequest(
                `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/admin-resolve`,
                { method: 'POST', hostToken, body: { action: act } }
              );
              await loadDetail(t.code, { silent: true });
            } catch (err) {
              bridge.showAlert?.(err.message);
            }
          });
          actions.appendChild(remBtn);

          if (isFinal) {
            const noChampBtn = makeEl('button', 'btn btn-linen-outline btn-compact', 'Tutup Tanpa Juara');
            noChampBtn.type = 'button';
            noChampBtn.addEventListener('click', async () => {
              if (!window.confirm('Tutup turnamen tanpa juara? Hadiah tidak akan dibayarkan.')) return;
              try {
                await apiRequest(
                  `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/admin-resolve`,
                  { method: 'POST', hostToken, body: { action: 'close_no_champion', note: 'Final tanpa juara' } }
                );
                await loadDetail(t.code, { silent: true });
              } catch (err) {
                bridge.showAlert?.(err.message);
              }
            });
            actions.appendChild(noChampBtn);
          }
        }

        if (t.format === 'bracket' && ['ready', 'checkin', 'playing', 'disputed'].includes(match.status)) {
          for (const pid of validIds) {
            const pName = byId.get(pid)?.displayName || byId.get(pid)?.name || 'Pemain';
            const setBtn = makeEl('button', 'btn btn-linen-outline btn-compact', `Menangkan: ${pName}`);
            setBtn.type = 'button';
            setBtn.addEventListener('click', async () => {
              const reasonType = match.status === 'disputed' ? 'KEPUTUSAN_ADMIN' : 'SELESAI_NORMAL';
              try {
                await apiRequest(
                  `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/result`,
                  { method: 'POST', hostToken, body: { winnerId: pid, reasonType } }
                );
                await loadDetail(t.code, { silent: true });
              } catch (err) {
                if (err.code === 'CASCADE_CONFIRMATION_REQUIRED' && window.confirm(err.message)) {
                  await apiRequest(
                    `/api/tournaments/${encodeURIComponent(t.code)}/matches/${encodeURIComponent(match.id)}/result`,
                    { method: 'POST', hostToken, body: { winnerId: pid, reasonType, confirmCascade: true } }
                  );
                  await loadDetail(t.code, { silent: true });
                } else {
                  bridge.showAlert?.(err.message);
                }
              }
            });
            actions.appendChild(setBtn);
          }
        }
      }

      if (actions.children.length > 0) {
        card.appendChild(actions);
      }

      if (t.format === 'points' && state.isHost && ['ready', 'checkin', 'playing', 'disputed'].includes(match.status)) {
        const form = makeEl('form', 'trn-placements-form');
        const selects = [];
        for (let rank = 1; rank <= validIds.length; rank += 1) {
          const row = makeEl('div', 'trn-placement-row');
          row.appendChild(makeEl('span', '', `Juara ${rank}:`));
          const sel = document.createElement('select');
          validIds.forEach((pid, idx) => {
            const opt = document.createElement('option');
            opt.value = pid;
            opt.textContent = byId.get(pid)?.displayName || byId.get(pid)?.name || 'Peserta';
            if (idx === rank - 1) opt.selected = true;
            sel.appendChild(opt);
          });
          selects.push(sel);
          row.appendChild(sel);
          form.appendChild(row);
          enhanceCustomSelect(sel, { compact: true });
        }

        const btnRow = makeEl('div', 'trn-match-actions');
        const saveBtn = makeEl('button', 'btn btn-forest btn-compact', 'Sahkan Urutan');
        saveBtn.type = 'submit';
        btnRow.appendChild(saveBtn);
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
                body: { placements, reasonType: match.status === 'disputed' ? 'KEPUTUSAN_ADMIN' : 'SELESAI_NORMAL' }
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
    const sample = (t.matches || []).find((m) => m.round === round);
    if (sample?.roundName) return sample.roundName;
    if (t.format === 'points') return `Ronde ${round}`;
    const remaining = t.totalRounds - round;
    if (remaining === 0) return 'Final';
    if (remaining === 1) return 'Semifinal';
    if (remaining === 2) return 'Perempat Final';
    return `Babak ${round}`;
  }

  function renderStage(t, byId, { animate = false } = {}) {
    const hideStage =
      t.status === 'registration' ||
      t.status === 'registration_closed' ||
      (!state.isHost && t.status === 'bracket_draft');
    const isPoints = t.format === 'points';
    if (els.standingsWrap) els.standingsWrap.hidden = !isPoints || hideStage;
    if (els.bracketGrid) els.bracketGrid.hidden = isPoints || hideStage;
    if (els.pointsRounds) els.pointsRounds.hidden = !isPoints || hideStage;

    if (els.drawProofPill) {
      if (t.drawSeedReveal && !hideStage) {
        els.drawProofPill.hidden = false;
        els.drawProofPill.textContent = `Seed Terbuka: ${t.drawSeedReveal.slice(0, 16)}...`;
      } else if (t.drawCommitHash && !hideStage) {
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
      els.stageHint.textContent = hideStage
        ? 'Bagan akan muncul otomatis setelah panitia mengundi & mengumumkan bagan.'
        : t.status === 'bracket_draft'
          ? 'Draf Privat Panitia — Periksa atau tukar seed sebelum diumumkan'
          : isFinishedLikeStatus(t.status)
            ? 'Turnamen selesai'
            : isPoints
              ? 'Juara 1 (+3), Juara 2 (+2), Juara 3 (+1)'
              : t.bracketSummary?.summaryText || 'Check-in lalu klik Masuk Meja saat laga dimulai';
    }

    if (hideStage) return;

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

    const isMobile = window.matchMedia?.('(max-width: 760px)').matches;

    if (!isPoints && els.bracketGrid) {
      els.bracketGrid.replaceChildren();

      const autoList = t.bracketSummary?.autoAdvance || [];
      if (autoList.length > 0) {
        const autoBanner = makeEl('div', 'trn-auto-advance-banner');
        const names = autoList.map((a) => `#${a.seed} ${a.displayName}`).join(', ');
        autoBanner.textContent = `Lolos Otomatis ke ${autoList[0].targetRoundName}: ${names}`;
        els.bracketGrid.appendChild(autoBanner);
      }

      let matchIdx = 0;
      const sortedRounds = Array.from(roundsMap.entries()).sort((a, b) => a[0] - b[0]);
      for (const [round, matches] of sortedRounds) {
        const hasActiveMatch = matches.some((m) => ['checkin', 'playing', 'disputed'].includes(m.status));
        if (isMobile) {
          const det = document.createElement('details');
          det.className = 'trn-round-accordion';
          det.open = hasActiveMatch || sortedRounds.length <= 2 || round === sortedRounds[0][0];
          const sum = makeEl('summary', 'trn-round-title', `${getRoundTitle(t, round)} (${matches.length} Match)`);
          det.appendChild(sum);
          const col = makeEl('div', 'trn-round-col');
          for (const m of matches) {
            col.appendChild(renderMatchCard(t, m, byId, { animate, staggerIndex: matchIdx }));
            matchIdx += 1;
          }
          det.appendChild(col);
          els.bracketGrid.appendChild(det);
        } else {
          const col = makeEl('div', 'trn-round-col');
          col.appendChild(makeEl('h4', 'trn-round-title', getRoundTitle(t, round)));
          for (const m of matches) {
            col.appendChild(renderMatchCard(t, m, byId, { animate, staggerIndex: matchIdx }));
            matchIdx += 1;
          }
          els.bracketGrid.appendChild(col);
        }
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
    const finishedLike = isFinishedLikeStatus(t.status);
    if (els.podiumCard && els.podiumGrid) {
      if (!hasChamp && !t.noChampion && !finishedLike) {
        els.podiumCard.hidden = true;
      } else {
        els.podiumCard.hidden = false;
        els.podiumGrid.replaceChildren();
        if (t.noChampion) {
          els.podiumGrid.appendChild(
            makeEl('div', 'trn-empty', 'Turnamen selesai tanpa juara — tidak ada hadiah yang dicairkan.')
          );
        } else {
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
              makeEl('strong', 'trn-podium-name', p.displayName || p.name)
            );
            if (t.format === 'points') {
              box.append(makeEl('small', '', `${p.points} Poin (${p.wins} Menang)`));
            }
            els.podiumGrid.appendChild(box);
          }
        }

        if (els.payoutBox) {
          const payout = t.payout || { status: 'unpaid' };
          els.payoutBox.hidden = false;
          if (t.noChampion) {
            els.payoutBox.textContent = 'Hadiah tidak dibayarkan karena turnamen berakhir tanpa juara.';
          } else {
            const statusLabel = PAYOUT_STATUS_LABELS[payout.status] || payout.status;
            const parts = [`Status Hadiah: ${statusLabel}`];
            if (t.status === 'dispute_window' && t.disputeWindowEndsAt) {
              parts.push(`Masa sanggahan berakhir: ${formatDateTime(t.disputeWindowEndsAt)}`);
            }
            if (payout.transferredToRunnerUp) parts.push('Dialihkan ke Juara 2');
            if (payout.isGuardianAccount) parts.push('Rekening Wali (<18)');
            if (payout.providerName && payout.accountMasked) {
              parts.push(`${payout.providerName} (${payout.accountMasked})`);
            }
            if (payout.correctionReason) {
              parts.push(`Catatan Koreksi: ${payout.correctionReason}`);
            }
            if (payout.proofNote) {
              parts.push(`Catatan: ${payout.proofNote}`);
            }
            els.payoutBox.textContent = parts.join(' | ');
          }
        }

        const claimantId = t.payout?.activeClaimantId || t.championId;
        const isActiveClaimant = Boolean(state.viewerParticipantId && claimantId === state.viewerParticipantId);
        if (els.winnerPayoutActions) {
          const pStatus = t.payout?.status || 'unpaid';
          els.winnerPayoutActions.hidden = !(
            isActiveClaimant &&
            !t.noChampion &&
            (pStatus === 'claim_sent' || pStatus === 'correction_requested')
          );
        }
      }
    }

    if (els.claimCard) {
      const claimantId = t.payout?.activeClaimantId || t.championId;
      const isActiveClaimant = Boolean(state.viewerParticipantId && claimantId === state.viewerParticipantId);
      const pStatus = t.payout?.status || 'unpaid';
      const fbStatus = t.payout?.feedbackStatus || 'pending';
      const fbRequired = t.feedbackRequired !== false;
      const hasClaimAccess = Boolean(
        state.activeClaimToken ||
          state.claimTokenValid ||
          (isActiveClaimant &&
            ['payout_submitted', 'submitted', 'correction_requested', 'claim_complete'].includes(pStatus))
      );

      let activeStep = null;
      if (hasChamp && !t.noChampion && hasClaimAccess && pStatus !== 'paid' && pStatus !== 'forfeited') {
        if (pStatus === 'correction_requested') {
          activeStep = 'step1';
        } else if (
          pStatus === 'payout_submitted' ||
          (pStatus === 'submitted' && fbRequired && fbStatus === 'pending')
        ) {
          activeStep = 'step2';
        } else if (pStatus === 'claim_complete') {
          activeStep = 'complete';
        } else if (
          (pStatus === 'unpaid' || pStatus === 'claim_sent') &&
          Boolean(state.activeClaimToken || state.claimTokenValid)
        ) {
          activeStep = 'step1';
        }
      }

      els.claimCard.hidden = !activeStep;
      if (activeStep === 'step1') {
        if (els.claimStepBadge) {
          els.claimStepBadge.textContent =
            pStatus === 'correction_requested' ? 'Perbaikan Data (Langkah 1/2)' : 'Langkah 1 dari 2';
        }
        if (els.claimSubtitle) {
          els.claimSubtitle.textContent =
            'Data e-wallet atau rekening hanya diminta khusus untuk pemenang resmi (batas total 7 hari) dan dienkripsi sebelum disimpan.';
        }
        if (els.claimForm) els.claimForm.hidden = false;
        if (els.claimFbForm) els.claimFbForm.hidden = true;
        if (els.claimCompleteBox) els.claimCompleteBox.hidden = true;
      } else if (activeStep === 'step2') {
        restoreClaimDraftIfNeeded(t.code);
        if (els.claimStepBadge) els.claimStepBadge.textContent = 'Langkah 2 dari 2';
        if (els.claimSubtitle) {
          els.claimSubtitle.textContent =
            'Langkah terakhir: isi masukan singkat tentang pengalaman turnamen agar klaim hadiah berstatus lengkap.';
        }
        if (els.claimForm) els.claimForm.hidden = true;
        if (els.claimFbForm) els.claimFbForm.hidden = false;
        if (els.claimCompleteBox) els.claimCompleteBox.hidden = true;
      } else if (activeStep === 'complete') {
        if (els.claimStepBadge) els.claimStepBadge.textContent = 'Klaim lengkap';
        if (els.claimSubtitle) {
          els.claimSubtitle.textContent = 'Seluruh tahapan klaim hadiah sudah selesai.';
        }
        if (els.claimForm) els.claimForm.hidden = true;
        if (els.claimFbForm) els.claimFbForm.hidden = true;
        if (els.claimCompleteBox) els.claimCompleteBox.hidden = false;
      }
    }

    if (els.adminPayoutBox) {
      els.adminPayoutBox.hidden = !(state.isHost && hasChamp && !t.noChampion);
      if (state.isHost && hasChamp && !t.noChampion) {
        const pStatus = t.payout?.status || 'unpaid';
        const fbStatus = t.payout?.feedbackStatus || 'pending';
        const fbRequired = t.feedbackRequired !== false;
        const readyToPay = Boolean(t.payout?.readyToPay);
        const canReviewOrPay = ['submitted', 'payout_submitted', 'claim_complete'].includes(pStatus);

        if (els.adminFbBadge) {
          els.adminFbBadge.textContent =
            fbStatus === 'submitted'
              ? 'Sudah'
              : fbStatus === 'exempted'
                ? 'Dibebaskan'
                : fbRequired
                  ? 'Belum'
                  : 'Opsional';
        }
        if (els.adminReadyBadge) {
          els.adminReadyBadge.textContent =
            pStatus === 'paid'
              ? 'Sudah Dibayar'
              : readyToPay
                ? 'Siap Dibayar'
                : fbRequired && fbStatus === 'pending' && canReviewOrPay
                  ? 'Menunggu Masukan Pemenang'
                  : 'Belum Siap Dibayar';
          els.adminReadyBadge.classList.toggle('is-ready', readyToPay && pStatus !== 'paid');
        }
        if (els.exemptFeedbackForm) {
          els.exemptFeedbackForm.hidden = !(
            fbRequired &&
            fbStatus === 'pending' &&
            pStatus !== 'paid' &&
            pStatus !== 'forfeited'
          );
        }
        if (els.sendClaimBtn) els.sendClaimBtn.disabled = pStatus === 'paid' || pStatus === 'forfeited';
        if (els.viewPayoutBtn) els.viewPayoutBtn.disabled = pStatus === 'unpaid' || pStatus === 'claim_sent';
        if (els.forfeitRunnerupBtn) els.forfeitRunnerupBtn.disabled = pStatus === 'paid' || pStatus === 'forfeited';
        if (els.requestCorrectionForm) els.requestCorrectionForm.hidden = !canReviewOrPay;
        if (els.markPaidForm) els.markPaidForm.hidden = !canReviewOrPay;
      }
    }

    if (els.rulesFullText) {
      const baseRule = t.rules || 'Main sportif, dilarang AFK, dan patuhi jadwal check-in panitia.';
      const sourceText = t.prizeSource ? `Sumber Hadiah: ${t.prizeSource}. ` : '';
      els.rulesFullText.textContent = `${sourceText}${baseRule}`;
    }
    if (els.rulesFeedbackBullet) {
      els.rulesFeedbackBullet.textContent =
        t.feedbackRequired !== false
          ? 'Uji Coba & Masukan Pemenang: Turnamen ini bagian dari uji coba sistem. Pemenang wajib mengisi masukan singkat saat klaim hadiah (setelah data pencairan tersimpan).'
          : 'Uji Coba & Masukan Pemenang: Turnamen ini bagian dari uji coba sistem. Pemenang sangat diharapkan mengisi masukan singkat saat klaim hadiah.';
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
        t.status === 'active' || t.status === 'paused' || t.status === 'bracket_published'
          ? 'is-active'
          : isFinishedLikeStatus(t.status)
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
    bindLettersOnlyInput(els.claimProviderOther);
    bindLettersOnlyInput(els.claimHolder);
    bindDigitsOnlyInput(els.regWa);
    bindDigitsOnlyInput(els.otpCodeInput);
    bindDigitsOnlyInput(els.claimAccount);

    const syncClaimAccountGuidance = () => {
      const method = els.claimMethod?.value || 'ewallet';
      const prov = els.claimProvider?.value || '';
      const isOther = method === 'bank' && prov === 'OTHER';
      if (els.claimProviderOtherWrap) els.claimProviderOtherWrap.hidden = !isOther;
      if (els.claimProviderOther) els.claimProviderOther.required = isOther;

      if (!els.claimAccount || !els.claimAccountHint) return;
      if (method === 'ewallet') {
        els.claimAccount.maxLength = 15;
        els.claimAccount.placeholder = 'Contoh: 081234567890';
        els.claimAccountHint.textContent = `Nomor HP ${prov || 'E-Wallet'}: 10–14 digit angka (diawali 08 atau 628).`;
      } else {
        const rule = getBankRule(method, prov);
        els.claimAccount.maxLength = rule.max;
        els.claimAccount.placeholder = `Contoh: ${rule.example}`;
        const lenLabel = rule.min === rule.max ? `tepat ${rule.min} digit` : `${rule.min}–${rule.max} digit`;
        const bankLabel = isOther ? 'bank tujuan' : prov;
        els.claimAccountHint.textContent = `Nomor rekening ${bankLabel}: ${lenLabel} angka (bukan angka acak/berulang).`;
      }
    };

    const syncClaimProviderOptions = () => {
      if (!els.claimProvider) return;
      const method = els.claimMethod?.value || 'ewallet';
      const list = PAYOUT_PROVIDERS_BY_METHOD[method] || PAYOUT_PROVIDERS_BY_METHOD.ewallet;
      els.claimProvider.replaceChildren();
      for (const item of list) {
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        els.claimProvider.appendChild(opt);
      }
      if (list.length) els.claimProvider.value = list[0].value;
      enhanceCustomSelect(els.claimProvider);
      syncClaimAccountGuidance();
    };

    els.claimMethod?.addEventListener('change', syncClaimProviderOptions);
    els.claimProvider?.addEventListener('change', syncClaimAccountGuidance);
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
    enhanceCustomSelect(els.createScheduleMode);
    enhanceCustomSelect(els.createCheckinDelay);
    enhanceCustomSelect(els.createCheckinTol);
    enhanceCustomSelect(els.createChessFormat);
    enhanceCustomSelect(els.createChessTime);
    enhanceCustomSelect(els.createVisibility);
    enhanceCustomSelect(els.claimMethod);
    enhanceCustomSelect(els.claimFbTopic);
    enhanceCustomSelect(els.problemTopic);
    syncClaimProviderOptions();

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
            scheduleMode: els.createScheduleMode?.value || 'auto_advance',
            checkinDelaySecs: Number(els.createCheckinDelay?.value || 0),
            checkinToleranceSecs: Number(els.createCheckinTol?.value || 600),
            chessFormat: els.createChessFormat?.value || 'bo3_semi_final',
            chessTimeControl: els.createChessTime?.value || '10+5',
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
      const t = state.tournament;
      const shareUrl = `${window.location.origin}/?tournament=${encodeURIComponent(t.code)}`;
      const formatText = t.format === 'points' ? `Grup Poin (${t.totalRounds} Ronde)` : 'Bracket 1v1';
      const participantCount = (t.participants || []).length;
      const inviteText = [
        `🏆 *${t.title}* — Mini Turnamen Meja Main`,
        `🎮 Game: ${t.gameName || t.gameId} (${formatText})`,
        `🎁 Hadiah: ${t.prize || '-'}`,
        t.scheduleText ? `📅 Jadwal: ${t.scheduleText}` : null,
        `👥 Peserta: ${participantCount}/${t.maxPlayers}`,
        '',
        'Daftar & pantau bagan di sini:',
        shareUrl
      ]
        .filter((line) => line !== null)
        .join('\n');
      try {
        await navigator.clipboard.writeText(inviteText);
        bridge.showAlert?.('Undangan & link turnamen disalin!', 'info', 3000);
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
      if (cleanWa) {
        const waCheck = validateIndonesianMobileDigits(cleanWa);
        if (!waCheck.ok) {
          bridge.showAlert?.(waCheck.message);
          els.regWa?.focus();
          return;
        }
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
              joinWaitlist: Boolean(state.tournament?.isFull),
              ageConfirmed: Boolean(els.regAge?.checked),
              rulesAccepted: Boolean(els.regRules?.checked),
              feedbackAccepted:
                state.tournament?.feedbackRequired === false
                  ? true
                  : Boolean(els.regFeedback?.checked)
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
          data.waitlisted
            ? `Kamu masuk Daftar Tunggu urutan #${data.waitlistPosition || 1}. Cek email untuk konfirmasi.`
            : `Pendaftaran berhasil! Kode Pesertamu: ${data.participantCode || '-'}. Cek email untuk Magic Link.`,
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
        const email = String(els.authEmail?.value || '').trim();
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/auth/code`,
          {
            method: 'POST',
            body: { participantCode: pCode, email }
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
        if (els.authEmail) els.authEmail.value = '';
        bridge.showAlert?.(`Selamat datang kembali, ${data.displayName || 'Peserta'}!`, 'info', 3500);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.authCodeBtn, false);
      }
    });

    els.toggleResendAccessBtn?.addEventListener('click', () => {
      if (!els.resendAccessForm) return;
      els.resendAccessForm.hidden = !els.resendAccessForm.hidden;
    });

    els.resendAccessForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.resendAccessBtn) return;
      setButtonLoading(els.resendAccessBtn, true, 'Mengirim...');
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/auth/resend-access`,
          {
            method: 'POST',
            body: { email: els.resendAccessEmail?.value?.trim() || '' }
          }
        );
        bridge.showAlert?.(data.message || 'Akses masuk baru telah dikirim ke email.', 'info', 5000);
        if (els.resendAccessForm) els.resendAccessForm.hidden = true;
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.resendAccessBtn, false);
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
      const isReg = state.tournament?.status === 'registration';
      const warnMsg = isReg
        ? 'Batalkan pendaftaran? Slot Anda akan dilepas untuk peserta lain.'
        : 'Mundur dari turnamen sekarang? Anda akan dianggap kalah WO pada pertandingan aktif/berikutnya.';
      if (!window.confirm(warnMsg)) return;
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
        bridge.showAlert?.('Pengunduran diri Anda telah dicatat.', 'info', 3500);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });

    els.resendClaimBtn?.addEventListener('click', async () => {
      if (!state.currentCode || !els.resendClaimBtn) return;
      const saved = getSavedEntry(state.currentCode);
      els.resendClaimBtn.disabled = true;
      try {
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/resend-claim`,
          { method: 'POST', playerToken: saved?.playerToken || '', body: {} }
        );
        if (data.claimToken) {
          state.activeClaimToken = data.claimToken;
          renderPodiumAndPayout(data.tournament, getParticipantMap(data.tournament));
        } else {
          bridge.showAlert?.('Link klaim baru (72 jam) telah dikirim ke email Anda.', 'info', 4500);
        }
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        els.resendClaimBtn.disabled = false;
      }
    });

    els.claimForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !state.activeClaimToken || !els.claimSubmitBtn) return;

      const methodType = els.claimMethod?.value || 'ewallet';
      const selectedProvider = String(els.claimProvider?.value || '').trim();
      const customOther = String(els.claimProviderOther?.value || '').replace(/\s+/g, ' ').trim();
      const cleanProvider = selectedProvider === 'OTHER' ? customOther : selectedProvider;
      const cleanAccount = String(els.claimAccount?.value || '').trim();
      const cleanHolder = String(els.claimHolder?.value || '').replace(/\s+/g, ' ').trim();
      if (!cleanProvider || cleanProvider.length < 2) {
        bridge.showAlert?.('Pilih atau isi nama provider / bank tujuan.');
        (selectedProvider === 'OTHER' ? els.claimProviderOther : els.claimProvider)?.focus();
        return;
      }
      if (selectedProvider === 'OTHER' && !LETTERS_ONLY_RE.test(cleanProvider)) {
        bridge.showAlert?.('Nama bank hanya boleh berisi huruf dan spasi.');
        els.claimProviderOther?.focus();
        return;
      }
      const accountCheck =
        methodType === 'ewallet'
          ? validateIndonesianMobileDigits(cleanAccount)
          : validateBankAccountDigits(methodType, selectedProvider === 'OTHER' ? 'OTHER' : cleanProvider, cleanAccount);
      if (!accountCheck.ok) {
        bridge.showAlert?.(accountCheck.message);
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
        const data = await apiRequest(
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
        if (data.nextStep === 'feedback') {
          setSavedClaimToken(state.currentCode, state.activeClaimToken);
          bridge.showAlert?.(
            'Data pencairan berhasil disimpan! Lanjutkan Langkah 2 (masukan singkat) untuk menuntaskan klaim.',
            'info',
            5000
          );
        } else {
          state.activeClaimToken = '';
          clearSavedClaimToken(state.currentCode);
          bridge.showAlert?.('Data pencairan berhasil disimpan dan klaim lengkap!', 'info', 5000);
        }
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.claimSubmitBtn, false);
      }
    });

    const getClaimFbPayload = () => ({
      claimToken: state.activeClaimToken || getSavedClaimToken(state.currentCode),
      rating: state.claimFbRating,
      topik: els.claimFbTopic?.value || '',
      jawabanUtama: els.claimFbMain?.value || '',
      adaBug: state.claimFbAdaBug,
      detailBug: els.claimFbBugDetail?.value || '',
      saranLain: els.claimFbOther?.value || '',
      konteksTeknis: els.claimFbTech?.checked ? buildClientTechContext() : null,
      clientRequestId: state.claimFeedbackClientReqId
    });

    const submitClaimFeedbackRequest = async () => {
      if (!state.currentCode || !els.claimFbSubmitBtn) return;
      const saved = getSavedEntry(state.currentCode);
      if (!state.claimFeedbackClientReqId) {
        state.claimFeedbackClientReqId = makeClientRequestId('winfb');
      }
      saveCurrentClaimDraft();
      if (els.claimFbRetryBox) els.claimFbRetryBox.hidden = true;
      if (els.claimQualityNudge) els.claimQualityNudge.hidden = true;
      setButtonLoading(els.claimFbSubmitBtn, true, 'Mengirim Masukan...');
      if (els.claimFbRetryBtn) els.claimFbRetryBtn.disabled = true;
      try {
        const payload = getClaimFbPayload();
        const data = await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/feedback`,
          {
            method: 'POST',
            playerToken: saved?.playerToken || '',
            claimToken: payload.claimToken,
            body: payload
          }
        );
        clearFbDraft(state.currentCode);
        clearSavedClaimToken(state.currentCode);
        state.activeClaimToken = '';
        state.claimFeedbackClientReqId = '';
        state.lowQualityPromptShown = false;
        state.claimFbRating = null;
        state.claimFbAdaBug = null;
        if (els.claimFbForm) els.claimFbForm.reset();
        setRatingButtons(els.claimFbRatingGroup, null);
        setYesNoButtons(els.claimFbBugGroup, null);
        if (els.claimFbBugDetailWrap) els.claimFbBugDetailWrap.hidden = true;
        updateMainCharHint();
        if (data.tournament) state.tournament = data.tournament;
        if (data.viewerFeedback) state.viewerFeedback = data.viewerFeedback;
        renderPodiumAndPayout(state.tournament, getParticipantMap(state.tournament));
        bridge.showAlert?.('Terima kasih! Masukan terkirim dan status Klaim lengkap.', 'info', 5000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        if (err.status && err.status >= 400 && err.status < 500 && err.code !== 'FEEDBACK_PERSIST_FAILED') {
          bridge.showAlert?.(err.message);
        } else {
          if (els.claimFbRetryMsg) {
            els.claimFbRetryMsg.textContent =
              'Masukan belum tersimpan, coba lagi. Data pencairanmu tetap aman tersimpan.';
          }
          if (els.claimFbRetryBox) els.claimFbRetryBox.hidden = false;
        }
      } finally {
        setButtonLoading(els.claimFbSubmitBtn, false);
        if (els.claimFbRetryBtn) els.claimFbRetryBtn.disabled = false;
      }
    };

    els.claimFbRatingGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('.trn-star-btn');
      if (!btn) return;
      bridge.playClickSound?.();
      state.claimFbRating = Number(btn.dataset.rating);
      setRatingButtons(els.claimFbRatingGroup, state.claimFbRating);
      saveCurrentClaimDraft();
    });

    els.claimFbBugGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bug]');
      if (!btn) return;
      bridge.playClickSound?.();
      state.claimFbAdaBug = btn.dataset.bug === 'true';
      setYesNoButtons(els.claimFbBugGroup, state.claimFbAdaBug);
      if (els.claimFbBugDetailWrap) els.claimFbBugDetailWrap.hidden = !state.claimFbAdaBug;
      saveCurrentClaimDraft();
    });

    els.claimFbTopic?.addEventListener('change', saveCurrentClaimDraft);
    els.claimFbMain?.addEventListener('input', () => {
      updateMainCharHint();
      state.lowQualityPromptShown = false;
      if (els.claimQualityNudge) els.claimQualityNudge.hidden = true;
      saveCurrentClaimDraft();
    });
    els.claimFbBugDetail?.addEventListener('input', saveCurrentClaimDraft);
    els.claimFbOther?.addEventListener('input', saveCurrentClaimDraft);
    els.claimFbTech?.addEventListener('change', saveCurrentClaimDraft);

    els.claimFbForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = validateWinnerClaimFeedback({
        rating: state.claimFbRating,
        topik: els.claimFbTopic?.value || '',
        jawabanUtama: els.claimFbMain?.value || '',
        adaBug: state.claimFbAdaBug,
        detailBug: els.claimFbBugDetail?.value || '',
        saranLain: els.claimFbOther?.value || ''
      });
      if (!val.ok) {
        bridge.showAlert?.(val.error);
        if (!state.claimFbRating) els.claimFbRatingGroup?.querySelector('.trn-star-btn')?.focus();
        else if (!els.claimFbTopic?.value) els.claimFbTopic?.focus();
        else if (typeof state.claimFbAdaBug !== 'boolean') {
          els.claimFbBugGroup?.querySelector('[data-bug]')?.focus();
        }
        else els.claimFbMain?.focus();
        return;
      }
      if (val.data.lowQuality && !state.lowQualityPromptShown) {
        state.lowQualityPromptShown = true;
        if (els.claimQualityNudge) els.claimQualityNudge.hidden = false;
        els.claimNudgeFixBtn?.focus();
        return;
      }
      await submitClaimFeedbackRequest();
    });

    els.claimNudgeFixBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      if (els.claimQualityNudge) els.claimQualityNudge.hidden = true;
      els.claimFbMain?.focus();
    });

    els.claimNudgeSendBtn?.addEventListener('click', async () => {
      bridge.playClickSound?.();
      await submitClaimFeedbackRequest();
    });

    els.claimFbRetryBtn?.addEventListener('click', async () => {
      bridge.playClickSound?.();
      await submitClaimFeedbackRequest();
    });

    els.exemptFeedbackForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.exemptFeedbackBtn) return;
      const reason = String(els.exemptReasonInput?.value || '').trim();
      if (reason.length < 4) {
        bridge.showAlert?.('Tuliskan alasan pembebasan masukan minimal 4 karakter.');
        els.exemptReasonInput?.focus();
        return;
      }
      const saved = getSavedEntry(state.currentCode);
      els.exemptFeedbackBtn.disabled = true;
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/exempt-feedback`,
          { method: 'POST', hostToken: saved?.hostToken || '', body: { reason } }
        );
        if (els.exemptReasonInput) els.exemptReasonInput.value = '';
        bridge.showAlert?.('Masukan pemenang ditandai Dibebaskan.', 'info', 4000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        els.exemptFeedbackBtn.disabled = false;
      }
    });

    els.postMatchRatingGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('.trn-star-btn');
      if (!btn) return;
      bridge.playClickSound?.();
      state.postMatchRating = Number(btn.dataset.rating);
      setRatingButtons(els.postMatchRatingGroup, state.postMatchRating);
    });

    els.postMatchCloseBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      if (state.currentCode && state.viewerParticipantId) {
        setPostMatchDismissed(state.currentCode, state.viewerParticipantId);
      }
      if (els.postMatchFbCard) els.postMatchFbCard.hidden = true;
    });

    els.postMatchFbForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.postMatchSubmitBtn) return;
      const val = validatePostMatchFeedback({
        rating: state.postMatchRating,
        jawabanUtama: els.postMatchComment?.value || ''
      });
      if (!val.ok) {
        bridge.showAlert?.(val.error);
        return;
      }
      const saved = getSavedEntry(state.currentCode);
      setButtonLoading(els.postMatchSubmitBtn, true, 'Mengirim...');
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/feedback/post-match`,
          {
            method: 'POST',
            playerToken: saved?.playerToken || '',
            body: {
              rating: val.data.rating,
              jawabanUtama: val.data.jawabanUtama,
              matchId: state.viewerFeedback?.lastCompletedMatchId || null,
              konteksTeknis: buildClientTechContext(),
              clientRequestId: makeClientRequestId('pm')
            }
          }
        );
        if (els.postMatchFbCard) els.postMatchFbCard.hidden = true;
        state.postMatchRating = null;
        if (els.postMatchComment) els.postMatchComment.value = '';
        setRatingButtons(els.postMatchRatingGroup, null);
        if (state.viewerParticipantId) {
          setPostMatchDismissed(state.currentCode, state.viewerParticipantId);
        }
        bridge.showAlert?.('Terima kasih atas masukanmu!', 'info', 4000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.postMatchSubmitBtn, false);
      }
    });

    els.surveyRatingGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('.trn-star-btn');
      if (!btn) return;
      bridge.playClickSound?.();
      state.surveyRating = Number(btn.dataset.rating);
      setRatingButtons(els.surveyRatingGroup, state.surveyRating);
    });

    els.surveyBugGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bug]');
      if (!btn) return;
      bridge.playClickSound?.();
      state.surveyAdaBug = btn.dataset.bug === 'true';
      setYesNoButtons(els.surveyBugGroup, state.surveyAdaBug);
      if (els.surveyBugDetailWrap) els.surveyBugDetailWrap.hidden = !state.surveyAdaBug;
    });

    els.surveyCloseBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      state.activeSurveyToken = '';
      state.surveyInfo = null;
      if (els.surveyCard) els.surveyCard.hidden = true;
    });

    els.surveyForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !state.activeSurveyToken || !els.surveySubmitBtn) return;
      const val = validateSurveyFeedback({
        rating: state.surveyRating,
        jawabanUtama: els.surveyMain?.value || '',
        adaBug: state.surveyAdaBug,
        detailBug: els.surveyBugDetail?.value || ''
      });
      if (!val.ok) {
        bridge.showAlert?.(val.error);
        return;
      }
      setButtonLoading(els.surveySubmitBtn, true, 'Mengirim...');
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/feedback/survey`,
          {
            method: 'POST',
            body: {
              surveyToken: state.activeSurveyToken,
              rating: val.data.rating,
              jawabanUtama: val.data.jawabanUtama,
              adaBug: val.data.adaBug,
              detailBug: val.data.detailBug,
              konteksTeknis: buildClientTechContext(),
              clientRequestId: makeClientRequestId('sv')
            }
          }
        );
        state.surveyCompleted = true;
        if (els.surveyForm) els.surveyForm.hidden = true;
        if (els.surveyDoneBox) els.surveyDoneBox.hidden = false;
        bridge.showAlert?.('Terima kasih sudah mengisi survei turnamen!', 'info', 4000);
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.surveySubmitBtn, false);
      }
    });

    const openProblemReportModal = () => {
      const targetCode = state.activeMatchTournamentCode || state.currentCode;
      if (!targetCode || !els.problemModal) return;
      const resolvedMatchId =
        state.activeMatchId || state.viewerFeedback?.lastCompletedMatchId || '';
      if (els.problemMeta) {
        els.problemMeta.textContent = resolvedMatchId
          ? `Turnamen ${targetCode} · Match ${resolvedMatchId} terlampir otomatis.`
          : `Turnamen ${targetCode} terlampir otomatis.`;
      }
      els.problemModal.hidden = false;
      els.problemDesc?.focus();
    };

    const closeProblemReportModal = () => {
      if (els.problemModal) els.problemModal.hidden = true;
    };

    els.openProblemBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      openProblemReportModal();
    });
    els.matchProblemBtn?.addEventListener('click', () => {
      bridge.playClickSound?.();
      openProblemReportModal();
    });
    els.problemCloseBtn?.addEventListener('click', closeProblemReportModal);
    els.problemModal?.addEventListener('click', (e) => {
      if (e.target === els.problemModal) closeProblemReportModal();
    });

    els.problemForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetCode = state.activeMatchTournamentCode || state.currentCode;
      if (!targetCode || !els.problemSubmitBtn) return;
      const val = validateProblemReport({
        topik: els.problemTopic?.value || '',
        jawabanUtama: els.problemDesc?.value || ''
      });
      if (!val.ok) {
        bridge.showAlert?.(val.error);
        els.problemDesc?.focus();
        return;
      }
      const saved = getSavedEntry(targetCode);
      const resolvedMatchId =
        state.activeMatchId || state.viewerFeedback?.lastCompletedMatchId || null;
      setButtonLoading(els.problemSubmitBtn, true, 'Mengirim...');
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(targetCode)}/feedback/problem-report`,
          {
            method: 'POST',
            playerToken: saved?.playerToken || '',
            hostToken: saved?.hostToken || '',
            body: {
              topik: val.data.topik,
              jawabanUtama: val.data.jawabanUtama,
              matchId: resolvedMatchId,
              konteksTeknis: els.problemTech?.checked ? buildClientTechContext() : null,
              clientRequestId: makeClientRequestId('pr')
            }
          }
        );
        if (els.problemDesc) els.problemDesc.value = '';
        closeProblemReportModal();
        bridge.showAlert?.('Laporan masalah terkirim ke penyelenggara. Terima kasih!', 'info', 4000);
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        setButtonLoading(els.problemSubmitBtn, false);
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
          const fbLabel =
            d.feedbackStatus === 'submitted'
              ? 'Sudah'
              : d.feedbackStatus === 'exempted'
                ? 'Dibebaskan'
                : 'Belum';
          const readyLabel = d.readyToPay ? 'Siap Dibayar' : 'Belum Siap';
          const guardianInfo = d.isGuardianAccount ? ` | Wali (<18): ${d.guardianName} (${d.guardianRelation})` : '';
          const dupWarn = d.duplicateAccountFlag ? ' | PERINGATAN: Nomor dipakai turnamen lain!' : '';
          els.adminPayoutDetail.textContent = `${d.methodType || '-'} | ${d.providerName || '-'} | ${d.accountNumber || '-'} | a.n. ${d.accountName || '-'} (Terdaftar: ${d.registeredFullName || '-'}, Cek Nama: ${matchBadge}, Masukan: ${fbLabel}, ${readyLabel})${guardianInfo}${dupWarn}`;
        }
      } catch (err) {
        bridge.showAlert?.(err.message);
      }
    });

    els.requestCorrectionForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentCode || !els.requestCorrectionBtn) return;
      const reason = String(els.correctionReasonInput?.value || '').trim();
      if (reason.length < 4) {
        bridge.showAlert?.('Tuliskan alasan koreksi minimal 4 karakter.');
        return;
      }
      const saved = getSavedEntry(state.currentCode);
      els.requestCorrectionBtn.disabled = true;
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/request-correction`,
          { method: 'POST', hostToken: saved?.hostToken || '', body: { reason } }
        );
        if (els.correctionReasonInput) els.correctionReasonInput.value = '';
        bridge.showAlert?.('Permintaan koreksi data dikirim ke pemenang (batas 3 hari).', 'info', 4000);
        await loadDetail(state.currentCode, { silent: true });
      } catch (err) {
        bridge.showAlert?.(err.message);
      } finally {
        els.requestCorrectionBtn.disabled = false;
      }
    });

    els.forfeitRunnerupBtn?.addEventListener('click', async () => {
      if (!state.currentCode) return;
      if (!window.confirm('Alihkan hak klaim ke Juara 2 (atau hanguskan jika sudah pernah dialihkan)?')) return;
      const saved = getSavedEntry(state.currentCode);
      try {
        await apiRequest(
          `/api/tournaments/${encodeURIComponent(state.currentCode)}/payout/forfeit-to-runnerup`,
          { method: 'POST', hostToken: saved?.hostToken || '', body: {} }
        );
        bridge.showAlert?.('Status hak klaim hadiah diperbarui.', 'info', 4000);
        await loadDetail(state.currentCode, { silent: true });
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
    bridge.setView('tournament', { fromPopState, replaceHistory, subView: 'home', code: '' });
    if (els.adminPanel) els.adminPanel.hidden = true;
    showHomeMode({ fromPopState: true });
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

  async function openWithDeepLink({ code, magicToken = '', claimToken = '', surveyToken = '' } = {}) {
    const clean = normalizeTournamentCode(code);
    if (!clean) {
      openHome({ replaceHistory: true });
      return;
    }
    bridge.setView('tournament', { fromPopState: true });
    state.activeClaimToken = claimToken || getSavedClaimToken(clean) || '';
    if (claimToken) setSavedClaimToken(clean, claimToken);
    state.activeSurveyToken = surveyToken || '';
    state.surveyInfo = null;
    state.surveyCompleted = false;
    if (surveyToken) {
      try {
        const sv = await apiRequest(
          `/api/tournaments/${encodeURIComponent(clean)}/feedback/survey?token=${encodeURIComponent(surveyToken)}`
        );
        state.surveyInfo = sv;
      } catch (err) {
        state.activeSurveyToken = '';
        bridge.showAlert?.(err.message);
      }
    }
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
    state.activeMatchId = null;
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
