import { loadBrowserDictionary, resetBrowserDictionaryCache } from './dictionary.js?v=7';
import {
  AVAILABLE_CATEGORIES,
  SAMBUNG_KATA_GAME_ID,
  computeTurnDurationMs,
  createInitialState,
  handleSurrender,
  handleTimeout,
  normalizeConfig,
  recordWrongAttempt,
  serializePublicState,
  submitWord,
  validateWord
} from './engine.js?v=6';
import { chooseBotWord, getBotThinkDelayMs } from './bot.js?v=6';
import { SambungKataOnlineClient } from './onlineClient.js?v=5';
import { SambungKataRenderer } from './renderer.js?v=5';
import { renderBoardJoinRequests, renderBoardLobbySeats } from '../shared/boardLobbyUi.js?v=5';
import { syncTournamentRoomHud } from '../shared/boardOnlineBase.js?v=55';
import { bindAdminCsv } from './adminCsvUi.js?v=5';
import { renderOnlineLobbyBanner } from '../shared/onlineLobbyBanner.js?v=1';
import { bindMobileWordInput } from './mobileKeyboard.js?v=1';

const LOCAL_SNAPSHOT_KEY = 'sambung-kata-local-snapshot';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function initSambungKataModule(ctx) {
  const { sound, setView, navigateWithTransition, showAlert, sanitizeName, syncRoomChatUI, openRulesModal } = ctx;

  const rootSetup = document.getElementById('view-sambung-setup');
  const rootLobby = document.getElementById('view-sambung-lobby');
  const rootPlay = document.getElementById('view-sambung-play');
  if (!rootSetup || !rootLobby || !rootPlay) return null;

  const els = {
    playView: rootPlay,
    backBtn: document.getElementById('sambung-back-hub-btn'),
    openStatsBtn: document.getElementById('sambung-open-stats-btn'),
    openAdminBtn: document.getElementById('sambung-open-admin-btn'),
    modeTabs: Array.from(rootSetup.querySelectorAll('.mode-tab')),
    setupGrid: document.getElementById('sambung-setup-grid'),
    localForm: document.getElementById('sambung-local-form'),
    localTitle: document.getElementById('sambung-local-title'),
    localDesc: document.getElementById('sambung-local-desc'),
    localSubmitBtn: document.getElementById('sambung-local-start-btn'),
    playerCountGrid: document.getElementById('sambung-player-count-grid'),
    playerInputsWrap: document.getElementById('sambung-player-inputs'),

    gameModeGrid: document.getElementById('sambung-gamemode-grid'),
    categoryWrap: document.getElementById('sambung-category-wrap'),
    categoryChips: document.getElementById('sambung-category-chips'),
    categoryCount: document.getElementById('sambung-category-count'),
    catSelectAllBtn: document.getElementById('sambung-cat-select-all-btn'),
    catResetBtn: document.getElementById('sambung-cat-reset-btn'),
    customWrap: document.getElementById('sambung-custom-wrap'),
    slangToggle: document.getElementById('sambung-slang-toggle'),
    regionalToggle: document.getElementById('sambung-regional-toggle'),
    geoToggle: document.getElementById('sambung-geo-toggle'),
    properToggle: document.getElementById('sambung-proper-toggle'),
    compoundToggle: document.getElementById('sambung-compound-toggle'),

    prefixGrid: document.getElementById('sambung-prefix-grid'),
    timerGrid: document.getElementById('sambung-timer-grid'),
    livesGrid: document.getElementById('sambung-lives-grid'),
    botDiffWrap: document.getElementById('sambung-bot-diff-wrap'),
    botDiffGrid: document.getElementById('sambung-bot-diff-grid'),
    accelToggle: document.getElementById('sambung-accel-toggle'),
    streakToggle: document.getElementById('sambung-streak-toggle'),
    newWordToggle: document.getElementById('sambung-new-word-toggle'),

    onlineCreateWrap: document.getElementById('sambung-online-create-wrap'),
    createForm: document.getElementById('sambung-create-form'),
    hostName: document.getElementById('sambung-host-name'),
    visGrid: document.getElementById('sambung-visibility-grid'),
    fillBotsToggle: document.getElementById('sambung-fill-bots-toggle'),
    switchJoinBtn: document.getElementById('sambung-switch-join-btn'),

    joinStage: document.getElementById('sambung-join-stage'),
    joinForm: document.getElementById('sambung-join-form'),
    guestName: document.getElementById('sambung-guest-name'),
    roomCodeInput: document.getElementById('sambung-room-code-input'),
    switchCreateBtn: document.getElementById('sambung-switch-create-btn'),

    browseStage: document.getElementById('sambung-browse-stage'),
    browseRefreshBtn: document.getElementById('sambung-browse-refresh-btn'),
    browseGuestName: document.getElementById('sambung-browse-guest-name'),
    browseList: document.getElementById('sambung-server-list'),
    reqWaitCard: document.getElementById('sambung-request-wait-card'),
    reqWaitDetail: document.getElementById('sambung-request-wait-detail'),
    reqCancelBtn: document.getElementById('sambung-request-cancel-btn'),

    lobbyCode: document.getElementById('sambung-lobby-code'),
    copyCodeBtn: document.getElementById('sambung-copy-code-btn'),
    copyLinkBtn: document.getElementById('sambung-copy-link-btn'),
    lobbyPlayersGrid: document.getElementById('sambung-lobby-players'),
    lobbyRequestsWrap: document.getElementById('sambung-lobby-requests-wrap'),
    lobbyRequestsCount: document.getElementById('sambung-lobby-requests-count'),
    lobbyRequestsList: document.getElementById('sambung-lobby-requests-list'),
    lobbyRulesSummary: document.getElementById('sambung-lobby-rules-summary'),
    lobbyConfigWrap: document.getElementById('sambung-lobby-config-wrap'),
    lobbyGameModeGrid: document.getElementById('sambung-lobby-gamemode-grid'),
    lobbyCategoryWrap: document.getElementById('sambung-lobby-category-wrap'),
    lobbyCustomWrap: document.getElementById('sambung-lobby-custom-wrap'),
    lobbyCategoryChips: document.getElementById('sambung-lobby-category-chips'),
    lobbyPrefixGrid: document.getElementById('sambung-lobby-prefix-grid'),
    lobbyMaxPlayersGrid: document.getElementById('sambung-lobby-max-players-grid'),
    lobbyTimerGrid: document.getElementById('sambung-lobby-timer-grid'),
    lobbyLivesGrid: document.getElementById('sambung-lobby-lives-grid'),
    lobbyVisGrid: document.getElementById('sambung-lobby-visibility-grid'),
    lobbyBotDiffGrid: document.getElementById('sambung-lobby-bot-diff-grid'),
    lobbyAccelToggle: document.getElementById('sambung-lobby-accel-toggle'),
    lobbyStreakToggle: document.getElementById('sambung-lobby-streak-toggle'),
    lobbyNewWordToggle: document.getElementById('sambung-lobby-new-word-toggle'),
    lobbyFillBotsToggle: document.getElementById('sambung-lobby-fill-bots-toggle'),
    lobbyWaitNote: document.getElementById('sambung-lobby-wait-note'),
    lobbyLeaveBtn: document.getElementById('sambung-lobby-leave-btn'),
    lobbyStartBtn: document.getElementById('sambung-lobby-start-btn'),

    playMeta: document.getElementById('sambung-play-meta'),
    connBadge: document.getElementById('sambung-conn-badge'),
    spectatorBadge: document.getElementById('sambung-spectator-badge'),
    resignBtn: document.getElementById('sambung-resign-btn'),
    chatBtn: document.getElementById('sambung-play-chat-btn'),
    rulesBtn: document.getElementById('sambung-play-rules-btn'),
    soundBtn: document.getElementById('sambung-play-sound-btn'),
    exitBtn: document.getElementById('sambung-play-exit-btn'),

    seatsGrid: document.getElementById('sambung-seats-grid'),
    turnBanner: document.getElementById('sambung-turn-banner'),
    wordTiles: document.getElementById('sambung-word-tiles'),
    wordMeta: document.getElementById('sambung-word-meta'),
    comboBanner: document.getElementById('sambung-combo-banner'),
    floatBonus: document.getElementById('sambung-float-bonus'),
    validatingPill: document.getElementById('sambung-validating-pill'),
    usedCount: document.getElementById('sambung-used-count'),
    timerBar: document.getElementById('sambung-timer-bar'),
    timerText: document.getElementById('sambung-timer-text'),
    callout: document.getElementById('sambung-callout'),
    chainList: document.getElementById('sambung-chain-list'),

    wordForm: document.getElementById('sambung-word-form'),
    inputWrap: document.getElementById('sambung-input-wrap'),
    prefixBadge: document.getElementById('sambung-prefix-badge'),
    prefixHint: document.getElementById('sambung-prefix-hint'),
    wordInput: document.getElementById('sambung-word-input'),
    wordSubmitBtn: document.getElementById('sambung-word-submit-btn'),
    inputError: document.getElementById('sambung-input-error'),

    resultModal: document.getElementById('sambung-result-modal'),
    resultBadge: document.getElementById('sambung-result-badge'),
    resultTitle: document.getElementById('sambung-result-title'),
    resultSubtitle: document.getElementById('sambung-result-subtitle'),
    resultSummary: document.getElementById('sambung-result-summary'),
    resultMenuBtn: document.getElementById('sambung-result-menu-btn'),
    resultRematchBtn: document.getElementById('sambung-result-rematch-btn'),

    statsModal: document.getElementById('sambung-stats-modal'),
    statsCloseBtn: document.getElementById('sambung-stats-close-btn'),
    statsNameInput: document.getElementById('sambung-stats-name-input'),
    statsLoadBtn: document.getElementById('sambung-stats-load-btn'),
    statsBody: document.getElementById('sambung-stats-body'),

    adminModal: document.getElementById('sambung-admin-modal'),
    adminCloseBtn: document.getElementById('sambung-admin-close-btn'),
    adminAuthForm: document.getElementById('sambung-admin-auth-form'),
    adminKeyInput: document.getElementById('sambung-admin-key-input'),
    adminStatus: document.getElementById('sambung-admin-status'),
    adminWorkspace: document.getElementById('sambung-admin-workspace'),
    adminSummary: document.getElementById('sambung-admin-summary'),
    adminSearch: document.getElementById('sambung-admin-search'),
    adminFilterStatus: document.getElementById('sambung-admin-filter-status'),
    adminFilterCat: document.getElementById('sambung-admin-filter-cat'),
    adminRefreshBtn: document.getElementById('sambung-admin-refresh-btn'),
    adminAddForm: document.getElementById('sambung-admin-add-form'),
    adminAddWord: document.getElementById('sambung-admin-add-word'),
    adminAddCat: document.getElementById('sambung-admin-add-cat'),
    adminAddLang: document.getElementById('sambung-admin-add-lang'),
    adminAddMeaning: document.getElementById('sambung-admin-add-meaning'),
    adminList: document.getElementById('sambung-admin-list'),
    adminBulkJson: document.getElementById('sambung-admin-bulk-json'),
    adminBulkBtn: document.getElementById('sambung-admin-bulk-btn'),
    adminStreakMax: document.getElementById('sambung-admin-streak-max'),
    adminSaveCfgBtn: document.getElementById('sambung-admin-save-cfg-btn')
  };

  const renderer = new SambungKataRenderer(els);

  const localState = {
    setupMode: 'solo',
    activeMode: 'solo',
    playerCount: 2,
    visibility: 'public',
    config: normalizeConfig({}),
    dictionary: null,
    game: null,
    room: null,
    paused: false,
    pauseStartedAt: null,
    onlineDeadlineAt: 0,
    lastRoundRendered: 0,
    lastEventMessage: '',
    tickTimer: null,
    botTimer: null,
    calloutTimer: null,
    reqPollTimer: null,
    submitting: false,
    resultPending: false,
    adminKey: '',
    categories: [...AVAILABLE_CATEGORIES],
    adminOffset: 0,
    adminTotal: 0
  };

  function setCategoryCatalog(categories) {
    const catalog = new Map(AVAILABLE_CATEGORIES.map((c) => [c.id, c]));
    for (const c of categories || []) {
      if (c && /^[A-Z][A-Z0-9_]{0,47}$/.test(c.id)) catalog.set(c.id, { id: c.id, label: c.label || c.id });
    }
    localState.categories = [...catalog.values()];
    const selected = els.adminFilterCat?.value || '';
    if (els.adminFilterCat) {
      els.adminFilterCat.replaceChildren(new Option('Semua Kategori', ''), ...localState.categories.map((c) => new Option(`${c.label} (${c.id})`, c.id)));
      els.adminFilterCat.value = selected;
    }
    renderCategoryChips();
  }

  fetch('/api/sambung-kata/dictionary/categories').then((res) => res.ok ? res.json() : null)
    .then((data) => { if (data?.categories) setCategoryCatalog(data.categories); }).catch(() => {});

  loadBrowserDictionary().then((dict) => {
    localState.dictionary = dict;
  }).catch(() => {});

  async function ensureDictionary() {
    if (localState.dictionary) return localState.dictionary;
    const dict = await loadBrowserDictionary();
    localState.dictionary = dict;
    return dict;
  }

  async function refreshImportedDictionary() {
    resetBrowserDictionaryCache();
    localState.dictionary = null;
    await Promise.all([ensureDictionary(), refreshAdminDashboard()]);
  }

  function renderCategoryChips() {
    const selected = new Set(localState.config.allowedCategories || []);
    const selectedCount = selected.size;
    const totalCount = localState.categories.length;

    if (els.categoryCount) {
      els.categoryCount.textContent = `${selectedCount} / ${totalCount} dipilih`;
    }
    if (els.catSelectAllBtn) {
      els.catSelectAllBtn.disabled = selectedCount >= totalCount;
    }
    if (els.catResetBtn) {
      els.catResetBtn.disabled = selectedCount === 0;
    }
    if (els.categoryChips) {
      els.categoryChips.innerHTML = localState.categories.map((cat) => {
        const isOn = selected.has(cat.id);
        return `<button type="button" class="count-pill${isOn ? ' is-selected' : ''}" data-sambung-cat="${escapeHtml(cat.id)}" aria-pressed="${isOn}">${escapeHtml(cat.label)}</button>`;
      }).join('');
    }
    if (els.adminFilterCat && els.adminFilterCat.options.length <= 1) {
      for (const cat of localState.categories) {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = `${cat.label} (${cat.id})`;
        els.adminFilterCat.appendChild(opt);
      }
    }
  }

  function showCallout(text, kind = 'info', durationMs = 2400) {
    clearTimeout(localState.calloutTimer);
    renderer.showCallout(text, kind);
    localState.calloutTimer = setTimeout(() => renderer.hideCallout(), durationMs);
  }

  function showInputError(msg) {
    if (els.inputError) {
      els.inputError.textContent = msg;
      els.inputError.hidden = !msg;
    }
    if (els.inputWrap && msg) {
      els.inputWrap.classList.remove('is-shake');
      void els.inputWrap.offsetWidth;
      els.inputWrap.classList.add('is-shake');
    }
  }

  function clearInputError() {
    if (els.inputError) {
      els.inputError.textContent = '';
      els.inputError.hidden = true;
    }
    els.inputWrap?.classList.remove('is-shake');
  }

  function stopTimers() {
    clearInterval(localState.tickTimer);
    localState.tickTimer = null;
    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    clearTimeout(localState.calloutTimer);
    localState.calloutTimer = null;
    clearInterval(localState.reqPollTimer);
    localState.reqPollTimer = null;
  }

  function persistLocalSnapshot() {
    if (localState.activeMode === 'online' || !localState.game || localState.game.phase === 'finished') {
      clearLocalSnapshot();
      return;
    }
    try {
      sessionStorage.setItem(
        LOCAL_SNAPSHOT_KEY,
        JSON.stringify({
          activeMode: localState.activeMode,
          game: localState.game,
          savedAt: Date.now()
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearLocalSnapshot() {
    try {
      sessionStorage.removeItem(LOCAL_SNAPSHOT_KEY);
    } catch {
      // Ignore
    }
  }

  async function restoreLocalSnapshot() {
    try {
      const raw = sessionStorage.getItem(LOCAL_SNAPSHOT_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed?.game || parsed.game.phase !== 'playing') {
        clearLocalSnapshot();
        return false;
      }
      await ensureDictionary();
      const now = Date.now();
      const elapsed = Math.max(0, now - (parsed.savedAt || now));
      const g = parsed.game;
      g.turnStartedAt = (g.turnStartedAt || now) + elapsed;
      g.turnDeadlineAt = (g.turnDeadlineAt || now + (g.turnDurationMs || 15000)) + elapsed;
      localState.activeMode = parsed.activeMode === 'local_multi' ? 'local_multi' : 'solo';
      localState.room = null;
      setView('sambung_play');
      applyGameState(g);
      return true;
    } catch {
      clearLocalSnapshot();
      return false;
    }
  }

  function updateGroupSelection(container, attr, value) {
    if (!container) return;
    container.querySelectorAll(`[data-${attr}]`).forEach((btn) => {
      const match = btn.getAttribute(`data-${attr}`) === String(value);
      btn.classList.toggle('is-selected', match);
      btn.setAttribute('aria-pressed', String(match));
    });
  }

  function renderPlayerNameInputs() {
    if (!els.playerInputsWrap) return;
    const isSolo = localState.setupMode === 'solo';
    const isLocal = localState.setupMode === 'local_multi';
    els.playerInputsWrap.innerHTML = '';
    if (!isSolo && !isLocal) return;

    const count = isSolo ? 1 : localState.playerCount;
    for (let i = 0; i < count; i += 1) {
      const wrap = document.createElement('div');
      wrap.className = 'field';
      wrap.innerHTML = `
        <label for="sambung-p-${i}">${isSolo ? 'Nama Anda' : `Pemain ${i + 1}`}</label>
        <input type="text" id="sambung-p-${i}" maxlength="12" value="Pemain ${i + 1}" />
      `;
      els.playerInputsWrap.appendChild(wrap);
    }
  }

  function syncSetupOptionButtons() {
    updateGroupSelection(els.playerCountGrid, 'sambung-players', localState.playerCount);
    updateGroupSelection(els.gameModeGrid, 'sambung-gamemode', localState.config.gameMode);
    updateGroupSelection(els.prefixGrid, 'sambung-prefix', localState.config.prefixMode);
    updateGroupSelection(els.timerGrid, 'sambung-timer', localState.config.turnTimerSeconds);
    updateGroupSelection(els.livesGrid, 'sambung-lives', localState.config.initialLives);
    updateGroupSelection(els.botDiffGrid, 'sambung-bot-diff', localState.config.botDifficulty);
    updateGroupSelection(els.visGrid, 'sambung-vis', localState.visibility);

    if (els.categoryWrap) {
      els.categoryWrap.hidden = !['kategori', 'custom'].includes(localState.config.gameMode);
    }
    if (els.customWrap) {
      els.customWrap.hidden = localState.config.gameMode !== 'custom';
    }
    if (els.slangToggle) els.slangToggle.checked = Boolean(localState.config.allowSlang);
    if (els.regionalToggle) els.regionalToggle.checked = Boolean(localState.config.allowRegional);
    if (els.geoToggle) els.geoToggle.checked = Boolean(localState.config.allowGeography);
    if (els.properToggle) els.properToggle.checked = Boolean(localState.config.allowProperNoun);
    if (els.compoundToggle) els.compoundToggle.checked = Boolean(localState.config.allowMultiWord && localState.config.allowHyphen);

    if (els.accelToggle) els.accelToggle.checked = Boolean(localState.config.accelerateTimer);
    if (els.streakToggle) els.streakToggle.checked = Boolean(localState.config.streakEnabled);
    if (els.newWordToggle) els.newWordToggle.checked = Boolean(localState.config.allowNewWordValidation);
    if (els.fillBotsToggle) els.fillBotsToggle.checked = Boolean(localState.config.fillWithBots);
    if (els.botDiffWrap) {
      els.botDiffWrap.hidden = localState.setupMode === 'local_multi' || (localState.setupMode === 'online_create' && !localState.config.fillWithBots);
    }
    renderCategoryChips();
  }

  function switchSetupMode(mode) {
    localState.setupMode = mode;
    els.modeTabs.forEach((t) => {
      const act = t.dataset.mode === mode;
      t.classList.toggle('is-active', act);
      t.setAttribute('aria-selected', String(act));
    });

    const isJoin = mode === 'online_join';
    const isBrowse = mode === 'online_browse';
    const isCreate = mode === 'online_create';
    const isLocal = mode === 'solo' || mode === 'local_multi';

    els.setupGrid.hidden = isJoin || isBrowse;
    els.joinStage.hidden = !isJoin;
    els.browseStage.hidden = !isBrowse;
    els.localForm.hidden = !isLocal;
    els.onlineCreateWrap.hidden = !isCreate;

    if (isLocal) {
      els.localTitle.textContent = mode === 'solo' ? 'Main Solo vs Bot' : 'Main Lokal 1 Layar';
      els.localDesc.textContent = mode === 'solo'
        ? 'Adu cepat menyambung kosakata melawan 1–3 Bot dengan sistem Streak.'
        : 'Bergiliran mengetik kata sambungan 2–6 pemain di satu perangkat.';
    }
    renderPlayerNameInputs();
    syncSetupOptionButtons();
    if (isBrowse) refreshServerBrowser();
  }

  function isMyTurnControl(state) {
    if (!state || state.phase !== 'playing') return false;
    if (onlineClient.isSpectator && localState.activeMode === 'online') return false;
    const active = state.players?.[state.currentTurn];
    if (!active || active.isBot || !active.alive) return false;
    if (localState.activeMode === 'online') {
      return active.id === onlineClient.playerId;
    }
    return true;
  }

  function getResignActor(state) {
    if (!state || state.phase !== 'playing') return null;
    if (localState.activeMode === 'online') {
      const me = state.players?.find((p) => p.id === onlineClient.playerId);
      return me && me.alive && !me.surrendered ? me : null;
    }
    if (localState.activeMode === 'solo') {
      const human = state.players?.find((p) => !p.isBot && p.alive);
      return human || null;
    }
    const active = state.players?.[state.currentTurn];
    return active && active.alive && !active.isBot ? active : null;
  }

  function syncPlayControls(state) {
    const canType = isMyTurnControl(state) && !localState.submitting;
    const active = state?.players?.[state.currentTurn];
    const sharingNote = document.getElementById('sambung-typing-sharing-note');
    if (sharingNote) sharingNote.hidden = localState.activeMode !== 'online';
    if (els.wordInput) {
      els.wordInput.disabled = !canType;
      els.wordInput.placeholder = canType
        ? `Ketik kata awalan ${String(state.requiredPrefix || '').toUpperCase()}…`
        : (active ? `Menunggu ${active.name}…` : 'Menunggu…');
      if (canType && !localState.paused && document.activeElement !== els.wordInput && window.innerWidth >= 768) {
        els.wordInput.focus({ preventScroll: true });
      }
    }
    if (els.wordSubmitBtn) {
      els.wordSubmitBtn.disabled = !canType;
    }
    if (els.resignBtn) {
      els.resignBtn.hidden = Boolean(onlineClient.isSpectator && localState.activeMode === 'online') || !getResignActor(state);
    }
    if (els.chatBtn) {
      els.chatBtn.hidden = localState.activeMode !== 'online' || Boolean(onlineClient.isSpectator);
    }
  }

  function recordLocalMatchStats(state) {
    if (!state || state.phase !== 'finished' || localState.activeMode === 'online') return;
    const winnerId = state.winnerId;
    for (const p of state.players || []) {
      if (p.isBot) continue;
      fetch('/api/sambung-kata/stats/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerKey: p.name || p.id,
          displayName: p.name,
          summary: {
            totalCorrectAnswers: p.totalCorrectAnswers || p.wordsAccepted || 0,
            totalWrongAnswers: p.totalWrongAnswers || 0,
            highestStreak: p.highestStreak || 0,
            totalStreakBonus: p.totalStreakBonus || 0,
            newWordsFound: p.newWordsFound || 0,
            score: p.score || 0,
            won: p.id === winnerId,
            categoriesUsed: p.categoriesUsed || {},
            languagesUsed: p.languagesUsed || {}
          }
        })
      }).catch(() => {});
    }
  }

  function startCountdownTick() {
    clearInterval(localState.tickTimer);
    localState.tickTimer = setInterval(() => {
      const g = localState.game;
      if (!g || g.phase !== 'playing' || localState.paused || localState.submitting) return;

      const now = Date.now();
      const remainingMs = localState.activeMode === 'online'
        ? Math.max(0, localState.onlineDeadlineAt - now)
        : Math.max(0, (g.turnDeadlineAt || now) - now);

      renderer.updateTimer(g, remainingMs, sound);

      if (localState.activeMode !== 'online' && remainingMs <= 0) {
        clearInterval(localState.tickTimer);
        localState.tickTimer = null;
        clearTimeout(localState.botTimer);
        localState.botTimer = null;
        const res = handleTimeout(g, { now }, localState.dictionary);
        if (res.changed) {
          sound.playMismatch?.();
          applyGameState(res.state);
        }
      }
    }, 100);
  }

  function maybeScheduleLocalBot(g) {
    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    if (localState.activeMode === 'online' || !g || g.phase !== 'playing' || localState.paused) return;
    const active = g.players?.[g.currentTurn];
    if (!active || !active.isBot || !active.alive) return;

    const delayMs = getBotThinkDelayMs(g.config?.botDifficulty, g.turnDurationMs);
    localState.botTimer = setTimeout(() => {
      if (localState.paused || !localState.game || localState.game.phase !== 'playing') return;
      const cur = localState.game.players?.[localState.game.currentTurn];
      if (!cur || !cur.isBot) return;
      const word = chooseBotWord(localState.game, localState.dictionary, localState.game.config?.botDifficulty);
      if (!word) return;
      const res = submitWord(localState.game, { playerId: cur.id, word, now: Date.now() }, localState.dictionary);
      if (res.ok) {
        sound.playMatch?.(Math.min(4, cur.streak + 1));
        applyGameState(res.state);
      }
    }, delayMs);
  }

  function applyGameState(nextState) {
    if (!nextState) return;
    localState.game = nextState;

    if (localState.activeMode === 'online') {
      const rem = Number(nextState.turnRemainingMs ?? nextState.turnDurationMs ?? 0);
      localState.onlineDeadlineAt = Date.now() + rem;
    } else if (nextState.phase === 'finished') {
      clearLocalSnapshot();
      recordLocalMatchStats(nextState);
    } else {
      persistLocalSnapshot();
    }

    const ev = nextState.lastEvent;
    if (ev && ev.message && ev.message !== localState.lastEventMessage && (nextState.roundNumber || 1) > 1) {
      localState.lastEventMessage = ev.message;
      if (ev.event === 'dead_end_reset' || ev.event === 'stale_reset') {
        showCallout(ev.message, 'warn', 2800);
      } else if (ev.event === 'timeout') {
        sound.playMismatch?.();
        showCallout(ev.message, 'danger', 2400);
      } else if (ev.event === 'word') {
        renderer.showBonusToast(ev);
        if (ev.streak >= 3 && ev.streakMilestone) {
          sound.playMatch?.(4);
        } else if (ev.speedBonus) {
          showCallout(`Kilat! +${ev.points} poin`, 'success', 1600);
        }
      }
    }

    if (nextState.roundNumber !== localState.lastRoundRendered) {
      localState.lastRoundRendered = nextState.roundNumber || 1;
      clearInputError();
      if (els.wordInput) els.wordInput.value = '';
      if (nextState.phase === 'playing' && isMyTurnControl(nextState)) {
        sound.playTurnNotify?.();
      }
    }

    const viewModel = localState.activeMode === 'online'
      ? nextState
      : serializePublicState(nextState, { now: Date.now() });
    renderer.renderState(viewModel, { isSpectator: Boolean(onlineClient.isSpectator) });
    syncPlayControls(nextState);

    if (nextState.phase === 'finished') {
      stopTimers();
      openResultModal(nextState);
      return;
    }

    startCountdownTick();
    maybeScheduleLocalBot(nextState);
  }

  function openResultModal(state) {
    localState.resultPending = true;
    const winner = state.players?.find((p) => p.id === state.winnerId);
    const myId = localState.activeMode === 'online'
      ? onlineClient.playerId
      : (localState.activeMode === 'solo' ? state.players?.find((p) => !p.isBot)?.id : null);
    const isWin = winner && (!myId || winner.id === myId);
    if (isWin) sound.playWin?.();
    else sound.playSurrender?.();

    els.resultBadge.textContent = state.mode === 'solo' ? 'Solo vs Bot' : (state.mode === 'local_multi' ? '1 Layar' : 'Online');
    els.resultTitle.textContent = winner ? `${winner.name} Menang!` : 'Permainan Selesai';
    els.resultSubtitle.textContent = state.endedBySurrender
      ? 'Pertandingan berakhir karena menyerah.'
      : (winner ? `Bertahan paling akhir dengan ${winner.score} poin (rekor streak ${winner.highestStreak || 0}x).` : 'Semua pemain tereliminasi.');

    const sorted = [...(state.players || [])].sort((a, b) => {
      const rankA = (state.placements || []).indexOf(a.id);
      const rankB = (state.placements || []).indexOf(b.id);
      if (rankA >= 0 && rankB >= 0) return rankA - rankB;
      return Number(b.alive) - Number(a.alive) || (b.score - a.score);
    });

    els.resultSummary.innerHTML = sorted.map((p, idx) => `
      <div class="result-row">
        <span class="result-rank">#${idx + 1}</span>
        <strong class="result-name">${escapeHtml(p.name)}${p.isBot ? ' (Bot)' : ''}</strong>
        <span class="result-meta">${Number(p.wordsAccepted || 0)} kata · 🔥${Number(p.highestStreak || 0)}x · ${Number(p.score || 0)} poin</span>
      </div>
    `).join('');

    const isTrn = Boolean(localState.room?.isTournamentRoom);
    els.resultRematchBtn.hidden = isTrn || (localState.activeMode === 'online' && !localState.room?.isHost);
    els.resultMenuBtn.textContent = isTrn
      ? 'Kembali ke Turnamen'
      : (localState.activeMode === 'online' && localState.room?.isHost ? 'Kembali ke Lobi' : 'Kembali ke Menu');
    els.resultModal.hidden = false;
  }

  function renderOnlineLobby(room) {
    if (!room) return;
    renderOnlineLobbyBanner(rootLobby, room, { gameId: SAMBUNG_KATA_GAME_ID });
    els.lobbyCode.textContent = room.code || '------';

    const cfg = normalizeConfig(room.config || {});
    const prefixText = cfg.prefixMode === '2'
      ? '2 Huruf Akhir'
      : (cfg.prefixMode === '1' ? '1 Huruf Akhir' : 'Otomatis (1–2 Huruf)');
    const accelText = cfg.accelerateTimer ? 'Akselerasi Aktif' : 'Timer Tetap';
    els.lobbyRulesSummary.textContent = `Mode ${String(cfg.gameMode || 'bebas').toUpperCase()} · ${prefixText} · ${cfg.turnTimerSeconds} dtk · ${cfg.initialLives} Nyawa · ${accelText}`;

    renderBoardLobbySeats(els.lobbyPlayersGrid, {
      room,
      viewerPlayerId: onlineClient.playerId,
      maxSlots: room.maxPlayers || 4,
      emptyTitle: () => 'Kursi Kosong',
      emptySubtitle: () => (cfg.fillWithBots ? 'Akan diisi Bot Kayu' : 'Menunggu pemain…'),
      onKick: (targetId) => {
        onlineClient.kickPlayer(targetId).catch((err) => showAlert(err.message));
      }
    });

    renderBoardJoinRequests({
      wrapEl: els.lobbyRequestsWrap,
      listEl: els.lobbyRequestsList,
      countEl: els.lobbyRequestsCount,
      isHost: Boolean(room.isHost),
      requests: room.joinRequests || [],
      onRespond: (requestId, accept) => {
        onlineClient.respondJoinRequest(requestId, accept).catch((err) => showAlert(err.message));
      }
    });

    const isHost = Boolean(room.isHost);
    const isTrn = Boolean(room.isTournamentRoom);
    const lockInputs = !isHost || isTrn;

    if (els.lobbyConfigWrap) {
      els.lobbyConfigWrap.classList.toggle('is-locked', lockInputs);
      els.lobbyConfigWrap.querySelectorAll('button, input').forEach((node) => {
        node.disabled = lockInputs;
      });
    }

    updateGroupSelection(els.lobbyGameModeGrid, 'sambung-lobby-gamemode', cfg.gameMode);
    if (els.lobbyCategoryWrap) els.lobbyCategoryWrap.hidden = !['kategori', 'custom'].includes(cfg.gameMode);
    if (els.lobbyCustomWrap) els.lobbyCustomWrap.hidden = cfg.gameMode !== 'custom';
    const selectedCategories = new Set(cfg.allowedCategories || []);
    if (els.lobbyCategoryChips) els.lobbyCategoryChips.innerHTML = localState.categories.map(cat => `<button type="button" class="count-pill${selectedCategories.has(cat.id) ? ' is-selected' : ''}" data-sambung-lobby-cat="${escapeHtml(cat.id)}" aria-pressed="${selectedCategories.has(cat.id)}" ${lockInputs ? 'disabled' : ''}>${escapeHtml(cat.label)}</button>`).join('');
    const categoryCount = document.getElementById('sambung-lobby-category-count');
    if (categoryCount) categoryCount.textContent = `${selectedCategories.size} / ${localState.categories.length} dipilih`;
    for (const input of els.lobbyCustomWrap?.querySelectorAll('[data-sambung-lobby-filter]') || []) input.checked = Boolean(cfg[input.dataset.sambungLobbyFilter]);
    updateGroupSelection(els.lobbyPrefixGrid, 'sambung-lobby-prefix', cfg.prefixMode);
    updateGroupSelection(els.lobbyMaxPlayersGrid, 'sambung-lobby-max', room.maxPlayers || 4);
    updateGroupSelection(els.lobbyTimerGrid, 'sambung-lobby-timer', cfg.turnTimerSeconds);
    updateGroupSelection(els.lobbyLivesGrid, 'sambung-lobby-lives', cfg.initialLives);
    updateGroupSelection(els.lobbyVisGrid, 'sambung-lobby-vis', room.visibility || 'public');
    updateGroupSelection(els.lobbyBotDiffGrid, 'sambung-lobby-bot-diff', cfg.botDifficulty);
    if (els.lobbyAccelToggle) els.lobbyAccelToggle.checked = Boolean(cfg.accelerateTimer);
    if (els.lobbyStreakToggle) els.lobbyStreakToggle.checked = Boolean(cfg.streakEnabled);
    if (els.lobbyNewWordToggle) els.lobbyNewWordToggle.checked = Boolean(cfg.allowNewWordValidation);
    if (els.lobbyFillBotsToggle) els.lobbyFillBotsToggle.checked = Boolean(cfg.fillWithBots);

    const humans = (room.players || []).filter((p) => !p.isBot && p.connected !== false);
    const me = (room.players || []).find((p) => p.id === onlineClient.playerId);

    if (isTrn) {
      els.lobbyStartBtn.hidden = true;
      els.lobbyWaitNote.textContent = 'Room Turnamen dikelola sistem. Pertandingan dimulai otomatis.';
    } else if (isHost) {
      els.lobbyStartBtn.hidden = false;
      els.lobbyStartBtn.textContent = 'Mulai Sambung Kata';
      const canStart = Boolean(cfg.fillWithBots) || humans.length >= 2;
      els.lobbyStartBtn.disabled = !canStart;
      els.lobbyWaitNote.textContent = canStart
        ? 'Siap dimulai! Tekan Mulai Sambung Kata atau ubah aturan meja.'
        : 'Menunggu minimal 2 pemain atau aktifkan Bot Pengisi.';
    } else {
      els.lobbyStartBtn.hidden = false;
      els.lobbyStartBtn.disabled = false;
      els.lobbyStartBtn.textContent = me?.ready ? 'Batalkan Siap' : 'Saya Siap';
      els.lobbyWaitNote.textContent = 'Menunggu Host memulai permainan…';
    }
  }

  let typingSendTimer = null;
  let typingExpiryTimer = null;
  function clearTypingPreview() {
    clearTimeout(typingExpiryTimer);
    const preview = document.getElementById('sambung-typing-preview');
    if (preview) { preview.hidden = true; preview.textContent = ''; }
  }

  const onlineClient = new SambungKataOnlineClient({
    onTyping(draft) {
      const game = localState.game;
      if (!game || game.phase !== 'playing' || draft.roundNumber !== game.roundNumber || draft.playerId !== game.players?.[game.currentTurn]?.id || draft.playerId === onlineClient.playerId) return;
      clearTypingPreview();
      const preview = document.getElementById('sambung-typing-preview');
      if (!preview || !draft.word) return;
      preview.textContent = `${draft.playerName} sedang mengetik: ${draft.word}`;
      preview.hidden = false;
      typingExpiryTimer = setTimeout(clearTypingPreview, 3000);
    },
    onConnectionChange(status) {
      if (!els.connBadge) return;
      const connected = status === 'connected' || status === 'open' || status === 'ws';
      els.connBadge.hidden = localState.activeMode !== 'online';
      els.connBadge.textContent = connected ? 'Live' : 'Menghubungkan…';
      els.connBadge.classList.toggle('is-offline', !connected);
      sound.syncConnectionState?.('sambung-kata', status);
    },
    onError(msg) {
      showAlert(msg);
    },
    onKicked(msg) {
      stopTimers();
      localState.room = null;
      localState.game = null;
      showAlert(msg || 'Anda dikeluarkan dari room.');
      setView('sambung_setup');
    },
    onChat(msg) {
      ctx.onIncomingRoomChat?.('Sambung Kata', onlineClient.code, msg);
    },
    onVoice(payload) {
      ctx.onIncomingRoomVoice?.(payload);
    },
    onEmote(payload) {
      ctx.onIncomingRoomEmote?.(payload, SAMBUNG_KATA_GAME_ID);
    },
    onRoomState(room) {
      if (!room) return;
      if (room.game?.roundNumber !== localState.game?.roundNumber || room.status !== 'playing') {
        clearTimeout(typingSendTimer);
        typingSendTimer = null;
        clearTypingPreview();
      }
      localState.room = room;
      localState.activeMode = 'online';
      if (room.config) {
        localState.config = normalizeConfig(room.config);
      }
      syncTournamentRoomHud(room, () => onlineClient.forfeitTournamentMatch());
      syncRoomChatUI?.();

      if (room.status === 'lobby' || !room.game) {
        stopTimers();
        const showingResult = localState.resultPending && !els.resultModal.hidden;
        if (!showingResult) els.resultModal.hidden = true;
        localState.game = null;
        setView('sambung_lobby');
        renderOnlineLobby(room);
        if (showingResult) {
          els.resultMenuBtn.textContent = 'Kembali ke Lobi';
          els.resultRematchBtn.hidden = true;
        }
        return;
      }

      if (room.status === 'playing') {
        localState.resultPending = false;
        els.resultModal.hidden = true;
      }
      setView('sambung_play');
      applyGameState(room.game);
    }
  });

  async function refreshServerBrowser() {
    if (!els.browseList) return;
    els.browseList.innerHTML = '<div class="server-list-state">Memuat daftar server aktif Sambung Kata…</div>';
    try {
      const rooms = await onlineClient.listRooms();
      if (!rooms.length) {
        els.browseList.innerHTML = '<div class="server-list-state">Belum ada server Sambung Kata aktif. Buat room baru sekarang!</div>';
        return;
      }
      els.browseList.innerHTML = '';
      for (const r of rooms) {
        const card = document.createElement('div');
        card.className = 'server-room-card';
        const isLobby = r.status === 'lobby';
        const isFull = r.playerCount >= r.maxPlayers;
        const prefixBadge = r.prefixMode === '2'
          ? '2 Huruf'
          : (r.prefixMode === '1' ? '1 Huruf' : '1–2 Huruf');
        card.innerHTML = `
          <div class="server-room-main">
            <div class="server-room-title">
              <strong>${escapeHtml(r.hostName)}</strong>
              <span class="server-code-pill">${escapeHtml(r.code)}</span>
              <span class="server-vis-pill ${r.visibility === 'private' ? 'is-private' : ''}">${r.visibility === 'private' ? 'Privat' : 'Publik'}</span>
            </div>
            <div class="server-room-meta">
              <span>${prefixBadge} · ${Number(r.turnTimerSeconds || 15)} dtk · ${Number(r.initialLives || 3)} nyawa</span>
              <span>${Number(r.playerCount || 0)}/${Number(r.maxPlayers || 4)} kursi · ${isLobby ? 'Lobi' : 'Berlangsung'}</span>
            </div>
          </div>
          <button type="button" class="btn btn-forest btn-compact" ${isFull || !isLobby ? 'disabled' : ''}>
            ${isFull ? 'Penuh' : (!isLobby ? 'Main' : (r.visibility === 'private' ? 'Minta Masuk' : 'Masuk'))}
          </button>
        `;
        const btn = card.querySelector('button');
        btn.addEventListener('click', async () => {
          const guestName = sanitizeName(els.browseGuestName?.value, 'Penantang');
          if (r.visibility === 'private') {
            try {
              const req = await onlineClient.requestJoin({ code: r.code, guestName });
              localState.pendingJoinReq = { code: r.code, ...req };
              if (els.reqWaitDetail) {
                els.reqWaitDetail.textContent = `Menunggu ACC Host ${r.hostName} (${r.code})…`;
              }
              if (els.reqWaitCard) els.reqWaitCard.hidden = false;
              clearInterval(localState.reqPollTimer);
              localState.reqPollTimer = setInterval(async () => {
                try {
                  const st = await onlineClient.checkJoinRequest({
                    code: r.code,
                    requestId: req.requestId,
                    requestToken: req.requestToken
                  });
                  if (st.status === 'approved') {
                    clearInterval(localState.reqPollTimer);
                    if (els.reqWaitCard) els.reqWaitCard.hidden = true;
                  } else if (st.status === 'rejected' || st.status === 'cancelled') {
                    clearInterval(localState.reqPollTimer);
                    if (els.reqWaitCard) els.reqWaitCard.hidden = true;
                    showAlert(st.reason || 'Permintaan masuk ditolak Host.');
                  }
                } catch {
                  // Retry next poll
                }
              }, 1500);
            } catch (err) {
              showAlert(err.message);
            }
          } else {
            onlineClient.joinRoom({ code: r.code, guestName, viaDirectory: true }).catch((err) => showAlert(err.message));
          }
        });
        els.browseList.appendChild(card);
      }
    } catch (err) {
      els.browseList.innerHTML = `<div class="server-list-state">Gagal memuat server: ${escapeHtml(err?.message || 'Terjadi kesalahan.')}</div>`;
    }
  }

  async function startLocalGame(mode) {
    let dict;
    try {
      if (els.localSubmitBtn) els.localSubmitBtn.disabled = true;
      dict = await ensureDictionary();
    } catch (err) {
      if (els.localSubmitBtn) els.localSubmitBtn.disabled = false;
      showAlert(err.message || 'Gagal memuat kamus Sambung Kata.');
      return;
    }
    if (els.localSubmitBtn) els.localSubmitBtn.disabled = false;

    ctx.onLocalGameStart?.();
    localState.activeMode = mode;
    localState.room = null;
    localState.paused = false;
    localState.lastRoundRendered = 0;
    localState.lastEventMessage = '';

    const count = mode === 'solo' ? Math.max(2, Math.min(4, localState.playerCount)) : localState.playerCount;
    const players = [];
    for (let i = 0; i < count; i += 1) {
      const isBot = mode === 'solo' && i > 0;
      const inputEl = document.getElementById(`sambung-p-${i}`);
      players.push({
        id: `sk_p${i + 1}`,
        name: isBot ? `Bot Kayu ${i}` : sanitizeName(inputEl?.value, `Pemain ${i + 1}`),
        isBot
      });
    }

    const state = createInitialState({
      mode,
      players,
      config: localState.config,
      dictionary: dict,
      now: Date.now()
    });
    els.resultModal.hidden = true;
    setView('sambung_play');
    applyGameState(state);
  }

  async function handleSubmitWord(e) {
    e.preventDefault();
    const g = localState.game;
    if (!g || g.phase !== 'playing' || !isMyTurnControl(g) || localState.submitting) return;
    const rawWord = String(els.wordInput?.value || '').trim();
    if (!rawWord) {
      showInputError('Ketik kata sambungan terlebih dahulu.');
      sound.playInvalidClick?.();
      return;
    }

    if (localState.activeMode === 'online') {
      localState.submitting = true;
      syncPlayControls(g);
      renderer.setValidating(true);
      try {
        await onlineClient.submitWord(rawWord);
        sound.playMatch?.(2);
        clearInputError();
        if (els.wordInput) els.wordInput.value = '';
      } catch (err) {
        sound.playInvalidClick?.();
        showInputError(err.message || 'Kata tidak valid.');
        els.wordInput?.focus();
        els.wordInput?.select();
      } finally {
        localState.submitting = false;
        renderer.setValidating(false);
        syncPlayControls(localState.game);
      }
      return;
    }

    const actor = g.players?.[g.currentTurn];
    if (!actor) return;

    const activeCfg = g.rulesSnapshot || g.config;
    const preCheck = validateWord(g, rawWord, localState.dictionary);
    let preValidatedEntry = preCheck.entry || null;
    let isNewWord = false;
    let isFirstDiscoverer = false;

    if (!preCheck.ok && preCheck.code === 'WORD_NOT_IN_DICTIONARY' && activeCfg?.allowNewWordValidation !== false) {
      localState.submitting = true;
      syncPlayControls(g);
      renderer.setValidating(true);
      const startedAt = Date.now();
      try {
        const resp = await fetch('/api/sambung-kata/validate-word', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            word: rawWord,
            config: activeCfg,
            playerId: actor.id,
            playerName: actor.name
          })
        });
        const elapsed = Math.max(0, Date.now() - startedAt);
        if (localState.game?.turnDeadlineAt) {
          localState.game.turnDeadlineAt += elapsed;
        }
        const data = await resp.json().catch(() => ({}));
        if (data.ok && data.entry) {
          localState.dictionary?.addVerifiedEntry(data.entry);
          preValidatedEntry = data.entry;
          isNewWord = Boolean(data.isNewWord);
          isFirstDiscoverer = Boolean(data.isFirstDiscoverer);
        } else {
          sound.playInvalidClick?.();
          if (!data.temporary) {
            localState.game = recordWrongAttempt(localState.game, { playerId: actor.id });
          }
          showInputError(data.message || 'Kata tidak tervalidasi.');
          els.wordInput?.focus();
          return;
        }
      } catch {
        sound.playInvalidClick?.();
        showInputError('Layanan verifikasi offline; gunakan kata dari kamus lokal.');
        return;
      } finally {
        localState.submitting = false;
        renderer.setValidating(false);
        syncPlayControls(localState.game);
      }
    }

    const res = submitWord(
      localState.game,
      { playerId: actor.id, word: rawWord, now: Date.now(), preValidatedEntry, isNewWord, isFirstDiscoverer },
      localState.dictionary
    );
    if (!res.ok) {
      sound.playInvalidClick?.();
      localState.game = recordWrongAttempt(localState.game, { playerId: actor.id });
      showInputError(res.message);
      els.wordInput?.focus();
      els.wordInput?.select();
      return;
    }
    sound.playMatch?.(Math.min(4, (actor.streak || 0) + 1));
    clearInputError();
    if (els.wordInput) els.wordInput.value = '';
    applyGameState(res.state);
  }

  // --- Stats & Achievements Modal ---
  async function loadStatsModal(nameOverride) {
    if (!els.statsBody) return;
    const inputName = String(nameOverride || els.statsNameInput?.value || els.hostName?.value || 'Pemain 1').trim();
    if (els.statsNameInput && !els.statsNameInput.value) els.statsNameInput.value = inputName;
    els.statsBody.innerHTML = '<div class="server-list-state">Memuat statistik pemain…</div>';
    try {
      const res = await fetch(`/api/sambung-kata/stats?playerKey=${encodeURIComponent(inputName)}`);
      const data = await res.json();
      if (!res.ok || !data.stats) throw new Error(data.error || 'Gagal memuat statistik.');
      const st = data.stats;
      const unlocked = new Set(st.achievements || []);
      const achievementsHtml = (st.achievementCatalog || []).map((ach) => {
        const isOn = unlocked.has(ach.id);
        return `
          <div class="sambung-ach-card${isOn ? ' is-unlocked' : ''}">
            <strong>${isOn ? '🏆' : '🔒'} ${escapeHtml(ach.title)}</strong>
            <span>${escapeHtml(ach.desc)}</span>
          </div>
        `;
      }).join('');
      els.statsBody.innerHTML = `
        <div class="sambung-stats-profile"><strong>${escapeHtml(st.displayName || inputName)}</strong><span>${Number(st.gamesPlayed || 0)} pertandingan · ${Number(st.gamesWon || 0)} kemenangan</span></div>
        ${!Number(st.gamesPlayed || 0) ? '<p class="sambung-stats-empty">Belum ada pertandingan tercatat untuk nama ini. Selesaikan permainan untuk mengisi statistik.</p>' : ''}
        <div class="sambung-stats-grid">
          <div class="sambung-stat-box"><span>Total Benar</span><strong>${Number(st.totalCorrect || 0)}</strong></div>
          <div class="sambung-stat-box"><span>Akurasi</span><strong>${Number(st.accuracy || 0)}%</strong></div>
          <div class="sambung-stat-box"><span>Streak Tertinggi</span><strong>🔥 ${Number(st.highestStreak || 0)}x</strong></div>
          <div class="sambung-stat-box"><span>Bonus Streak</span><strong>+${Number(st.totalStreakBonus || 0)}</strong></div>
          <div class="sambung-stat-box"><span>Kata Baru</span><strong>📚 ${Number(st.newWordsFound || 0)}</strong></div>
          <div class="sambung-stat-box"><span>Skor Terbaik</span><strong>${Number(st.personalBest || 0)}</strong></div>
          <div class="sambung-stat-box"><span>Total Poin</span><strong>${Number(st.totalPoints || 0)}</strong></div>
          <div class="sambung-stat-box"><span>Menang / Main</span><strong>${Number(st.gamesWon || 0)} / ${Number(st.gamesPlayed || 0)}</strong></div>
        </div>
        <p class="sambung-stats-fav">Kategori Favorit: <strong>${escapeHtml(localState.categories.find((c) => c.id === st.topCategory)?.label || st.topCategory || 'Belum ada')}</strong></p>
        <h4>Prestasi <span class="sambung-ach-count">${unlocked.size} / ${(st.achievementCatalog || []).length} terbuka</span></h4>
        <div class="sambung-ach-grid">${achievementsHtml}</div>
      `;
    } catch (err) {
      els.statsBody.innerHTML = `<div class="server-list-state">${escapeHtml(err.message)}</div>`;
    }
  }

  // --- Admin Dictionary Modal ---
  async function adminFetch(pathname, options = {}) {
    const res = await fetch(pathname, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': localState.adminKey,
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  async function refreshAdminDashboard({ keepPage = false } = {}) {
    if (!localState.adminKey) return;
    if (!keepPage) localState.adminOffset = 0;
    try {
      if (els.adminStatus) {
        els.adminStatus.textContent = 'Memuat data kamus…';
        els.adminStatus.hidden = false;
      }
      const [statsRes, wordsRes] = await Promise.all([
        adminFetch('/api/sambung-kata/admin/stats'),
        adminFetch(
          `/api/sambung-kata/admin/words?q=${encodeURIComponent(els.adminSearch?.value || '')}&status=${encodeURIComponent(els.adminFilterStatus?.value || '')}&category=${encodeURIComponent(els.adminFilterCat?.value || '')}&limit=40&offset=${localState.adminOffset}`
        )
      ]);
      if (els.adminWorkspace) els.adminWorkspace.hidden = false;
      if (els.adminStatus) els.adminStatus.hidden = true;
      setCategoryCatalog(statsRes.availableCategories);
      localState.adminTotal = wordsRes.total || 0;
      document.getElementById('sambung-admin-prev').disabled = localState.adminOffset === 0;
      document.getElementById('sambung-admin-next').disabled = localState.adminOffset + 40 >= localState.adminTotal;
      document.getElementById('sambung-admin-page-info').textContent = localState.adminTotal
        ? `${localState.adminOffset + 1}–${Math.min(localState.adminOffset + 40, localState.adminTotal)} dari ${localState.adminTotal.toLocaleString('id-ID')} kata`
        : '0 kata';

      const g = statsRes.growth || {};
      const bySt = g.byStatus || {};
      const verifyButton = document.getElementById('sambung-admin-verify-all-btn');
      if (verifyButton && verifyButton.getAttribute('aria-busy') !== 'true') {
        const pending = Number(bySt.PENDING || 0);
        verifyButton.disabled = pending === 0;
        verifyButton.textContent = pending ? `Verifikasi Semua PENDING (${pending.toLocaleString('id-ID')})` : 'Tidak Ada Kata PENDING';
      }
      if (els.adminSummary) {
        els.adminSummary.innerHTML = `
          <span>Total: <strong>${Number(g.totalWords || 0)}</strong></span>
          <span>VERIFIED: <strong>${Number(bySt.VERIFIED || 0)}</strong></span>
          <span>PENDING: <strong>${Number(bySt.PENDING || 0)}</strong></span>
          <span>BLOCKED: <strong>${Number(bySt.BLOCKED || 0)}</strong></span>
          <span>Temuan Pemain: <strong>${Number(g.discoveredWords || 0)}</strong></span>
        `;
      }
      if (els.adminStreakMax && statsRes.streakConfig) {
        els.adminStreakMax.value = Number(statsRes.streakConfig.maxBonusPerAnswer ?? 50);
      }
      if (els.adminList) {
        const items = wordsRes.items || [];
        els.adminList.innerHTML = items.length
          ? items.map((w) => `
              <div class="sambung-admin-row" data-word-id="${escapeHtml(w.id)}">
                <div class="sambung-admin-word-info">
                  <strong>${escapeHtml(w.word)}</strong>
                  <span class="sambung-admin-status-badge is-${escapeHtml(String(w.status || '').toLowerCase())}">${escapeHtml(w.status)}</span>
                  <span class="sambung-admin-meta">${escapeHtml((w.categories || []).join(', '))} · ${escapeHtml(w.language)}${w.region ? ` (${escapeHtml(w.region)})` : ''} · ${escapeHtml(w.source)}</span>
                  ${w.meaning ? `<div class="sambung-admin-meaning">${escapeHtml(w.meaning)}</div>` : ''}
                </div>
                <div class="sambung-admin-row-actions">
                  ${w.status !== 'VERIFIED' ? '<button type="button" class="btn btn-forest btn-compact" data-admin-act="VERIFIED">Verifikasi</button>' : ''}
                  ${w.status === 'PENDING' ? '<button type="button" class="btn btn-linen-outline btn-compact" data-admin-act="REVALIDATE">Uji Ulang</button>' : ''}
                  ${w.status !== 'BLOCKED' ? '<button type="button" class="btn btn-danger-quiet btn-compact" data-admin-act="BLOCKED">Blokir</button>' : '<button type="button" class="btn btn-brass btn-compact" data-admin-act="RESTORE">Pulihkan</button>'}
                </div>
              </div>
            `).join('')
          : '<div class="server-list-state">Tidak ada kata yang cocok dengan filter.</div>';
      }
    } catch (err) {
      if (els.adminStatus) {
        els.adminStatus.textContent = err.message;
        els.adminStatus.hidden = false;
      }
    }
  }

  // --- Wire Event Listeners ---
  bindAdminCsv({
    getKey: () => localState.adminKey,
    importBatch: (body) => adminFetch('/api/sambung-kata/admin/words/bulk-import', { method: 'POST', body: JSON.stringify(body) }),
    refresh: refreshImportedDictionary,
    report: (message) => showAlert(message)
  });
  document.getElementById('sambung-admin-prev')?.addEventListener('click', () => {
    localState.adminOffset = Math.max(0, localState.adminOffset - 40);
    refreshAdminDashboard({ keepPage: true });
  });
  document.getElementById('sambung-admin-next')?.addEventListener('click', () => {
    if (localState.adminOffset + 40 >= localState.adminTotal) return;
    localState.adminOffset += 40;
    refreshAdminDashboard({ keepPage: true });
  });
  els.backBtn?.addEventListener('click', () => setView('hub'));
  els.openStatsBtn?.addEventListener('click', () => {
    if (els.statsModal) {
      els.statsModal.hidden = false;
      loadStatsModal();
    }
  });
  function closeStatsModal() {
    if (els.statsModal) els.statsModal.hidden = true;
    els.openStatsBtn?.focus({ preventScroll: true });
  }
  els.statsCloseBtn?.addEventListener('click', closeStatsModal);
  els.statsModal?.addEventListener('click', (event) => {
    if (event.target === els.statsModal) closeStatsModal();
  });
  els.statsModal?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeStatsModal();
    }
  });
  els.statsLoadBtn?.addEventListener('click', () => loadStatsModal());

  els.openAdminBtn?.addEventListener('click', () => {
    renderCategoryChips();
    if (els.adminModal) els.adminModal.hidden = false;
  });
  els.adminCloseBtn?.addEventListener('click', () => {
    if (els.adminModal) els.adminModal.hidden = true;
  });
  els.adminAuthForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    localState.adminKey = String(els.adminKeyInput?.value || '').trim();
    refreshAdminDashboard();
  });
  els.adminRefreshBtn?.addEventListener('click', () => refreshAdminDashboard());
  document.getElementById('sambung-admin-verify-all-btn')?.addEventListener('click', async (event) => {
    if (!window.confirm('Verifikasi semua kata PENDING? Pastikan sumber kata sudah kamu percaya.')) return;
    const button = event.currentTarget;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Memuat kata PENDING…';
    let count = 0;
    let failure = '';
    try {
      while (true) {
        button.textContent = `Memverifikasi… (${count} selesai)`;
        const result = await adminFetch('/api/sambung-kata/admin/words/bulk-moderate', {
          method: 'POST', body: JSON.stringify({ pendingOnly: true, status: 'VERIFIED' })
        });
        if (!result.updatedCount) break;
        count += result.updatedCount;
        button.textContent = `Terverifikasi: ${count} kata…`;
      }
    } catch (error) {
      failure = error.message;
    } finally {
      button.removeAttribute('aria-busy');
      button.disabled = false;
      button.textContent = 'Verifikasi Semua PENDING';
      if (count) await refreshImportedDictionary();
      else await refreshAdminDashboard();
      if (els.adminStatus) {
        els.adminStatus.hidden = false;
        els.adminStatus.textContent = failure
        ? `${count} kata selesai. Proses terhenti: ${failure}. Klik verifikasi lagi untuk melanjutkan.`
        : count ? `Selesai: ${count} kata berhasil diverifikasi.` : 'Tidak ada kata PENDING untuk diverifikasi.';
      }
    }
  });
  els.adminFilterStatus?.addEventListener('change', () => refreshAdminDashboard());
  els.adminFilterCat?.addEventListener('change', () => refreshAdminDashboard());
  els.adminSearch?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      refreshAdminDashboard();
    }
  });
  els.adminAddForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const cats = String(els.adminAddCat?.value || 'DAILY_LANGUAGE')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      await adminFetch('/api/sambung-kata/admin/words', {
        method: 'POST',
        body: JSON.stringify({
          word: els.adminAddWord?.value,
          categories: cats.length ? cats : ['DAILY_LANGUAGE'],
          language: els.adminAddLang?.value || 'id',
          meaning: els.adminAddMeaning?.value || null,
          status: 'VERIFIED'
        })
      });
      if (els.adminAddWord) els.adminAddWord.value = '';
      if (els.adminAddMeaning) els.adminAddMeaning.value = '';
      await refreshAdminDashboard();
    } catch (err) {
      showAlert(err.message);
    }
  });
  els.adminList?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-admin-act]');
    const row = e.target.closest('[data-word-id]');
    if (!btn || !row) return;
    const act = btn.dataset.adminAct;
    const id = row.dataset.wordId;
    try {
      if (act === 'REVALIDATE') {
        const word = row.querySelector('strong')?.textContent || '';
        await adminFetch('/api/sambung-kata/admin/words/revalidate', {
          method: 'POST',
          body: JSON.stringify({ word })
        });
      } else if (act === 'RESTORE') {
        await adminFetch('/api/sambung-kata/admin/words/update', {
          method: 'POST',
          body: JSON.stringify({ id, patch: { status: 'VERIFIED', isOffensive: false } })
        });
      } else {
        await adminFetch('/api/sambung-kata/admin/words/update', {
          method: 'POST',
          body: JSON.stringify({ id, patch: { status: act, isOffensive: act === 'BLOCKED' } })
        });
      }
      await refreshAdminDashboard();
    } catch (err) {
      showAlert(err.message);
    }
  });
  els.adminBulkBtn?.addEventListener('click', async () => {
    try {
      const parsed = JSON.parse(String(els.adminBulkJson?.value || '[]'));
      if (!Array.isArray(parsed) || !parsed.length) {
        return showAlert('Masukkan JSON array kata terlebih dahulu.');
      }
      const totals = { inserted: 0, updated: 0, skipped: 0 };
      for (let i = 0; i < parsed.length; i += 40) {
        const result = await adminFetch('/api/sambung-kata/admin/words/bulk-import', {
          method: 'POST',
          body: JSON.stringify({ entries: parsed.slice(i, i + 40) })
        });
        for (const key of Object.keys(totals)) totals[key] += result[key] || 0;
      }
      showAlert(`Impor JSON: ${totals.inserted} baru, ${totals.updated} diperbarui, ${totals.skipped} dilewati.`, 'info', 5000);
      await refreshImportedDictionary();
    } catch (err) {
      showAlert(`Gagal impor batch: ${err.message}`);
    }
  });
  els.adminSaveCfgBtn?.addEventListener('click', async () => {
    try {
      const maxBonus = Math.max(0, Math.min(200, Number(els.adminStreakMax?.value ?? 50)));
      await adminFetch('/api/sambung-kata/admin/config', {
        method: 'POST',
        body: JSON.stringify({ streakConfig: { ...localState.config.streakConfig, maxBonusPerAnswer: maxBonus } })
      });
      showAlert('Konfigurasi bonus streak berhasil disimpan.', 'info', 2200);
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      sound.playTabSwitch?.();
      switchSetupMode(tab.dataset.mode);
    });
  });

  els.playerCountGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-players]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.playerCount = Math.max(2, Math.min(6, Number(btn.dataset.sambungPlayers) || 2));
    renderPlayerNameInputs();
    syncSetupOptionButtons();
  });

  els.gameModeGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-gamemode]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.config.gameMode = btn.dataset.sambungGamemode || 'bebas';
    syncSetupOptionButtons();
  });

  els.categoryChips?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-cat]');
    if (!btn) return;
    sound.playWoodClick?.();
    const cat = btn.dataset.sambungCat;
    const set = new Set(localState.config.allowedCategories || []);
    if (set.has(cat)) set.delete(cat);
    else set.add(cat);
    localState.config.allowedCategories = Array.from(set);
    renderCategoryChips();
  });

  els.catSelectAllBtn?.addEventListener('click', () => {
    sound.playWoodClick?.();
    localState.config.allowedCategories = localState.categories.map((cat) => cat.id);
    renderCategoryChips();
  });

  els.catResetBtn?.addEventListener('click', () => {
    sound.playWoodClick?.();
    localState.config.allowedCategories = [];
    renderCategoryChips();
  });

  els.slangToggle?.addEventListener('change', () => { localState.config.allowSlang = els.slangToggle.checked; });
  els.regionalToggle?.addEventListener('change', () => { localState.config.allowRegional = els.regionalToggle.checked; });
  els.geoToggle?.addEventListener('change', () => { localState.config.allowGeography = els.geoToggle.checked; });
  els.properToggle?.addEventListener('change', () => { localState.config.allowProperNoun = els.properToggle.checked; });
  els.compoundToggle?.addEventListener('change', () => {
    localState.config.allowMultiWord = els.compoundToggle.checked;
    localState.config.allowHyphen = els.compoundToggle.checked;
  });
  els.streakToggle?.addEventListener('change', () => {
    localState.config.streakEnabled = els.streakToggle.checked;
    localState.config.streakConfig = normalizeConfig(localState.config).streakConfig;
  });
  els.newWordToggle?.addEventListener('change', () => {
    localState.config.allowNewWordValidation = els.newWordToggle.checked;
  });

  els.prefixGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-prefix]');
    if (!btn) return;
    sound.playWoodClick?.();
    const rawMode = btn.dataset.sambungPrefix;
    localState.config.prefixMode = ['smart', '1', '2'].includes(rawMode) ? rawMode : 'smart';
    syncSetupOptionButtons();
  });

  els.timerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-timer]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.config.turnTimerSeconds = Number(btn.dataset.sambungTimer) || 15;
    syncSetupOptionButtons();
  });

  els.livesGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lives]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.config.initialLives = Number(btn.dataset.sambungLives) || 3;
    syncSetupOptionButtons();
  });

  els.botDiffGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-bot-diff]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.config.botDifficulty = btn.dataset.sambungBotDiff || 'normal';
    syncSetupOptionButtons();
  });

  els.visGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-vis]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.visibility = btn.dataset.sambungVis === 'private' ? 'private' : 'public';
    syncSetupOptionButtons();
  });

  els.accelToggle?.addEventListener('change', () => {
    localState.config.accelerateTimer = els.accelToggle.checked;
  });

  els.fillBotsToggle?.addEventListener('change', () => {
    localState.config.fillWithBots = els.fillBotsToggle.checked;
    syncSetupOptionButtons();
  });

  els.localForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    sound.playWoodClick?.();
    const mode = localState.setupMode === 'local_multi' ? 'local_multi' : 'solo';
    navigateWithTransition('Menyiapkan Meja Sambung Kata…', () => startLocalGame(mode));
  });

  els.createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    sound.playWoodClick?.();
    try {
      await onlineClient.createRoom({
        hostName: sanitizeName(els.hostName?.value, 'Pemain 1'),
        maxPlayers: localState.playerCount,
        visibility: localState.visibility,
        config: localState.config
      });
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.joinForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = String(els.roomCodeInput?.value || '').trim().toUpperCase();
    const guestName = sanitizeName(els.guestName?.value, 'Pemain 2');
    if (!code) return showAlert('Masukkan kode room Sambung Kata.');
    try {
      await onlineClient.joinRoom({ code, guestName });
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.switchJoinBtn?.addEventListener('click', () => switchSetupMode('online_join'));
  els.switchCreateBtn?.addEventListener('click', () => switchSetupMode('online_create'));
  els.browseRefreshBtn?.addEventListener('click', () => refreshServerBrowser());
  els.reqCancelBtn?.addEventListener('click', () => {
    clearInterval(localState.reqPollTimer);
    if (localState.pendingJoinReq) onlineClient.cancelJoinRequest(localState.pendingJoinReq).catch(() => {});
    if (els.reqWaitCard) els.reqWaitCard.hidden = true;
  });

  els.copyCodeBtn?.addEventListener('click', () => {
    navigator.clipboard?.writeText(els.lobbyCode.textContent).then(() => showAlert('Kode room Sambung Kata disalin!', 'info', 2200));
  });
  els.copyLinkBtn?.addEventListener('click', () => {
    const link = `${window.location.origin}/?game=${SAMBUNG_KATA_GAME_ID}&room=${els.lobbyCode.textContent}`;
    navigator.clipboard?.writeText(link).then(() => showAlert('Link undangan Sambung Kata disalin!', 'info', 2200));
  });

  function pushLobbyConfig(patch) {
    if (!localState.room?.isHost) return;
    sound.playWoodClick?.();
    onlineClient.updateConfig(patch).catch((err) => showAlert(err.message));
  }

  els.lobbyGameModeGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-gamemode]');
    if (btn && !btn.disabled) pushLobbyConfig({ config: { gameMode: btn.dataset.sambungLobbyGamemode } });
  });
  els.lobbyCategoryChips?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-cat]');
    if (!btn || btn.disabled) return;
    const selected = new Set(localState.room?.config?.allowedCategories || []);
    if (selected.has(btn.dataset.sambungLobbyCat)) selected.delete(btn.dataset.sambungLobbyCat);
    else selected.add(btn.dataset.sambungLobbyCat);
    pushLobbyConfig({ config: { allowedCategories: [...selected] } });
  });
  document.getElementById('sambung-lobby-cat-all')?.addEventListener('click', () => pushLobbyConfig({ config: { allowedCategories: localState.categories.map(cat => cat.id) } }));
  document.getElementById('sambung-lobby-cat-reset')?.addEventListener('click', () => pushLobbyConfig({ config: { allowedCategories: [] } }));
  els.lobbyCustomWrap?.addEventListener('change', (e) => {
    const key = e.target.dataset.sambungLobbyFilter;
    if (!key || e.target.disabled) return;
    pushLobbyConfig({ config: key === 'allowMultiWord' ? { allowMultiWord: e.target.checked, allowHyphen: e.target.checked } : { [key]: e.target.checked } });
  });
  els.lobbyPrefixGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-prefix]');
    if (btn && !btn.disabled) pushLobbyConfig({ config: { prefixMode: btn.dataset.sambungLobbyPrefix } });
  });
  els.lobbyMaxPlayersGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-max]');
    if (btn && !btn.disabled) pushLobbyConfig({ maxPlayers: Number(btn.dataset.sambungLobbyMax) || 4 });
  });
  els.lobbyTimerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-timer]');
    if (btn && !btn.disabled) pushLobbyConfig({ config: { turnTimerSeconds: Number(btn.dataset.sambungLobbyTimer) || 15 } });
  });
  els.lobbyLivesGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-lives]');
    if (btn && !btn.disabled) pushLobbyConfig({ config: { initialLives: Number(btn.dataset.sambungLobbyLives) || 3 } });
  });
  els.lobbyVisGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-vis]');
    if (btn && !btn.disabled) pushLobbyConfig({ visibility: btn.dataset.sambungLobbyVis });
  });
  els.lobbyBotDiffGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-lobby-bot-diff]');
    if (btn && !btn.disabled) pushLobbyConfig({ config: { botDifficulty: btn.dataset.sambungLobbyBotDiff } });
  });
  els.lobbyAccelToggle?.addEventListener('change', () => {
    pushLobbyConfig({ config: { accelerateTimer: els.lobbyAccelToggle.checked } });
  });
  els.lobbyStreakToggle?.addEventListener('change', () => {
    pushLobbyConfig({ config: { streakEnabled: els.lobbyStreakToggle.checked } });
  });
  els.lobbyNewWordToggle?.addEventListener('change', () => {
    pushLobbyConfig({ config: { allowNewWordValidation: els.lobbyNewWordToggle.checked } });
  });
  els.lobbyFillBotsToggle?.addEventListener('change', () => {
    pushLobbyConfig({ config: { fillWithBots: els.lobbyFillBotsToggle.checked } });
  });

  els.lobbyLeaveBtn?.addEventListener('click', async () => {
    await onlineClient.leaveRoom();
    localState.room = null;
    setView('sambung_setup');
  });

  els.lobbyStartBtn?.addEventListener('click', async () => {
    try {
      if (localState.room?.isHost) {
        await onlineClient.startGame(localState.room.config || {});
      } else {
        await onlineClient.setReady();
      }
    } catch (err) {
      showAlert(err.message);
    }
  });

  const { clear: clearMobileKeyboardLayout, sync: syncMobileKeyboardLayout } = bindMobileWordInput(els.playView, els.wordInput);

  els.wordForm?.addEventListener('submit', handleSubmitWord);
  els.wordInput?.addEventListener('input', () => {
    if (els.wordInput) {
      const cfg = localState.game?.rulesSnapshot || localState.game?.config || localState.config;
      const pattern = cfg?.allowMultiWord
        ? (cfg?.allowHyphen ? /[^a-zA-Z -]/g : /[^a-zA-Z ]/g)
        : (cfg?.allowHyphen ? /[^a-zA-Z-]/g : /[^a-zA-Z]/g);
      const cleaned = els.wordInput.value.replace(pattern, '').slice(0, cfg?.allowMultiWord ? 32 : 24);
      if (els.wordInput.value !== cleaned) {
        els.wordInput.value = cleaned;
      }
    }
    clearInputError();
    if (localState.activeMode === 'online' && isMyTurnControl(localState.game) && !typingSendTimer) {
      const roundNumber = localState.game.roundNumber;
      typingSendTimer = setTimeout(() => {
        typingSendTimer = null;
        if (localState.game?.roundNumber === roundNumber && isMyTurnControl(localState.game)) {
          onlineClient.sendTyping(els.wordInput.value, roundNumber).catch(() => {});
        }
      }, 250);
    }
  });
  els.resignBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('sambung'));
  els.chatBtn?.addEventListener('click', () => ctx.toggleRoomChat?.());
  els.rulesBtn?.addEventListener('click', () => openRulesModal('sambung-kata'));
  els.soundBtn?.addEventListener('click', () => ctx.toggleSound?.());
  els.exitBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('sambung_exit'));

  els.resultMenuBtn?.addEventListener('click', async () => {
    localState.resultPending = false;
    els.resultModal.hidden = true;
    if (localState.room?.isTournamentRoom) {
      document.getElementById('trn-return-btn')?.click();
      return;
    }
    if (localState.activeMode === 'online' && localState.room?.status === 'lobby') {
      setView('sambung_lobby');
      return;
    }
    if (localState.activeMode === 'online' && localState.room?.isHost) {
      try {
        await onlineClient.returnToLobby();
      } catch (err) {
        showAlert(err.message);
      }
      return;
    }
    stopTimers();
    clearLocalSnapshot();
    localState.game = null;
    if (localState.activeMode === 'online') await onlineClient.leaveRoom();
    setView('sambung_setup');
  });

  els.resultRematchBtn?.addEventListener('click', async () => {
    localState.resultPending = false;
    els.resultModal.hidden = true;
    if (localState.activeMode === 'online') {
      await onlineClient.rematch().catch((err) => showAlert(err.message));
    } else {
      startLocalGame(localState.activeMode);
    }
  });

  renderCategoryChips();
  switchSetupMode('solo');

  return {
    gameId: SAMBUNG_KATA_GAME_ID,
    openSetup(mode = 'solo') {
      switchSetupMode(mode);
      setView('sambung_setup');
    },
    setPaused(paused) {
      const nextPaused = Boolean(paused);
      if (localState.paused === nextPaused) return;
      localState.paused = nextPaused;
      if (nextPaused) {
        syncMobileKeyboardLayout();
      }
      if (localState.activeMode === 'online') return;

      if (nextPaused) {
        localState.pauseStartedAt = Date.now();
        clearTimeout(localState.botTimer);
        localState.botTimer = null;
      } else if (localState.game?.phase === 'playing') {
        const delta = localState.pauseStartedAt ? Math.max(0, Date.now() - localState.pauseStartedAt) : 0;
        localState.pauseStartedAt = null;
        if (delta > 0) {
          localState.game.turnStartedAt = (localState.game.turnStartedAt || Date.now()) + delta;
          localState.game.turnDeadlineAt = (localState.game.turnDeadlineAt || Date.now() + computeTurnDurationMs(localState.game.config, localState.game.successfulTurns)) + delta;
        }
        startCountdownTick();
        maybeScheduleLocalBot(localState.game);
      }
    },
    isGamePlaying() {
      return Boolean(localState.game && localState.game.phase === 'playing');
    },
    isOnlineHost() {
      return localState.activeMode === 'online' && Boolean(localState.room?.isHost);
    },
    async returnToLobby() {
      if (localState.activeMode !== 'online' || !localState.room?.isHost) return;
      await onlineClient.returnToLobby();
    },
    persistLocalSnapshot,
    clearLocalSnapshot,
    restoreLocalSnapshot,
    getSurrenderInfo() {
      const g = localState.game;
      const actor = getResignActor(g);
      if (!g || !actor) return null;
      const activeCount = (g.players || []).filter((p) => p.alive).length;
      return {
        mode: localState.activeMode,
        actorName: actor.name,
        activeCount
      };
    },
    async confirmSurrender() {
      const g = localState.game;
      const actor = getResignActor(g);
      if (!g || !actor) return;
      stopTimers();
      if (localState.activeMode === 'online') {
        try {
          await onlineClient.surrender();
        } catch (err) {
          showAlert(err.message);
        }
        return;
      }
      const res = handleSurrender(g, { playerId: actor.id, now: Date.now() });
      if (res.changed) {
        if (res.state.phase === 'playing') {
          sound.playSurrender?.();
          showCallout(`${actor.name} MENYERAH!`, 'danger');
        }
        applyGameState(res.state);
      }
    },
    async exitToMenu() {
      stopTimers();
      clearLocalSnapshot();
      localState.game = null;
      els.resultModal.hidden = true;
      clearMobileKeyboardLayout();
      if (localState.activeMode === 'online') await onlineClient.leaveRoom();
      localState.room = null;
      setView('sambung_setup');
    },
    onlineClient,
    getOnlineRoom() {
      return localState.room;
    },
    prefillJoinCode(code) {
      switchSetupMode('online_join');
      if (els.roomCodeInput) els.roomCodeInput.value = code;
      setView('sambung_setup');
      els.guestName?.focus();
    },
    async cleanup() {
      localState.resultPending = false;
      clearTimeout(typingSendTimer);
      typingSendTimer = null;
      clearTypingPreview();
      stopTimers();
      clearLocalSnapshot();
      localState.game = null;
      els.resultModal.hidden = true;
      clearMobileKeyboardLayout();
      if (onlineClient.code) await onlineClient.leaveRoom();
      localState.room = null;
    }
  };
}
