import { loadBrowserDictionary } from './dictionary.js?v=1';
import {
  SAMBUNG_KATA_GAME_ID,
  computeTurnDurationMs,
  createInitialState,
  handleSurrender,
  handleTimeout,
  normalizeConfig,
  serializePublicState,
  submitWord
} from './engine.js?v=1';
import { chooseBotWord, getBotThinkDelayMs } from './bot.js?v=1';
import { SambungKataOnlineClient } from './onlineClient.js?v=1';
import { SambungKataRenderer } from './renderer.js?v=1';
import { renderBoardJoinRequests, renderBoardLobbySeats } from '../shared/boardLobbyUi.js?v=4';
import { syncTournamentRoomHud } from '../shared/boardOnlineBase.js?v=54';

const LOCAL_SNAPSHOT_KEY = 'sambung-kata-local-snapshot';

export function initSambungKataModule(ctx) {
  const { sound, setView, navigateWithTransition, showAlert, sanitizeName, syncRoomChatUI, openRulesModal } = ctx;

  const rootSetup = document.getElementById('view-sambung-setup');
  const rootLobby = document.getElementById('view-sambung-lobby');
  const rootPlay = document.getElementById('view-sambung-play');
  if (!rootSetup || !rootLobby || !rootPlay) return null;

  const els = {
    backBtn: document.getElementById('sambung-back-hub-btn'),
    modeTabs: Array.from(rootSetup.querySelectorAll('.mode-tab')),
    setupGrid: document.getElementById('sambung-setup-grid'),
    localForm: document.getElementById('sambung-local-form'),
    localTitle: document.getElementById('sambung-local-title'),
    localDesc: document.getElementById('sambung-local-desc'),
    localSubmitBtn: document.getElementById('sambung-local-start-btn'),
    playerCountGrid: document.getElementById('sambung-player-count-grid'),
    playerInputsWrap: document.getElementById('sambung-player-inputs'),

    prefixGrid: document.getElementById('sambung-prefix-grid'),
    timerGrid: document.getElementById('sambung-timer-grid'),
    livesGrid: document.getElementById('sambung-lives-grid'),
    botDiffWrap: document.getElementById('sambung-bot-diff-wrap'),
    botDiffGrid: document.getElementById('sambung-bot-diff-grid'),
    accelToggle: document.getElementById('sambung-accel-toggle'),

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
    lobbyPrefixGrid: document.getElementById('sambung-lobby-prefix-grid'),
    lobbyMaxPlayersGrid: document.getElementById('sambung-lobby-max-players-grid'),
    lobbyTimerGrid: document.getElementById('sambung-lobby-timer-grid'),
    lobbyLivesGrid: document.getElementById('sambung-lobby-lives-grid'),
    lobbyVisGrid: document.getElementById('sambung-lobby-visibility-grid'),
    lobbyBotDiffGrid: document.getElementById('sambung-lobby-bot-diff-grid'),
    lobbyAccelToggle: document.getElementById('sambung-lobby-accel-toggle'),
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
    resultRematchBtn: document.getElementById('sambung-result-rematch-btn')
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
    pendingJoinReq: null,
    submitting: false
  };

  // Preload kamus ringan di background saat modul dimuat
  loadBrowserDictionary().then((dict) => {
    localState.dictionary = dict;
  }).catch(() => {});

  async function ensureDictionary() {
    if (localState.dictionary) return localState.dictionary;
    const dict = await loadBrowserDictionary();
    localState.dictionary = dict;
    return dict;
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
    updateGroupSelection(els.prefixGrid, 'sambung-prefix', localState.config.prefixMode);
    updateGroupSelection(els.timerGrid, 'sambung-timer', localState.config.turnTimerSeconds);
    updateGroupSelection(els.livesGrid, 'sambung-lives', localState.config.initialLives);
    updateGroupSelection(els.botDiffGrid, 'sambung-bot-diff', localState.config.botDifficulty);
    updateGroupSelection(els.visGrid, 'sambung-vis', localState.visibility);
    if (els.accelToggle) els.accelToggle.checked = Boolean(localState.config.accelerateTimer);
    if (els.fillBotsToggle) els.fillBotsToggle.checked = Boolean(localState.config.fillWithBots);
    if (els.botDiffWrap) {
      els.botDiffWrap.hidden = localState.setupMode === 'local_multi' || (localState.setupMode === 'online_create' && !localState.config.fillWithBots);
    }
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
        ? 'Adu cepat menyambung kata Bahasa Indonesia melawan 1–3 Bot.'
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

  function startCountdownTick() {
    clearInterval(localState.tickTimer);
    localState.tickTimer = setInterval(() => {
      const g = localState.game;
      if (!g || g.phase !== 'playing' || localState.paused) return;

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
      if (!word) return; // biarkan timeout berjalan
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
      } else if (ev.event === 'word' && ev.speedBonus) {
        showCallout(`Kilat! +${ev.points} poin`, 'success', 1600);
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
      : (winner ? `Bertahan paling akhir dengan ${winner.score} poin (${winner.wordsAccepted} kata).` : 'Semua pemain tereliminasi.');

    const sorted = [...(state.players || [])].sort((a, b) => {
      const rankA = (state.placements || []).indexOf(a.id);
      const rankB = (state.placements || []).indexOf(b.id);
      if (rankA >= 0 && rankB >= 0) return rankA - rankB;
      return Number(b.alive) - Number(a.alive) || (b.score - a.score);
    });

    els.resultSummary.innerHTML = sorted.map((p, idx) => `
      <div class="result-row">
        <span class="result-rank">#${idx + 1}</span>
        <strong class="result-name">${p.name}${p.isBot ? ' (Bot)' : ''}</strong>
        <span class="result-meta">${p.wordsAccepted} kata · ${p.score} poin</span>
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
    els.lobbyCode.textContent = room.code || '------';

    const cfg = normalizeConfig(room.config || {});
    const prefixText = cfg.prefixMode === '2' ? '2 Huruf Akhir' : '1 Huruf Akhir';
    const accelText = cfg.accelerateTimer ? 'Akselerasi Aktif' : 'Timer Tetap';
    els.lobbyRulesSummary.textContent = `${prefixText} · ${cfg.turnTimerSeconds} dtk · ${cfg.initialLives} Nyawa · ${accelText}`;

    renderBoardLobbySeats(els.lobbyPlayersGrid, {
      room,
      viewerPlayerId: onlineClient.playerId,
      maxSlots: room.maxPlayers || 4,
      emptyTitle: 'Kursi Kosong',
      emptySubtitle: cfg.fillWithBots ? 'Akan diisi Bot Kayu' : 'Menunggu pemain…',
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

    updateGroupSelection(els.lobbyPrefixGrid, 'sambung-lobby-prefix', cfg.prefixMode);
    updateGroupSelection(els.lobbyMaxPlayersGrid, 'sambung-lobby-max', room.maxPlayers || 4);
    updateGroupSelection(els.lobbyTimerGrid, 'sambung-lobby-timer', cfg.turnTimerSeconds);
    updateGroupSelection(els.lobbyLivesGrid, 'sambung-lobby-lives', cfg.initialLives);
    updateGroupSelection(els.lobbyVisGrid, 'sambung-lobby-vis', room.visibility || 'public');
    updateGroupSelection(els.lobbyBotDiffGrid, 'sambung-lobby-bot-diff', cfg.botDifficulty);
    if (els.lobbyAccelToggle) els.lobbyAccelToggle.checked = Boolean(cfg.accelerateTimer);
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

  const onlineClient = new SambungKataOnlineClient({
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
      localState.room = room;
      localState.activeMode = 'online';
      if (room.config) {
        localState.config = normalizeConfig(room.config);
      }
      syncTournamentRoomHud(room, () => onlineClient.forfeitTournamentMatch());
      syncRoomChatUI?.();

      if (room.status === 'lobby' || !room.game) {
        stopTimers();
        els.resultModal.hidden = true;
        localState.game = null;
        setView('sambung_lobby');
        renderOnlineLobby(room);
        return;
      }

      if (room.status === 'playing') {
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
        const prefixBadge = r.prefixMode === '2' ? '2 Huruf' : '1 Huruf';
        card.innerHTML = `
          <div class="server-room-main">
            <div class="server-room-title">
              <strong>${r.hostName}</strong>
              <span class="server-code-pill">${r.code}</span>
              <span class="server-vis-pill ${r.visibility === 'private' ? 'is-private' : ''}">${r.visibility === 'private' ? 'Privat' : 'Publik'}</span>
            </div>
            <div class="server-room-meta">
              <span>${prefixBadge} · ${r.turnTimerSeconds || 15} dtk · ${r.initialLives || 3} nyawa</span>
              <span>${r.playerCount}/${r.maxPlayers} kursi · ${isLobby ? 'Lobi' : 'Berlangsung'}</span>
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
      els.browseList.innerHTML = `<div class="server-list-state">Gagal memuat server: ${err.message}</div>`;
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
        syncPlayControls(localState.game);
      }
      return;
    }

    const actor = g.players?.[g.currentTurn];
    if (!actor) return;
    const res = submitWord(g, { playerId: actor.id, word: rawWord, now: Date.now() }, localState.dictionary);
    if (!res.ok) {
      sound.playInvalidClick?.();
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

  // --- Wire Event Listeners ---
  els.backBtn?.addEventListener('click', () => setView('hub'));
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

  els.prefixGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sambung-prefix]');
    if (!btn) return;
    sound.playWoodClick?.();
    localState.config.prefixMode = btn.dataset.sambungPrefix === '2' ? '2' : '1';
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

  els.wordForm?.addEventListener('submit', handleSubmitWord);
  els.wordInput?.addEventListener('input', () => {
    clearInputError();
  });

  els.resignBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('sambung'));
  els.chatBtn?.addEventListener('click', () => ctx.toggleRoomChat?.());
  els.rulesBtn?.addEventListener('click', () => openRulesModal('sambung-kata'));
  els.soundBtn?.addEventListener('click', () => ctx.toggleSound?.());
  els.exitBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('sambung_exit'));

  els.resultMenuBtn?.addEventListener('click', async () => {
    els.resultModal.hidden = true;
    if (localState.room?.isTournamentRoom) {
      document.getElementById('trn-return-btn')?.click();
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
    els.resultModal.hidden = true;
    if (localState.activeMode === 'online') {
      await onlineClient.rematch().catch((err) => showAlert(err.message));
    } else {
      startLocalGame(localState.activeMode);
    }
  });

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
      stopTimers();
      clearLocalSnapshot();
      localState.game = null;
      els.resultModal.hidden = true;
      if (onlineClient.code) await onlineClient.leaveRoom();
      localState.room = null;
    }
  };
}
