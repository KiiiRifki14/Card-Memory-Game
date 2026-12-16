import { BOARD_PRESETS, BOARD_THEMES } from './boards.js';
import { SNAKES_GAME_ID, applyAction, createInitialState } from './domain.js?v=44';
import { SnakesCanvasBoard } from './canvasBoard.js?v=45';
import { SnakesOnlineClient } from './onlineClient.js?v=54';
import { drawDiceCanvas } from '../ludo-kayu/canvasBoard.js?v=41';
import { renderBoardJoinRequests, renderBoardLobbySeats } from '../shared/boardLobbyUi.js?v=8';
import { renderOnlineLobbyBanner } from '../shared/onlineLobbyBanner.js?v=1';

const PRESET_CARDS = [
  { id: 'CLASSIC_MEJA', name: 'Klasik Meja Main', diff: 'Seimbang', counts: '8 Tangga · 8 Ular', swatch: ['#FBF1DE', '#8A5A30'] },
  { id: 'SANTAI_TAMAN', name: 'Taman Santai', diff: 'Mudah', counts: '10 Tangga · 5 Ular', swatch: ['#D7ECD9', '#1F6844'] },
  { id: 'SARANG_KOBRA', name: 'Sarang Kobra', diff: 'Brutal', counts: '6 Tangga · 11 Ular', swatch: ['#DFC5B8', '#8E1E24'] },
  { id: 'ESKALATOR_RUSH', name: 'Kebut Langit', diff: 'Ekstrem', counts: '8 Tangga · 8 Ular', swatch: ['#D7DFEC', '#C68A14'] },
  { id: 'LEMBAH_TAKTIS', name: 'Lembah Berliku', diff: 'Taktis', counts: '9 Tangga · 9 Ular', swatch: ['#EED4B5', '#A84228'] },
  { id: 'MINI_64', name: 'Mini Kilat 64', diff: 'Cepat 8x8', counts: '6 Tangga · 6 Ular', swatch: ['#FBF1DE', '#6E492B'] },
  { id: 'RANDOM', name: 'Peta Acak', diff: 'Acak Unik', counts: 'Tervalidasi Otomatis', swatch: ['#FDF4E3', '#275D85'] }
];

export function initUlarTanggaModule(ctx) {
  const { sound, setView, navigateWithTransition, showAlert, sanitizeName, syncRoomChatUI, openRulesModal } = ctx;

  const rootSetup = document.getElementById('view-snakes-setup');
  const rootLobby = document.getElementById('view-snakes-lobby');
  const rootPlay = document.getElementById('view-snakes-play');
  if (!rootSetup || !rootLobby || !rootPlay) return null;

  const els = {
    backBtn: document.getElementById('snakes-back-hub-btn'),
    modeTabs: Array.from(rootSetup.querySelectorAll('.mode-tab')),
    setupGrid: document.getElementById('snakes-setup-grid'),
    localForm: document.getElementById('snakes-local-form'),
    localTitle: document.getElementById('snakes-local-title'),
    localDesc: document.getElementById('snakes-local-desc'),
    playerCountGrid: document.getElementById('snakes-player-count-grid'),
    playerInputsWrap: document.getElementById('snakes-player-inputs'),
    presetGrid: document.getElementById('snakes-preset-grid'),
    finishRuleGrid: document.getElementById('snakes-finish-rule-grid'),
    tripleSixToggle: document.getElementById('snakes-triple-six-toggle'),
    mustSixToggle: document.getElementById('snakes-must-six-toggle'),
    snakeCancelExtraToggle: document.getElementById('snakes-snake-cancel-toggle'),
    kickToggle: document.getElementById('snakes-kick-toggle'),
    specialToggle: document.getElementById('snakes-special-toggle'),
    endFirstToggle: document.getElementById('snakes-end-first-toggle'),
    timerGrid: document.getElementById('snakes-timer-grid'),

    onlineCreateWrap: document.getElementById('snakes-online-create-wrap'),
    createForm: document.getElementById('snakes-create-form'),
    hostName: document.getElementById('snakes-host-name'),
    visGrid: document.getElementById('snakes-visibility-grid'),
    fillBotsToggle: document.getElementById('snakes-fill-bots-toggle'),
    switchJoinBtn: document.getElementById('snakes-switch-join-btn'),

    joinStage: document.getElementById('snakes-join-stage'),
    joinForm: document.getElementById('snakes-join-form'),
    guestName: document.getElementById('snakes-guest-name'),
    roomCodeInput: document.getElementById('snakes-room-code-input'),
    switchCreateBtn: document.getElementById('snakes-switch-create-btn'),

    browseStage: document.getElementById('snakes-browse-stage'),
    browseRefreshBtn: document.getElementById('snakes-browse-refresh-btn'),
    browseGuestName: document.getElementById('snakes-browse-guest-name'),
    browseList: document.getElementById('snakes-server-list'),
    reqWaitCard: document.getElementById('snakes-request-wait-card'),
    reqWaitDetail: document.getElementById('snakes-request-wait-detail'),
    reqCancelBtn: document.getElementById('snakes-request-cancel-btn'),

    // Lobby
    lobbyCode: document.getElementById('snakes-lobby-code'),
    copyCodeBtn: document.getElementById('snakes-copy-code-btn'),
    copyLinkBtn: document.getElementById('snakes-copy-link-btn'),
    lobbyPlayersGrid: document.getElementById('snakes-lobby-players'),
    lobbyRequestsWrap: document.getElementById('snakes-lobby-requests-wrap'),
    lobbyRequestsList: document.getElementById('snakes-lobby-requests-list'),
    lobbyRulesSummary: document.getElementById('snakes-lobby-rules-summary'),
    lobbyPresetGrid: document.getElementById('snakes-lobby-preset-grid'),
    lobbyMaxPlayersGrid: document.getElementById('snakes-lobby-max-players-grid'),
    lobbyFinishGrid: document.getElementById('snakes-lobby-finish-grid'),
    lobbyTimerGrid: document.getElementById('snakes-lobby-timer-grid'),
    lobbyVisGrid: document.getElementById('snakes-lobby-visibility-grid'),
    lobbyFillBotsToggle: document.getElementById('snakes-lobby-fill-bots-toggle'),
    lobbySpecialToggle: document.getElementById('snakes-lobby-special-toggle'),
    lobbyKickToggle: document.getElementById('snakes-lobby-kick-toggle'),
    lobbyTripleSixToggle: document.getElementById('snakes-lobby-triple-six-toggle'),
    lobbyMustSixToggle: document.getElementById('snakes-lobby-must-six-toggle'),
    lobbySnakeCancelToggle: document.getElementById('snakes-lobby-snake-cancel-toggle'),
    lobbyEndFirstToggle: document.getElementById('snakes-lobby-end-first-toggle'),
    lobbyLeaveBtn: document.getElementById('snakes-lobby-leave-btn'),
    lobbyWaitNote: document.getElementById('snakes-lobby-wait-note'),
    lobbyStartBtn: document.getElementById('snakes-lobby-start-btn'),

    // Play
    canvas: document.getElementById('snakes-canvas'),
    podsLeft: document.getElementById('snakes-pods-left'),
    podsRight: document.getElementById('snakes-pods-right'),
    autoRollToggle: document.getElementById('snakes-auto-roll-toggle'),
    skipAnimBtn: document.getElementById('snakes-skip-anim-btn'),
    resignBtn: document.getElementById('snakes-resign-btn'),
    turnBadge: document.getElementById('snakes-turn-badge'),
    boardBadge: document.getElementById('snakes-board-badge'),
    callout: document.getElementById('snakes-table-callout'),
    calloutText: document.getElementById('snakes-table-callout-text'),
    connBadge: document.getElementById('snakes-conn-badge'),
    rulesBtn: document.getElementById('snakes-play-rules-btn'),
    chatBtn: document.getElementById('snakes-play-chat-btn'),
    soundBtn: document.getElementById('snakes-play-sound-btn'),
    exitBtn: document.getElementById('snakes-play-exit-btn'),

    // Result Modal
    resultModal: document.getElementById('snakes-result-modal'),
    resultBadge: document.getElementById('snakes-result-badge'),
    resultTitle: document.getElementById('snakes-result-title'),
    resultSubtitle: document.getElementById('snakes-result-subtitle'),
    resultSummary: document.getElementById('snakes-result-summary'),
    resultMenuBtn: document.getElementById('snakes-result-menu-btn'),
    resultRematchBtn: document.getElementById('snakes-result-rematch-btn')
  };

  const localState = {
    setupMode: 'solo',
    activeMode: 'solo',
    playerCount: 2,
    visibility: 'public',
    fillWithBots: false,
    autoRoll: false,
    config: {
      boardPreset: 'CLASSIC_MEJA',
      finishRule: 'BOUNCE_BACK',
      tripleSixPenalty: true,
      mustRollSixToStart: false,
      extraTurnOnSix: true,
      snakeCancelsExtraTurn: false,
      kickOpponent: false,
      specialTilesEnabled: false,
      endOnFirstWinner: false,
      turnTimerSeconds: 0
    },
    game: null,
    room: null,
    isAnimating: false,
    botTimer: null,
    diceRaf: null,
    reqPollTimer: null,
    pendingJoinReq: null,
    lastRevision: -1,
    lastAnimatedTurnId: 0,
    lastDiceByPlayer: {},
    pendingGameQueue: []
  };

  let calloutTimer = null;
  function showCallout(text) {
    if (!els.callout || !els.calloutText) return;
    els.calloutText.textContent = text;
    els.callout.hidden = false;
    clearTimeout(calloutTimer);
    calloutTimer = setTimeout(() => {
      els.callout.hidden = true;
    }, 1500);
  }

  function getDieCanvas(playerId) {
    if (playerId) {
      return document.querySelector(`#view-snakes-play canvas[data-pod-dice="${playerId}"]`);
    }
    return null;
  }

  function playDiceRollAnim(finalValue, onDone, rollerPlayerId) {
    let targetCanvas = getDieCanvas(rollerPlayerId);
    if (rollerPlayerId) {
      localState.lastDiceByPlayer[rollerPlayerId] = finalValue;
    }
    const skipMotion = sound.isGameplayMotionDisabled ? sound.isGameplayMotionDisabled() : false;
    if (skipMotion || !targetCanvas) {
      if (targetCanvas) {
        drawDiceCanvas(targetCanvas.getContext('2d'), targetCanvas.width, finalValue);
      }
      sound.playDiceLand(finalValue);
      onDone?.();
      return;
    }
    if (localState.diceRaf) {
      cancelAnimationFrame(localState.diceRaf);
      localState.diceRaf = null;
    }
    sound.playDiceRoll();
    const diceBtn = targetCanvas.closest('.pod-dice-btn');
    diceBtn?.classList.add('is-rolling');
    let start = null;
    const dur = 480;

    const frame = (now) => {
      if (!targetCanvas || !targetCanvas.isConnected) {
        targetCanvas = getDieCanvas(rollerPlayerId);
      }
      if (start === null) start = now;
      const t = Math.max(0, Math.min(1, (now - start) / dur));
      const dctx = targetCanvas?.getContext('2d');
      const size = targetCanvas?.width || 52;
      if (t < 1) {
        if (dctx) {
          const tempFace = ((Math.floor(t * 12) + finalValue) % 6) + 1;
          drawDiceCanvas(dctx, size, tempFace, {
            rolling: true,
            angle: t * Math.PI * 3.8,
            bounce: Math.sin(t * Math.PI) * 1.15
          });
        }
        localState.diceRaf = requestAnimationFrame(frame);
      } else {
        localState.diceRaf = null;
        diceBtn?.classList.remove('is-rolling');
        targetCanvas?.closest('.pod-dice-btn')?.classList.remove('is-rolling');
        if (dctx) drawDiceCanvas(dctx, size, finalValue);
        sound.playDiceLand(finalValue);
        onDone?.();
      }
    };
    localState.diceRaf = requestAnimationFrame(frame);
  }

  const board = new SnakesCanvasBoard(els.canvas, {
    isReducedMotion: () => sound.isReducedMotionPreferred(),
    isGameplayMotionDisabled: () => (sound.isGameplayMotionDisabled ? sound.isGameplayMotionDisabled() : false)
  });

  const onlineClient = new SnakesOnlineClient({
    onConnectionChange: (status) => {
      sound.syncConnectionState?.('snakes', status);
      if (!els.connBadge) return;
      const map = { connected: 'Live Tersambung', connecting: 'Menyambung...', reconnecting: 'Menyambung ulang...', idle: '' };
      els.connBadge.textContent = map[status] || '';
      els.connBadge.hidden = !map[status];
    },
    onError: (msg) => showAlert(msg),
    onKicked: (payload) => {
      stopTimers();
      setView('snakes_setup');
      showAlert(payload?.message || 'Anda dikeluarkan dari room.');
    },
    onChat: (msg) => ctx.onIncomingRoomChat?.('Ular Tangga Klasik', onlineClient.code, msg),
    onVoice: (payload) => ctx.onIncomingRoomVoice?.(payload),
    onEmote: (payload) => ctx.onIncomingRoomEmote?.(payload, 'ular-tangga'),
    onRoomState: (room) => {
      clearLocalSnapshot();
      localState.room = room;
      syncRoomChatUI();
      if (room.status === 'lobby') {
        const wasInPlay = Boolean(localState.game);
        stopTimers();
        localState.game = null;
        localState.lastRevision = -1;
        localState.lastAnimatedTurnId = 0;
        if (els.resultModal) els.resultModal.hidden = true;
        renderOnlineLobby(room);
        setView('snakes_lobby');
        if (wasInPlay) {
          showAlert('Host mengembalikan semua pemain ke lobi room.', 'info', 3200);
        }
        return;
      }
      if (room.game) {
        localState.activeMode = 'online';
        setView('snakes_play');
        applyNewGameState(room.game);
      }
    }
  });

  function stopTimers() {
    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    if (localState.diceRaf) {
      cancelAnimationFrame(localState.diceRaf);
      localState.diceRaf = null;
    }
    clearInterval(localState.reqPollTimer);
    localState.reqPollTimer = null;
    board.cancelAnimation?.();
    localState.isAnimating = false;
    localState.pendingGameQueue = [];
  }

  function renderPresetCardsInto(container, selectedId, dataAttr, disabled = false) {
    if (!container) return;
    container.innerHTML = '';
    for (const p of PRESET_CARDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `snakes-preset-card ${selectedId === p.id ? 'is-selected' : ''}`;
      btn.setAttribute(`data-${dataAttr}`, p.id);
      btn.disabled = disabled;
      btn.innerHTML = `
        <div class="snakes-preset-swatch" style="background:linear-gradient(135deg, ${p.swatch[0]} 50%, ${p.swatch[1]} 50%)"></div>
        <div class="snakes-preset-meta">
          <strong>${p.name}</strong>
          <span>${p.diff} · ${p.counts}</span>
        </div>
      `;
      container.appendChild(btn);
    }
  }

  function renderPresetCards() {
    renderPresetCardsInto(els.presetGrid, localState.config.boardPreset, 'snakes-preset', false);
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
        <label for="snakes-p-${i}">${isSolo ? 'Nama Anda' : `Pemain ${i + 1}`}</label>
        <input type="text" id="snakes-p-${i}" maxlength="12" value="Pemain ${i + 1}" />
      `;
      els.playerInputsWrap.appendChild(wrap);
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
      els.localDesc.textContent =
        mode === 'solo'
          ? 'Pilih dari 5+ peta Ular Tangga dan lawan Bot (2-6 kursi).'
          : 'Main bergiliran 2-6 pemain langsung di satu layar.';
    }
    renderPlayerNameInputs();
    if (isBrowse) refreshServerBrowser();
  }

  async function refreshServerBrowser() {
    if (!els.browseList) return;
    els.browseList.innerHTML = '<div class="server-list-state">Memuat daftar server aktif Ular Tangga...</div>';
    try {
      const rooms = await onlineClient.listRooms();
      if (rooms.length === 0) {
        els.browseList.innerHTML = '<div class="server-list-state">Belum ada server Ular Tangga aktif saat ini. Buat room baru sekarang!</div>';
        return;
      }
      els.browseList.innerHTML = '';
      for (const r of rooms) {
        const card = document.createElement('div');
        card.className = 'server-room-card';
        const isLobby = r.status === 'lobby';
        const isFull = r.playerCount >= r.maxPlayers;
        const isDisabled = isFull || !isLobby;

        const main = document.createElement('div');
        main.className = 'server-room-main';

        const top = document.createElement('div');
        top.className = 'server-room-top';
        const codeEl = document.createElement('strong');
        codeEl.className = 'server-room-code';
        codeEl.textContent = r.code;
        const hostEl = document.createElement('span');
        hostEl.className = 'server-room-host';
        hostEl.textContent = `Host: ${r.hostName || 'Pemain 1'}`;
        const visBadge = document.createElement('span');
        visBadge.className = `srv-badge ${r.visibility === 'private' ? 'is-private' : 'is-public'}`;
        visBadge.textContent = r.visibility === 'private' ? 'Privat' : 'Publik';
        const statusBadge = document.createElement('span');
        statusBadge.className = `srv-badge ${isLobby ? 'is-lobby' : r.status === 'finished' ? 'is-ended' : 'is-playing'}`;
        statusBadge.textContent = isLobby ? 'Menunggu' : r.status === 'finished' ? 'Selesai' : 'Berlangsung';
        top.append(codeEl, hostEl, visBadge, statusBadge);

        const meta = document.createElement('div');
        meta.className = 'server-room-meta';
        meta.textContent = `Kursi: ${r.playerCount}/${r.maxPlayers} · Ular Tangga Klasik`;
        main.append(top, meta);

        const actionBtn = document.createElement('button');
        actionBtn.type = 'button';
        actionBtn.className = isDisabled
          ? 'btn btn-linen-outline btn-compact server-room-action'
          : `btn ${r.visibility === 'private' ? 'btn-brass' : 'btn-forest'} btn-compact server-room-action`;
        actionBtn.disabled = isDisabled;
        actionBtn.textContent = isFull
          ? 'Penuh'
          : !isLobby
            ? (r.status === 'finished' ? 'Selesai' : 'Sedang Main')
            : r.visibility === 'private'
              ? 'Minta ACC'
              : 'Gabung';
        actionBtn.addEventListener('click', () => handleDirectoryJoin(r));

        card.append(main, actionBtn);
        els.browseList.appendChild(card);
      }
    } catch (err) {
      els.browseList.innerHTML = '';
      const errEl = document.createElement('div');
      errEl.className = 'server-list-state is-error';
      errEl.textContent = err.message;
      els.browseList.appendChild(errEl);
    }
  }

  async function handleDirectoryJoin(roomInfo) {
    const guestName = sanitizeName(els.browseGuestName?.value, 'Pemain 2');
    try {
      if (roomInfo.visibility === 'private') {
        const res = await onlineClient.requestJoin({ code: roomInfo.code, guestName });
        localState.pendingJoinReq = { code: roomInfo.code, ...res };
        els.reqWaitDetail.textContent = `Menunggu persetujuan ${res.hostName}...`;
        els.reqWaitCard.hidden = false;
        clearInterval(localState.reqPollTimer);
        localState.reqPollTimer = setInterval(async () => {
          try {
            const st = await onlineClient.checkJoinRequest({
              code: roomInfo.code,
              requestId: res.requestId,
              requestToken: res.requestToken
            });
            if (st.status === 'approved') {
              clearInterval(localState.reqPollTimer);
              els.reqWaitCard.hidden = true;
            } else if (st.status === 'rejected' || st.status === 'expired') {
              clearInterval(localState.reqPollTimer);
              els.reqWaitCard.hidden = true;
              showAlert(st.message || 'Permintaan ditolak.');
            }
          } catch {
            // Keep polling
          }
        }, 1800);
      } else {
        await onlineClient.joinRoom({ code: roomInfo.code, guestName, viaDirectory: true });
      }
    } catch (err) {
      showAlert(err.message);
    }
  }

  function renderOnlineLobby(room) {
    renderOnlineLobbyBanner(document.getElementById('view-snakes-lobby'), room, { gameId: 'ular-tangga' });
    els.lobbyCode.textContent = room.code;
    const isHost = Boolean(room.isHost);
    renderBoardLobbySeats(els.lobbyPlayersGrid, {
      room,
      viewerPlayerId: onlineClient.playerId,
      maxSlots: room.maxPlayers,
      emptyTitle: () => (room.config?.fillWithBots ? 'Terisi Bot AI saat Mulai' : 'Kursi Kosong'),
      emptySubtitle: () => (room.config?.fillWithBots ? 'Otomatis diisi Bot' : 'Menunggu teman bergabung...'),
      onKick: (playerId) => onlineClient.kickPlayer(playerId).catch((e) => showAlert(e.message))
    });

    renderBoardJoinRequests({
      wrapEl: els.lobbyRequestsWrap,
      listEl: els.lobbyRequestsList,
      countEl: document.getElementById('snakes-lobby-requests-count'),
      isHost,
      requests: room.joinRequests,
      onRespond: (reqId, accept) => onlineClient.respondJoinRequest(reqId, accept).catch((e) => showAlert(e.message))
    });

    const cfg = room.config || {};
    if (els.lobbyRulesSummary) {
      const presetObj = PRESET_CARDS.find((p) => p.id === cfg.boardPreset) || PRESET_CARDS[0];
      els.lobbyRulesSummary.textContent = [
        presetObj.name,
        cfg.finishRule === 'EXACT_STAY' ? 'Diam jika Kelebihan' : 'Pantul Balik',
        cfg.kickOpponent ? 'Tendang Lawan' : 'Damai',
        cfg.specialTilesEnabled ? 'Petak Kejutan' : 'Standar'
      ].join(' · ');
    }

    renderPresetCardsInto(els.lobbyPresetGrid, cfg.boardPreset || 'CLASSIC_MEJA', 'snakes-lobby-preset', !isHost);
    updateGroupSelection(els.lobbyMaxPlayersGrid, 'snakes-lobby-max', room.maxPlayers || 2);
    els.lobbyMaxPlayersGrid?.querySelectorAll('button').forEach((b) => {
      const val = Number(b.dataset.snakesLobbyMax) || 2;
      b.disabled = !isHost || val < room.players.length;
    });
    updateGroupSelection(els.lobbyFinishGrid, 'snakes-lobby-finish', cfg.finishRule || 'BOUNCE_BACK');
    els.lobbyFinishGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    updateGroupSelection(els.lobbyTimerGrid, 'snakes-lobby-timer', cfg.turnTimerSeconds ?? 0);
    els.lobbyTimerGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    updateGroupSelection(els.lobbyVisGrid, 'snakes-lobby-vis', room.visibility || 'public');
    els.lobbyVisGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });

    const syncLobbyToggle = (inputEl, checked) => {
      if (!inputEl) return;
      inputEl.checked = Boolean(checked);
      inputEl.disabled = !isHost;
    };
    syncLobbyToggle(els.lobbyFillBotsToggle, cfg.fillWithBots);
    syncLobbyToggle(els.lobbySpecialToggle, cfg.specialTilesEnabled);
    syncLobbyToggle(els.lobbyKickToggle, cfg.kickOpponent);
    syncLobbyToggle(els.lobbyTripleSixToggle, cfg.tripleSixPenalty !== false);
    syncLobbyToggle(els.lobbyMustSixToggle, cfg.mustRollSixToStart);
    syncLobbyToggle(els.lobbySnakeCancelToggle, cfg.snakeCancelsExtraTurn);
    syncLobbyToggle(els.lobbyEndFirstToggle, cfg.endOnFirstWinner);

    if (isHost) {
      const canStart =
        (room.config?.fillWithBots || room.players.length >= 2) &&
        room.players.every((p) => p.id === room.hostPlayerId || p.ready);
      els.lobbyStartBtn.textContent = 'Mulai Ular Tangga';
      els.lobbyStartBtn.disabled = !canStart;
      els.lobbyWaitNote.textContent = canStart ? 'Semua pemain siap!' : 'Menunggu pemain lain siap.';
    } else {
      const me = room.players.find((p) => p.id === onlineClient.playerId);
      els.lobbyStartBtn.textContent = me?.ready ? 'Batal Siap' : 'Saya Siap';
      els.lobbyStartBtn.disabled = false;
      els.lobbyWaitNote.textContent = 'Menunggu Host memulai permainan...';
    }
  }

  const SNAKES_LOCAL_SNAPSHOT_KEY = 'ular-tangga-local-snapshot';

  function clearLocalSnapshot() {
    try {
      sessionStorage.removeItem(SNAKES_LOCAL_SNAPSHOT_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function persistLocalSnapshot() {
    try {
      const g = localState.game;
      if (localState.activeMode === 'online' || !g || g.phase === 'GAME_OVER') {
        clearLocalSnapshot();
        return;
      }
      sessionStorage.setItem(
        SNAKES_LOCAL_SNAPSHOT_KEY,
        JSON.stringify({
          v: 1,
          activeMode: localState.activeMode,
          playerCount: localState.playerCount,
          config: localState.config,
          autoRoll: localState.autoRoll,
          lastDiceByPlayer: localState.lastDiceByPlayer,
          game: g
        })
      );
    } catch {
      // Ignore storage errors
    }
  }

  function restoreLocalSnapshot() {
    try {
      const raw = sessionStorage.getItem(SNAKES_LOCAL_SNAPSHOT_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed?.game || parsed.game.phase === 'GAME_OVER' || !Array.isArray(parsed.game.players)) {
        clearLocalSnapshot();
        return false;
      }
      stopTimers();
      localState.activeMode = parsed.activeMode === 'local_multi' ? 'local_multi' : 'solo';
      localState.room = null;
      localState.playerCount = Number(parsed.playerCount) || parsed.game.players.length || 2;
      if (parsed.config && typeof parsed.config === 'object') {
        localState.config = { ...localState.config, ...parsed.config };
      }
      localState.autoRoll = Boolean(parsed.autoRoll);
      if (els.autoRollToggle) els.autoRollToggle.checked = localState.autoRoll;
      localState.lastDiceByPlayer = parsed.lastDiceByPlayer && typeof parsed.lastDiceByPlayer === 'object' ? parsed.lastDiceByPlayer : {};
      localState.lastRevision = parsed.game.revision;
      localState.lastAnimatedTurnId = parsed.game.lastResolution?.turnId || 0;
      localState.game = parsed.game;
      setView('snakes_play');
      renderPlayHud(parsed.game);
      if (localState.autoRoll && isMyLocalControl(parsed.game)) {
        clearTimeout(localState.botTimer);
        localState.botTimer = setTimeout(() => handleRollClick(), 550);
      } else {
        maybeScheduleBotTurn(parsed.game);
      }
      return true;
    } catch {
      clearLocalSnapshot();
      return false;
    }
  }

  function startLocalGame(mode) {
    ctx.onLocalGameStart?.();
    stopTimers();
    localState.activeMode = mode;
    localState.room = null;
    localState.lastRevision = -1;
    localState.lastAnimatedTurnId = 0;

    const count = localState.playerCount;
    const players = [];
    for (let i = 0; i < count; i += 1) {
      const isBot = mode === 'solo' && i > 0;
      const inputEl = document.getElementById(`snakes-p-${i}`);
      players.push({
        id: `snakes_p${i}`,
        name: isBot ? `Bot ${i}` : sanitizeName(inputEl?.value, `Pemain ${i + 1}`),
        isBot
      });
    }

    localState.game = createInitialState(players, localState.config);
    localState.lastDiceByPlayer = {};
    setView('snakes_play');
    applyNewGameState(localState.game);
  }

  function isMyLocalControl(g) {
    if (!g || g.phase === 'GAME_OVER') return false;
    const active = g.players[g.currentPlayerIndex];
    if (!active || active.isBot) return false;
    if (localState.activeMode === 'online') return active.id === onlineClient.playerId;
    return true;
  }

  function getResignActor(g) {
    if (!g || g.phase === 'GAME_OVER') return null;
    if (localState.activeMode === 'online') {
      const me = g.players.find((p) => p.id === onlineClient.playerId);
      return me && !me.forfeited && !me.isFinished ? me : null;
    }
    if (localState.activeMode === 'solo') {
      const human = g.players.find((p) => !p.isBot) || g.players[0];
      return human && !human.forfeited && !human.isFinished ? human : null;
    }
    const active = g.players[g.currentPlayerIndex];
    return active && !active.forfeited && !active.isFinished && !active.isBot ? active : null;
  }

  function applyNewGameState(nextGame) {
    if (localState.isAnimating && nextGame) {
      if (nextGame.revision === localState.lastRevision) {
        return;
      }
      const sameMatch = !localState.game?.matchId || !nextGame.matchId || nextGame.matchId === localState.game.matchId;
      if (sameMatch && nextGame.revision > localState.lastRevision && nextGame.revision > 0) {
        const lastQueued = localState.pendingGameQueue[localState.pendingGameQueue.length - 1];
        if (!lastQueued || lastQueued.revision !== nextGame.revision) {
          localState.pendingGameQueue.push(nextGame);
          if (localState.pendingGameQueue.length > 8) {
            localState.pendingGameQueue.shift();
          }
        }
        return;
      }
      localState.pendingGameQueue = [];
    }

    const prevGame = localState.game;
    const prevRev = localState.lastRevision;
    localState.game = nextGame;
    if (localState.activeMode !== 'online') {
      if (nextGame.phase === 'GAME_OVER') clearLocalSnapshot();
      else persistLocalSnapshot();
    }
    const res = nextGame.lastResolution;
    if (nextGame.revision === 0 || !res) {
      localState.lastAnimatedTurnId = 0;
    }
    const isFresh =
      nextGame.revision !== prevRev &&
      res &&
      res.turnId !== localState.lastAnimatedTurnId &&
      nextGame.resultReason !== 'FORFEIT_WIN' &&
      nextGame.resultReason !== 'NO_ACTIVE_PLAYER';
    localState.lastRevision = nextGame.revision;

    const finishVisuals = () => {
      localState.isAnimating = false;
      els.skipAnimBtn.hidden = true;
      renderPlayHud(nextGame);

      if (localState.pendingGameQueue.length > 0) {
        const queued = localState.pendingGameQueue.shift();
        applyNewGameState(queued);
        return;
      }

      if (nextGame.phase === 'GAME_OVER') {
        const myId =
          localState.activeMode === 'online'
            ? onlineClient.playerId
            : localState.activeMode === 'solo'
              ? (nextGame.players.find((p) => !p.isBot)?.id || nextGame.players[0]?.id)
              : null;
        const lostByForfeit =
          nextGame.resultReason === 'NO_ACTIVE_PLAYER' ||
          (nextGame.resultReason === 'FORFEIT_WIN' &&
            (myId ? nextGame.players.some((p) => p.id === myId && p.forfeited) : true));
        if (lostByForfeit) {
          sound.playSurrender?.();
        } else {
          sound.playWin();
        }
        openResultModal(nextGame);
        return;
      }

      if (localState.autoRoll && isMyLocalControl(nextGame)) {
        clearTimeout(localState.botTimer);
        localState.botTimer = setTimeout(() => handleRollClick(), 550);
        return;
      }

      maybeScheduleBotTurn(nextGame);
    };

    // Ignore duplicate SSE/HTTP snapshots of the exact same revision while
    // dice roll or pawn hop animation is still playing so animations are never killed mid-flight.
    if (!isFresh && localState.isAnimating && nextGame.revision === prevRev) {
      return;
    }

    if (isFresh) {
      clearTimeout(localState.botTimer);
      localState.botTimer = null;
      if (localState.diceRaf) {
        cancelAnimationFrame(localState.diceRaf);
        localState.diceRaf = null;
      }
      board.cancelAnimation?.();
      localState.lastAnimatedTurnId = res.turnId;
      localState.isAnimating = true;
      els.skipAnimBtn.hidden = sound.isGameplayMotionDisabled ? sound.isGameplayMotionDisabled() : false;

      // Build a pre-move display snapshot so neither the board nor the player pods
      // spoil the final landing tile or next turn before the dice roll & pawn move finish.
      const prevPositions = {};
      if (prevGame?.players) {
        for (const p of prevGame.players) {
          prevPositions[p.id] = p.position || 0;
        }
      } else {
        for (const p of nextGame.players) {
          prevPositions[p.id] = p.id === res.playerId ? (res.startPosition || 0) : (p.position || 0);
        }
      }
      const rollerIdx = nextGame.players.findIndex((p) => p.id === res.playerId);
      const preDisplayGame = {
        ...nextGame,
        phase: 'WAITING_FOR_ROLL',
        currentPlayerIndex: rollerIdx >= 0 ? rollerIdx : nextGame.currentPlayerIndex,
        players: nextGame.players.map((p) => ({
          ...p,
          position: p.id in prevPositions ? prevPositions[p.id] : p.position
        }))
      };

      renderPlayHud(preDisplayGame);
      playDiceRollAnim(res.diceValue, () => {
        if (res.isTripleSixForfeit) {
          sound.playTripleSix();
          showCallout('TRIPLE 6 HANGUS!');
          finishVisuals();
          return;
        }
        if (!res.stepPath || res.stepPath.length === 0) {
          showCallout('DIAM DI TEMPAT');
          finishVisuals();
          return;
        }
        board.playResolutionAnimation(nextGame, res, {
          prevPositions,
          onStep: (idx) => sound.playTokenHop(idx),
          onBounce: () => {
            sound.playBounceBack();
            showCallout('PANTUL BALIK!');
          },
          onJumpStart: (jump) => {
            if (jump.type === 'LADDER') {
              sound.playLadderClimb(6);
              showCallout(`NAIK TANGGA ↗ ${jump.to}!`);
            } else {
              sound.playSnakeSlide();
              showCallout(`DIGIGIT ULAR ↘ ${jump.to}!`);
            }
          },
          onComplete: () => {
            if (res.shieldBlockedSnake) {
              sound.playShieldBlock();
              showCallout('PERISAI MENAHAN ULAR!');
            } else if (res.triggeredSpecialTile === 'EXTRA_ROLL') {
              sound.playExtraRollTile();
              showCallout('DADU EMAS +1 LEMPAR!');
            } else if (res.triggeredSpecialTile === 'SKIP_TURN') {
              sound.playFreezeTile();
              showCallout('PETAK BEKU!');
            } else if (res.triggeredSpecialTile === 'SHIELD') {
              sound.playSafeTile();
              showCallout('PERISAI AKTIF!');
            } else if (res.kickedPlayerIds?.length > 0) {
              sound.playKickOpponent();
              showCallout('TENDANG LAWAN!');
            }
            finishVisuals();
          }
        });
      }, res.playerId);
      return;
    }

    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    if (localState.diceRaf) {
      cancelAnimationFrame(localState.diceRaf);
      localState.diceRaf = null;
    }
    board.cancelAnimation?.();
    finishVisuals();
  }

  function createSnakesPodNode(p, g, activeId, canRollNow, { mirrored = false, alignBottom = false, compact = false } = {}) {
    const isActive = p.id === activeId && g.phase !== 'GAME_OVER';
    const rollable = isActive && canRollNow;

    const pod = document.createElement('div');
    pod.className = 'player-dice-pod';
    if (mirrored) pod.classList.add('is-mirrored');
    if (alignBottom) pod.classList.add('is-align-bottom');
    if (compact) pod.classList.add('is-compact');
    if (isActive) pod.classList.add('is-active');
    if (p.isFinished || p.forfeited) pod.classList.add('is-finished');
    pod.style.setProperty('--pod-color', p.color || '#C6422C');

    const avatar = document.createElement('div');
    avatar.className = 'pod-avatar';
    avatar.textContent = p.isBot ? '🤖' : (p.name || 'P').slice(0, 1).toUpperCase();
    if (p.rank || p.hasShield || p.skipNextTurn) {
      const mini = document.createElement('span');
      mini.className = 'pod-badge-mini';
      mini.textContent = p.rank ? `#${p.rank}` : p.skipNextTurn ? '❄' : '🛡';
      avatar.appendChild(mini);
    }

    const info = document.createElement('div');
    info.className = 'pod-info';
    const nameEl = document.createElement('strong');
    nameEl.textContent = p.name;
    const statEl = document.createElement('span');
    statEl.textContent = p.forfeited ? 'Menyerah' : `Petak ${p.position}/${g.boardSize}`;
    info.append(nameEl, statEl);

    const diceBtn = document.createElement('button');
    diceBtn.type = 'button';
    diceBtn.className = `pod-dice-btn ${rollable ? 'is-rollable' : ''}`;
    diceBtn.disabled = !rollable;
    diceBtn.setAttribute('aria-label', rollable ? `Lempar dadu untuk ${p.name}` : `Dadu ${p.name}`);

    const dCanvas = document.createElement('canvas');
    dCanvas.width = compact ? 42 : 52;
    dCanvas.height = compact ? 42 : 52;
    dCanvas.dataset.podDice = p.id;
    const faceVal =
      (isActive && g.lastResolution?.playerId === p.id && g.lastResolution?.diceValue)
        ? g.lastResolution.diceValue
        : (localState.lastDiceByPlayer[p.id] || 1);
    drawDiceCanvas(dctxOrGet(dCanvas), dCanvas.width, faceVal);
    diceBtn.appendChild(dCanvas);

    if (rollable) {
      diceBtn.addEventListener('click', handleRollClick);
    }

    pod.append(avatar, info, diceBtn);
    return pod;
  }

  function dctxOrGet(canvas) {
    return canvas.getContext('2d');
  }

  function renderPlayHud(g) {
    board.setState(g);
    const active = g.players[g.currentPlayerIndex];
    if (els.boardBadge) {
      els.boardBadge.textContent = `${g.boardName} (${g.gridSize}x${g.gridSize})`;
    }
    const canRollNow = !localState.isAnimating && g.phase === 'WAITING_FOR_ROLL' && isMyLocalControl(g);
    if (localState.activeMode === 'online') {
      sound.syncTurnState?.(`snakes:${onlineClient.code || 'room'}`, isMyLocalControl(g) && g.phase !== 'GAME_OVER');
    }
    els.turnBadge.textContent =
      g.phase === 'GAME_OVER'
        ? 'Permainan Selesai!'
        : canRollNow
          ? `Giliran ${active?.name} · Klik Dadu!`
          : `Giliran ${active?.name}`;
    if (active?.color) els.turnBadge.style.borderColor = active.color;

    if (els.podsLeft && els.podsRight) {
      els.podsLeft.innerHTML = '';
      els.podsRight.innerHTML = '';
      const count = g.players.length;
      let selfIdx = 0;
      if (localState.activeMode === 'online') {
        const idx = g.players.findIndex((p) => p.id === onlineClient.playerId);
        selfIdx = idx >= 0 ? idx : 0;
      } else if (localState.activeMode === 'solo') {
        const idx = g.players.findIndex((p) => !p.isBot);
        selfIdx = idx >= 0 ? idx : 0;
      }
      const ordered = [];
      for (let i = 0; i < count; i += 1) {
        ordered.push(g.players[(selfIdx + i) % count]);
      }
      const me = ordered[0];
      const others = ordered.slice(1);
      const compact = count >= 5;

      if (count === 2) {
        els.podsLeft.appendChild(
          createSnakesPodNode(others[0], g, active?.id, canRollNow, { mirrored: false })
        );
        els.podsRight.appendChild(
          createSnakesPodNode(me, g, active?.id, canRollNow, { mirrored: true, alignBottom: true })
        );
      } else if (count === 3) {
        els.podsLeft.appendChild(createSnakesPodNode(others[0], g, active?.id, canRollNow, { mirrored: false }));
        els.podsRight.appendChild(createSnakesPodNode(others[1], g, active?.id, canRollNow, { mirrored: true }));
        els.podsRight.appendChild(createSnakesPodNode(me, g, active?.id, canRollNow, { mirrored: true, alignBottom: true }));
      } else if (count === 4) {
        els.podsLeft.appendChild(createSnakesPodNode(others[1], g, active?.id, canRollNow, { mirrored: false }));
        els.podsLeft.appendChild(createSnakesPodNode(others[0], g, active?.id, canRollNow, { mirrored: false }));
        els.podsRight.appendChild(createSnakesPodNode(others[2], g, active?.id, canRollNow, { mirrored: true }));
        els.podsRight.appendChild(createSnakesPodNode(me, g, active?.id, canRollNow, { mirrored: true, alignBottom: true }));
      } else {
        const leftCount = Math.ceil(others.length / 2);
        others.slice(0, leftCount).forEach((p) => {
          els.podsLeft.appendChild(
            createSnakesPodNode(p, g, active?.id, canRollNow, { mirrored: false, compact })
          );
        });
        others.slice(leftCount).forEach((p) => {
          els.podsRight.appendChild(
            createSnakesPodNode(p, g, active?.id, canRollNow, { mirrored: true, compact })
          );
        });
        if (me) {
          els.podsRight.appendChild(
            createSnakesPodNode(me, g, active?.id, canRollNow, { mirrored: true, alignBottom: true, compact })
          );
        }
      }
    }

    if (els.resignBtn) {
      els.resignBtn.disabled = !getResignActor(g);
    }
    if (els.chatBtn) els.chatBtn.hidden = true;
  }

  function maybeScheduleBotTurn(g) {
    if (localState.activeMode === 'online' || !g || g.phase === 'GAME_OVER') return;
    const active = g.players[g.currentPlayerIndex];
    if (!active?.isBot) return;
    clearTimeout(localState.botTimer);
    localState.botTimer = setTimeout(() => {
      if (!localState.game || localState.game.phase === 'GAME_OVER') return;
      const cur = localState.game.players[localState.game.currentPlayerIndex];
      if (!cur?.isBot) return;
      const res = applyAction(localState.game, { type: 'ROLL_DICE', playerId: cur.id }, Math.random, Date.now());
      applyNewGameState(res.state);
    }, 700);
  }

  async function handleRollClick() {
    const g = localState.game;
    if (!g || localState.isAnimating || g.phase !== 'WAITING_FOR_ROLL' || !isMyLocalControl(g)) return;
    if (localState.activeMode === 'online') {
      try {
        await onlineClient.rollDice(g.revision);
      } catch (err) {
        showAlert(err.message);
      }
      return;
    }
    const cur = g.players[g.currentPlayerIndex];
    const res = applyAction(g, { type: 'ROLL_DICE', playerId: cur.id }, Math.random, Date.now());
    applyNewGameState(res.state);
  }

  function openResultModal(g) {
    const ranked = [...g.players].sort((a, b) => (a.rank || 99) - (b.rank || 99));
    const winner =
      ranked.find((p) => p.rankingStatus !== 'FORFEIT' && !p.forfeited && p.rank === 1) ||
      ranked.find((p) => !p.forfeited && p.rankingStatus !== 'FORFEIT');
    const topLadder = [...g.players].sort((a, b) => b.stats.laddersClimbed - a.stats.laddersClimbed)[0];
    const topSnake = [...g.players].sort((a, b) => b.stats.snakesBitten - a.stats.snakesBitten)[0];

    els.resultBadge.textContent = g.boardName;
    els.resultTitle.textContent = winner ? `${winner.name} Menang!` : 'Permainan Selesai';
    els.resultSubtitle.textContent = `Raja Tangga: ${topLadder?.name} (${topLadder?.stats.laddersClimbed}x) · Korban Ular: ${topSnake?.name} (${topSnake?.stats.snakesBitten}x)`;
    els.resultSummary.innerHTML = ranked
      .map((p) => {
        const rankText =
          p.rankingStatus === 'FORFEIT' || p.forfeited
            ? 'Menyerah'
            : p.rank
              ? `Juara #${p.rank}`
              : 'Seri';
        return `<div class="result-rank-row"><strong>${rankText} · ${p.name}</strong><span>Petak ${p.position}/${g.boardSize} · Lempar ${p.stats.rolls}x</span></div>`;
      })
      .join('');
    const isTrn = Boolean(localState.room?.isTournamentRoom);
    if (els.resultRematchBtn) {
      els.resultRematchBtn.hidden = isTrn;
    }
    if (els.resultMenuBtn) {
      els.resultMenuBtn.textContent = isTrn
        ? 'Kembali ke Bagan'
        : localState.activeMode === 'online' && localState.room?.isHost
          ? 'Kembali ke Lobi'
          : 'Menu Utama';
    }
    els.resultModal.hidden = false;
  }

  // --- Wire UI Events ---
  renderPresetCards();
  renderPlayerNameInputs();

  els.backBtn?.addEventListener('click', () => {
    stopTimers();
    setView('hub');
  });
  els.modeTabs.forEach((t) => {
    t.addEventListener('click', () => {
      sound.playWoodClick();
      switchSetupMode(t.dataset.mode);
    });
  });

  els.presetGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-preset]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.boardPreset = btn.dataset.snakesPreset;
    renderPresetCards();
  });

  els.playerCountGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-players]');
    if (!btn) return;
    sound.playWoodClick();
    localState.playerCount = Number(btn.dataset.snakesPlayers) || 2;
    updateGroupSelection(els.playerCountGrid, 'snakes-players', localState.playerCount);
    renderPlayerNameInputs();
  });

  els.finishRuleGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-finish]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.finishRule = btn.dataset.snakesFinish;
    updateGroupSelection(els.finishRuleGrid, 'snakes-finish', localState.config.finishRule);
  });

  els.timerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-timer]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.turnTimerSeconds = Number(btn.dataset.snakesTimer) || 0;
    updateGroupSelection(els.timerGrid, 'snakes-timer', localState.config.turnTimerSeconds);
  });

  els.visGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-vis]');
    if (!btn) return;
    sound.playWoodClick();
    localState.visibility = btn.dataset.snakesVis;
    updateGroupSelection(els.visGrid, 'snakes-vis', localState.visibility);
  });

  els.tripleSixToggle?.addEventListener('change', () => { localState.config.tripleSixPenalty = els.tripleSixToggle.checked; });
  els.mustSixToggle?.addEventListener('change', () => { localState.config.mustRollSixToStart = els.mustSixToggle.checked; });
  els.snakeCancelExtraToggle?.addEventListener('change', () => { localState.config.snakeCancelsExtraTurn = els.snakeCancelExtraToggle.checked; });
  els.kickToggle?.addEventListener('change', () => { localState.config.kickOpponent = els.kickToggle.checked; });
  els.specialToggle?.addEventListener('change', () => { localState.config.specialTilesEnabled = els.specialToggle.checked; });
  els.endFirstToggle?.addEventListener('change', () => { localState.config.endOnFirstWinner = els.endFirstToggle.checked; });
  els.fillBotsToggle?.addEventListener('change', () => { localState.fillWithBots = els.fillBotsToggle.checked; });

  els.localForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    sound.playWoodClick();
    const mode = localState.setupMode === 'local_multi' ? 'local_multi' : 'solo';
    navigateWithTransition('Menyiapkan Papan Ular Tangga...', () => startLocalGame(mode));
  });

  els.createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    sound.playWoodClick();
    try {
      await onlineClient.createRoom({
        hostName: sanitizeName(els.hostName?.value, 'Pemain 1'),
        maxPlayers: localState.playerCount,
        visibility: localState.visibility,
        config: {
          ...localState.config,
          turnTimerSeconds: localState.config.turnTimerSeconds || 15,
          fillWithBots: localState.fillWithBots
        }
      });
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.joinForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = String(els.roomCodeInput?.value || '').trim().toUpperCase();
    const guestName = sanitizeName(els.guestName?.value, 'Pemain 2');
    if (!code) return showAlert('Masukkan kode room Ular Tangga.');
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
    els.reqWaitCard.hidden = true;
  });

  els.copyCodeBtn?.addEventListener('click', () => {
    navigator.clipboard?.writeText(els.lobbyCode.textContent).then(() => showAlert('Kode room Ular Tangga disalin!', 'info', 2200));
  });
  els.copyLinkBtn?.addEventListener('click', () => {
    const link = `${window.location.origin}/?game=${SNAKES_GAME_ID}&room=${els.lobbyCode.textContent}`;
    navigator.clipboard?.writeText(link).then(() => showAlert('Link Ular Tangga disalin!', 'info', 2200));
  });
  els.lobbyLeaveBtn?.addEventListener('click', async () => {
    await onlineClient.leaveRoom();
    setView('snakes_setup');
  });
  function pushLobbyConfigUpdate(patch) {
    if (!localState.room?.isHost) return;
    sound.playWoodClick();
    onlineClient.updateConfig(patch).catch((err) => showAlert(err.message));
  }

  els.lobbyPresetGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-lobby-preset]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ config: { boardPreset: btn.dataset.snakesLobbyPreset } });
  });
  els.lobbyMaxPlayersGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-lobby-max]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ maxPlayers: Number(btn.dataset.snakesLobbyMax) || 2 });
  });
  els.lobbyFinishGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-lobby-finish]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ config: { finishRule: btn.dataset.snakesLobbyFinish } });
  });
  els.lobbyTimerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-lobby-timer]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ config: { turnTimerSeconds: Number(btn.dataset.snakesLobbyTimer) || 0 } });
  });
  els.lobbyVisGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-snakes-lobby-vis]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ visibility: btn.dataset.snakesLobbyVis });
  });

  els.lobbyFillBotsToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { fillWithBots: els.lobbyFillBotsToggle.checked } }));
  els.lobbySpecialToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { specialTilesEnabled: els.lobbySpecialToggle.checked } }));
  els.lobbyKickToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { kickOpponent: els.lobbyKickToggle.checked } }));
  els.lobbyTripleSixToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { tripleSixPenalty: els.lobbyTripleSixToggle.checked } }));
  els.lobbyMustSixToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { mustRollSixToStart: els.lobbyMustSixToggle.checked } }));
  els.lobbySnakeCancelToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { snakeCancelsExtraTurn: els.lobbySnakeCancelToggle.checked } }));
  els.lobbyEndFirstToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { endOnFirstWinner: els.lobbyEndFirstToggle.checked } }));

  els.lobbyStartBtn?.addEventListener('click', async () => {
    try {
      if (localState.room?.isHost) await onlineClient.startGame(localState.room.config || {});
      else await onlineClient.setReady();
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.autoRollToggle?.addEventListener('change', () => {
    localState.autoRoll = els.autoRollToggle.checked;
    if (localState.autoRoll && localState.game && !localState.isAnimating && isMyLocalControl(localState.game)) {
      handleRollClick();
    }
  });
  els.skipAnimBtn?.addEventListener('click', () => board.skipAnimation());
  els.resignBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('snakes'));
  els.rulesBtn?.addEventListener('click', () => openRulesModal('snakes'));
  els.chatBtn?.addEventListener('click', () => ctx.toggleRoomChat?.());
  els.soundBtn?.addEventListener('click', () => ctx.toggleSound?.());
  els.exitBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('snakes_exit'));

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
    setView('snakes_setup');
  });
  els.resultRematchBtn?.addEventListener('click', async () => {
    els.resultModal.hidden = true;
    if (localState.activeMode === 'online') {
      await onlineClient.rematch().catch((e) => showAlert(e.message));
    } else {
      startLocalGame(localState.activeMode);
    }
  });

  return {
    gameId: SNAKES_GAME_ID,
    openSetup(mode = 'solo') {
      switchSetupMode(mode);
      setView('snakes_setup');
    },
    setPaused(paused) {
      board.setPaused(paused);
    },
    isGamePlaying() {
      return localState.game && localState.game.phase !== 'GAME_OVER';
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
      const activeCount = g.players.filter((p) => !p.isFinished && !p.forfeited).length;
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
      const res = applyAction(g, { type: 'FORFEIT', playerId: actor.id }, Math.random, Date.now());
      if (res.state.phase !== 'GAME_OVER') {
        sound.playSurrender?.();
        showCallout(`${actor.name} MENYERAH!`);
      }
      applyNewGameState(res.state);
    },
    async exitToMenu() {
      stopTimers();
      clearLocalSnapshot();
      localState.game = null;
      els.resultModal.hidden = true;
      if (localState.activeMode === 'online') await onlineClient.leaveRoom();
      setView('snakes_setup');
    },
    onlineClient,
    getOnlineRoom() {
      return localState.room;
    },
    prefillJoinCode(code) {
      switchSetupMode('online_join');
      if (els.roomCodeInput) els.roomCodeInput.value = code;
      setView('snakes_setup');
      els.guestName?.focus();
    },
    async cleanup() {
      stopTimers();
      clearLocalSnapshot();
      localState.game = null;
      if (onlineClient.code) await onlineClient.leaveRoom();
    }
  };
}
