import {
  LUDO_GAME_ID,
  createInitialState,
  resolveTurn
} from './domain.js?v=37';
import { chooseLudoBotToken } from './bot.js?v=40';
import { LUDO_THEME_COLORS, LudoCanvasBoard, drawDiceCanvas } from './canvasBoard.js?v=41';
import { LudoOnlineClient } from './onlineClient.js?v=54';
import { renderBoardJoinRequests, renderBoardLobbySeats } from '../shared/boardLobbyUi.js?v=8';
import { renderOnlineLobbyBanner } from '../shared/onlineLobbyBanner.js?v=1';

export function initLudoModule(ctx) {
  const { sound, setView, navigateWithTransition, showAlert, sanitizeName, syncRoomChatUI, openRulesModal } = ctx;

  const rootSetup = document.getElementById('view-ludo-setup');
  const rootLobby = document.getElementById('view-ludo-lobby');
  const rootPlay = document.getElementById('view-ludo-play');
  if (!rootSetup || !rootLobby || !rootPlay) return null;

  const els = {
    backBtn: document.getElementById('ludo-back-hub-btn'),
    modeTabs: Array.from(rootSetup.querySelectorAll('.mode-tab')),
    setupGrid: document.getElementById('ludo-setup-grid'),
    localForm: document.getElementById('ludo-local-form'),
    localTitle: document.getElementById('ludo-local-title'),
    localDesc: document.getElementById('ludo-local-desc'),
    playerCountGrid: document.getElementById('ludo-player-count-grid'),
    p1Name: document.getElementById('ludo-p1-name'),
    p2Wrap: document.getElementById('ludo-p2-wrap'),
    p2Name: document.getElementById('ludo-p2-name'),
    p3Wrap: document.getElementById('ludo-p3-wrap'),
    p3Name: document.getElementById('ludo-p3-name'),
    p4Wrap: document.getElementById('ludo-p4-wrap'),
    p4Name: document.getElementById('ludo-p4-name'),
    botDiffWrap: document.getElementById('ludo-bot-diff-wrap'),
    botDiffGrid: document.getElementById('ludo-bot-diff-grid'),
    diagPairWrap: document.getElementById('ludo-diag-pair-wrap'),
    diagPairGrid: document.getElementById('ludo-diag-pair-grid'),
    quickModeToggle: document.getElementById('ludo-quick-toggle'),
    wajibMakanToggle: document.getElementById('ludo-wajib-makan-toggle'),
    safeStackToggle: document.getElementById('ludo-safe-stack-toggle'),
    tripleSixToggle: document.getElementById('ludo-triple-six-toggle'),
    endFirstToggle: document.getElementById('ludo-end-first-toggle'),
    timerGrid: document.getElementById('ludo-timer-grid'),

    onlineCreateWrap: document.getElementById('ludo-online-create-wrap'),
    createForm: document.getElementById('ludo-create-form'),
    hostName: document.getElementById('ludo-host-name'),
    visGrid: document.getElementById('ludo-visibility-grid'),
    fillBotsToggle: document.getElementById('ludo-fill-bots-toggle'),
    switchJoinBtn: document.getElementById('ludo-switch-join-btn'),

    joinStage: document.getElementById('ludo-join-stage'),
    joinForm: document.getElementById('ludo-join-form'),
    guestName: document.getElementById('ludo-guest-name'),
    roomCodeInput: document.getElementById('ludo-room-code-input'),
    switchCreateBtn: document.getElementById('ludo-switch-create-btn'),

    browseStage: document.getElementById('ludo-browse-stage'),
    browseRefreshBtn: document.getElementById('ludo-browse-refresh-btn'),
    browseGuestName: document.getElementById('ludo-browse-guest-name'),
    browseList: document.getElementById('ludo-server-list'),
    reqWaitCard: document.getElementById('ludo-request-wait-card'),
    reqWaitDetail: document.getElementById('ludo-request-wait-detail'),
    reqCancelBtn: document.getElementById('ludo-request-cancel-btn'),

    // Lobby
    lobbyCode: document.getElementById('ludo-lobby-code'),
    copyCodeBtn: document.getElementById('ludo-copy-code-btn'),
    copyLinkBtn: document.getElementById('ludo-copy-link-btn'),
    lobbyPlayersGrid: document.getElementById('ludo-lobby-players'),
    lobbyRequestsWrap: document.getElementById('ludo-lobby-requests-wrap'),
    lobbyRequestsList: document.getElementById('ludo-lobby-requests-list'),
    lobbyRulesSummary: document.getElementById('ludo-lobby-rules-summary'),
    lobbyMaxPlayersGrid: document.getElementById('ludo-lobby-max-players-grid'),
    lobbyDiagWrap: document.getElementById('ludo-lobby-diag-wrap'),
    lobbyDiagGrid: document.getElementById('ludo-lobby-diag-grid'),
    lobbyBotDiffGrid: document.getElementById('ludo-lobby-bot-diff-grid'),
    lobbyTimerGrid: document.getElementById('ludo-lobby-timer-grid'),
    lobbyVisGrid: document.getElementById('ludo-lobby-visibility-grid'),
    lobbyFillBotsToggle: document.getElementById('ludo-lobby-fill-bots-toggle'),
    lobbyQuickToggle: document.getElementById('ludo-lobby-quick-toggle'),
    lobbyWajibMakanToggle: document.getElementById('ludo-lobby-wajib-makan-toggle'),
    lobbySafeStackToggle: document.getElementById('ludo-lobby-safe-stack-toggle'),
    lobbyTripleSixToggle: document.getElementById('ludo-lobby-triple-six-toggle'),
    lobbyEndFirstToggle: document.getElementById('ludo-lobby-end-first-toggle'),
    lobbyLeaveBtn: document.getElementById('ludo-lobby-leave-btn'),
    lobbyWaitNote: document.getElementById('ludo-lobby-wait-note'),
    lobbyStartBtn: document.getElementById('ludo-lobby-start-btn'),

    // Play
    canvas: document.getElementById('ludo-canvas'),
    podsLeft: document.getElementById('ludo-pods-left'),
    podsRight: document.getElementById('ludo-pods-right'),
    callout: document.getElementById('ludo-table-callout'),
    calloutText: document.getElementById('ludo-table-callout-text'),
    connBadge: document.getElementById('ludo-conn-badge'),
    rulesBtn: document.getElementById('ludo-play-rules-btn'),
    chatBtn: document.getElementById('ludo-play-chat-btn'),
    soundBtn: document.getElementById('ludo-play-sound-btn'),
    exitBtn: document.getElementById('ludo-play-exit-btn'),

    // Result Modal
    resultModal: document.getElementById('ludo-result-modal'),
    resultBadge: document.getElementById('ludo-result-badge'),
    resultTitle: document.getElementById('ludo-result-title'),
    resultSubtitle: document.getElementById('ludo-result-subtitle'),
    resultSummary: document.getElementById('ludo-result-summary'),
    resultMenuBtn: document.getElementById('ludo-result-menu-btn'),
    resultRematchBtn: document.getElementById('ludo-result-rematch-btn')
  };

  const localState = {
    setupMode: 'solo',
    activeMode: 'solo',
    playerCount: 4,
    visibility: 'public',
    fillWithBots: false,
    config: {
      quickMode: false,
      wajibMakan: false,
      safeSameColorStack: true,
      tripleSixPenalty: true,
      endOnFirstWinner: false,
      turnTimerSeconds: 0,
      botDifficulty: 'MEDIUM',
      diagonalPair: 'RED_YELLOW'
    },
    game: null,
    room: null,
    isAnimating: false,
    diceRolling: false,
    botTimer: null,
    diceRaf: null,
    reqPollTimer: null,
    pendingJoinReq: null,
    lastResolutionRevision: -1,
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
      return document.querySelector(`#view-ludo-play canvas[data-pod-dice="${playerId}"]`);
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
    localState.diceRolling = true;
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
        localState.diceRolling = false;
        diceBtn?.classList.remove('is-rolling');
        targetCanvas?.closest('.pod-dice-btn')?.classList.remove('is-rolling');
        if (dctx) drawDiceCanvas(dctx, size, finalValue);
        sound.playDiceLand(finalValue);
        onDone?.();
      }
    };
    localState.diceRaf = requestAnimationFrame(frame);
  }

  const board = new LudoCanvasBoard(els.canvas, {
    isReducedMotion: () => sound.isReducedMotionPreferred(),
    isGameplayMotionDisabled: () => (sound.isGameplayMotionDisabled ? sound.isGameplayMotionDisabled() : false),
    onTokenSelect: (tokenId) => handleTokenClick(tokenId)
  });

  const onlineClient = new LudoOnlineClient({
    onConnectionChange: (status) => {
      sound.syncConnectionState?.('ludo', status);
      if (!els.connBadge) return;
      const map = { connected: 'Live Tersambung', connecting: 'Menyambung...', reconnecting: 'Menyambung ulang...', idle: '' };
      els.connBadge.textContent = map[status] || '';
      els.connBadge.hidden = !map[status];
    },
    onError: (msg) => showAlert(msg),
    onKicked: (payload) => {
      stopTimers();
      setView('ludo_setup');
      showAlert(payload?.message || 'Anda dikeluarkan dari room.');
    },
    onChat: (msg) => ctx.onIncomingRoomChat?.('Ludo Kayu', onlineClient.code, msg),
    onVoice: (payload) => ctx.onIncomingRoomVoice?.(payload),
    onEmote: (payload) => ctx.onIncomingRoomEmote?.(payload, 'ludo-kayu'),
    onRoomState: (room) => {
      clearLocalSnapshot();
      localState.room = room;
      syncRoomChatUI();
      if (room.status === 'lobby') {
        const wasInPlay = Boolean(localState.game);
        stopTimers();
        localState.game = null;
        localState.lastResolutionRevision = -1;
        if (els.resultModal) els.resultModal.hidden = true;
        renderOnlineLobby(room);
        setView('ludo_lobby');
        if (wasInPlay) {
          showAlert('Host mengembalikan semua pemain ke lobi room.', 'info', 3200);
        }
        return;
      }
      if (room.game) {
        localState.activeMode = 'online';
        setView('ludo_play');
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
    localState.isAnimating = false;
    localState.diceRolling = false;
    localState.pendingGameQueue = [];
  }

  function updateGroupSelection(container, attr, value) {
    if (!container) return;
    container.querySelectorAll(`[data-${attr}]`).forEach((btn) => {
      const match = btn.getAttribute(`data-${attr}`) === String(value);
      btn.classList.toggle('is-selected', match);
      btn.setAttribute('aria-pressed', String(match));
    });
  }

  function syncPlayerInputs() {
    const isSoloOrLocal = localState.setupMode === 'solo' || localState.setupMode === 'local_multi';
    const isSolo = localState.setupMode === 'solo';
    const count = localState.playerCount;
    if (els.p2Wrap) els.p2Wrap.hidden = !isSoloOrLocal || isSolo;
    if (els.p3Wrap) els.p3Wrap.hidden = !isSoloOrLocal || isSolo || count < 3;
    if (els.p4Wrap) els.p4Wrap.hidden = !isSoloOrLocal || isSolo || count < 4;
    if (els.diagPairWrap) els.diagPairWrap.hidden = count !== 2;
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
    els.botDiffWrap.hidden = mode !== 'solo';

    if (isLocal) {
      els.localTitle.textContent = mode === 'solo' ? 'Main Solo vs Bot Ludo' : 'Main Ludo 1 Layar';
      els.localDesc.textContent =
        mode === 'solo'
          ? 'Pilih jumlah kursi (2-4) untuk bertanding melawan Bot pintar.'
          : 'Bergiliran melempar dadu bersama teman di satu layar.';
    }
    syncPlayerInputs();
    if (isBrowse) refreshServerBrowser();
  }

  async function refreshServerBrowser() {
    if (!els.browseList) return;
    els.browseList.innerHTML = '<div class="server-list-state">Memuat daftar server aktif Ludo Kayu...</div>';
    try {
      const rooms = await onlineClient.listRooms();
      if (rooms.length === 0) {
        els.browseList.innerHTML = '<div class="server-list-state">Belum ada server Ludo aktif saat ini. Buat room baru sekarang!</div>';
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
        meta.textContent = `Kursi: ${r.playerCount}/${r.maxPlayers} · Ludo Kayu`;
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
    renderOnlineLobbyBanner(document.getElementById('view-ludo-lobby'), room, { gameId: 'ludo-kayu' });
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
      countEl: document.getElementById('ludo-lobby-requests-count'),
      isHost,
      requests: room.joinRequests,
      onRespond: (reqId, accept) => onlineClient.respondJoinRequest(reqId, accept).catch((e) => showAlert(e.message))
    });

    const cfg = room.config || {};
    if (els.lobbyRulesSummary) {
      const tags = [
        cfg.quickMode ? 'Mode Cepat (2 Pion)' : 'Klasik (4 Pion)',
        cfg.wajibMakan ? 'Wajib Makan Aktif' : 'Bebas Masuk Rumah',
        cfg.safeSameColorStack !== false ? 'Tumpuk Aman' : 'Bisa Makan Tumpukan',
        cfg.tripleSixPenalty !== false ? 'Penalti Triple-6' : 'Tanpa Penalti 6'
      ];
      els.lobbyRulesSummary.textContent = tags.join(' · ');
    }

    const maxPlayers = Number(room.maxPlayers || 4);
    updateGroupSelection(els.lobbyMaxPlayersGrid, 'ludo-lobby-max', maxPlayers);
    els.lobbyMaxPlayersGrid?.querySelectorAll('button').forEach((b) => {
      const val = Number(b.dataset.ludoLobbyMax) || 2;
      b.disabled = !isHost || val < room.players.length;
    });
    if (els.lobbyDiagWrap) els.lobbyDiagWrap.hidden = maxPlayers !== 2;
    updateGroupSelection(els.lobbyDiagGrid, 'ludo-lobby-diag', cfg.diagonalPair || 'RED_YELLOW');
    els.lobbyDiagGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    updateGroupSelection(els.lobbyBotDiffGrid, 'ludo-lobby-diff', cfg.botDifficulty || 'MEDIUM');
    els.lobbyBotDiffGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    updateGroupSelection(els.lobbyTimerGrid, 'ludo-lobby-timer', cfg.turnTimerSeconds ?? 0);
    els.lobbyTimerGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    updateGroupSelection(els.lobbyVisGrid, 'ludo-lobby-vis', room.visibility || 'public');
    els.lobbyVisGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });

    const syncLobbyToggle = (inputEl, checked) => {
      if (!inputEl) return;
      inputEl.checked = Boolean(checked);
      inputEl.disabled = !isHost;
    };
    syncLobbyToggle(els.lobbyFillBotsToggle, cfg.fillWithBots);
    syncLobbyToggle(els.lobbyQuickToggle, cfg.quickMode);
    syncLobbyToggle(els.lobbyWajibMakanToggle, cfg.wajibMakan);
    syncLobbyToggle(els.lobbySafeStackToggle, cfg.safeSameColorStack !== false);
    syncLobbyToggle(els.lobbyTripleSixToggle, cfg.tripleSixPenalty !== false);
    syncLobbyToggle(els.lobbyEndFirstToggle, cfg.endOnFirstWinner);

    if (isHost) {
      const canStart =
        (room.config?.fillWithBots || room.players.length >= 2) &&
        room.players.every((p) => p.id === room.hostPlayerId || p.ready);
      els.lobbyStartBtn.textContent = 'Mulai Ludo';
      els.lobbyStartBtn.disabled = !canStart;
      els.lobbyWaitNote.textContent = canStart ? 'Semua pemain siap!' : 'Menunggu pemain lain menekan Siap.';
    } else {
      const me = room.players.find((p) => p.id === onlineClient.playerId);
      els.lobbyStartBtn.textContent = me?.ready ? 'Batal Siap' : 'Saya Siap';
      els.lobbyStartBtn.disabled = false;
      els.lobbyWaitNote.textContent = 'Menunggu Host memulai permainan...';
    }
  }

  const LUDO_LOCAL_SNAPSHOT_KEY = 'ludo-kayu-local-snapshot';

  function clearLocalSnapshot() {
    try {
      sessionStorage.removeItem(LUDO_LOCAL_SNAPSHOT_KEY);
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
        LUDO_LOCAL_SNAPSHOT_KEY,
        JSON.stringify({
          v: 1,
          activeMode: localState.activeMode,
          playerCount: localState.playerCount,
          config: localState.config,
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
      const raw = sessionStorage.getItem(LUDO_LOCAL_SNAPSHOT_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed?.game || parsed.game.phase === 'GAME_OVER' || !Array.isArray(parsed.game.players)) {
        clearLocalSnapshot();
        return false;
      }
      stopTimers();
      localState.activeMode = parsed.activeMode === 'local_multi' ? 'local_multi' : 'solo';
      localState.room = null;
      localState.playerCount = Number(parsed.playerCount) || parsed.game.players.length || 4;
      if (parsed.config && typeof parsed.config === 'object') {
        localState.config = { ...localState.config, ...parsed.config };
      }
      localState.lastDiceByPlayer = parsed.lastDiceByPlayer && typeof parsed.lastDiceByPlayer === 'object' ? parsed.lastDiceByPlayer : {};
      localState.lastResolutionRevision = parsed.game.revision;
      localState.game = parsed.game;
      setView('ludo_play');
      renderPlayHud(parsed.game);
      if (
        parsed.game.phase === 'SELECTING_TOKEN' &&
        isMyLocalControl(parsed.game) &&
        parsed.game.validTokenIds?.length === 1
      ) {
        clearTimeout(localState.botTimer);
        localState.botTimer = setTimeout(() => {
          handleTokenClick(parsed.game.validTokenIds[0]);
        }, 320);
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
    localState.lastResolutionRevision = -1;

    const count = localState.playerCount;
    const names = [
      sanitizeName(els.p1Name?.value, 'Pemain 1'),
      sanitizeName(els.p2Name?.value, 'Pemain 2'),
      sanitizeName(els.p3Name?.value, 'Pemain 3'),
      sanitizeName(els.p4Name?.value, 'Pemain 4')
    ];

    const players = [];
    for (let i = 0; i < count; i += 1) {
      const isBot = mode === 'solo' && i > 0;
      players.push({
        id: `ludo_p${i}`,
        name: isBot ? `Bot ${i}` : names[i],
        isBot
      });
    }

    localState.game = createInitialState(players, localState.config);
    localState.lastDiceByPlayer = {};
    setView('ludo_play');
    applyNewGameState(localState.game);
  }

  function isMyLocalControl(g) {
    if (!g || g.phase === 'GAME_OVER') return false;
    const active = g.players[g.currentPlayerIndex];
    if (!active || active.isBot) return false;
    if (localState.activeMode === 'online') {
      return active.id === onlineClient.playerId;
    }
    return true;
  }

  function applyNewGameState(nextGame) {
    if (localState.isAnimating && nextGame) {
      if (nextGame.revision === localState.lastResolutionRevision) {
        return;
      }
      const sameMatch = !localState.game?.matchId || !nextGame.matchId || nextGame.matchId === localState.game.matchId;
      if (sameMatch && nextGame.revision > localState.lastResolutionRevision && nextGame.revision > 0) {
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

    const prevRev = localState.lastResolutionRevision;
    localState.game = nextGame;
    if (localState.activeMode !== 'online') {
      if (nextGame.phase === 'GAME_OVER') clearLocalSnapshot();
      else persistLocalSnapshot();
    }
    const res = nextGame.lastResolution;
    const isFreshEvent = nextGame.revision !== prevRev && res;
    localState.lastResolutionRevision = nextGame.revision;

    // Ignore duplicate SSE/HTTP snapshots of the exact same revision while
    // dice roll or token hop animation is playing so animations are never wiped mid-flight.
    if (!isFreshEvent && localState.isAnimating && nextGame.revision === prevRev) {
      return;
    }

    if (isFreshEvent) {
      clearTimeout(localState.botTimer);
      localState.botTimer = null;
      if (localState.diceRaf) {
        cancelAnimationFrame(localState.diceRaf);
        localState.diceRaf = null;
        localState.diceRolling = false;
      }
      board.animatingMove = null;
    }

    const afterVisuals = () => {
      localState.isAnimating = false;
      renderPlayHud(nextGame);

      if (localState.pendingGameQueue.length > 0) {
        const queued = localState.pendingGameQueue.shift();
        applyNewGameState(queued);
        return;
      }

      if (nextGame.phase === 'GAME_OVER') {
        sound.playTokenFinish();
        openResultModal(nextGame);
        return;
      }

      // UX auto-move when local human has only 1 valid token
      if (
        nextGame.phase === 'SELECTING_TOKEN' &&
        isMyLocalControl(nextGame) &&
        nextGame.validTokenIds.length === 1
      ) {
        clearTimeout(localState.botTimer);
        localState.botTimer = setTimeout(() => {
          handleTokenClick(nextGame.validTokenIds[0]);
        }, 320);
        return;
      }

      maybeScheduleBotTurn(nextGame);
    };

    if (isFreshEvent && res.type === 'DICE_ROLLED') {
      localState.isAnimating = true;
      renderPlayHud(nextGame);
      playDiceRollAnim(res.diceValue, afterVisuals, res.playerId);
      return;
    }

    if (isFreshEvent && (res.type === 'TRIPLE_SIX_FORFEIT' || res.type === 'NO_VALID_MOVE')) {
      localState.isAnimating = true;
      renderPlayHud(nextGame);
      playDiceRollAnim(res.diceValue, () => {
        if (res.type === 'TRIPLE_SIX_FORFEIT') {
          sound.playTripleSix();
          showCallout('TRIPLE 6 HANGUS!');
        } else {
          showCallout('TIDAK ADA LANGKAH');
        }
        afterVisuals();
      }, res.playerId);
      return;
    }

    if (isFreshEvent && res.type === 'TOKEN_MOVED') {
      localState.isAnimating = true;
      const mover = nextGame.players.find((p) => p.id === res.playerId);
      board.setState(nextGame, { canSelect: false });
      if (res.fromProgress === -1) sound.playTokenExitBase();
      if (mover) {
        board.playStepAnimation(
          {
            player: mover,
            tokenId: res.tokenId,
            fromProgress: res.fromProgress,
            stepPath: res.stepPath,
            capturedTokens: res.capturedTokens
          },
          () => {
            if (res.didCapture) {
              sound.playTokenCapture();
              showCallout('MAKAN PION!');
            } else if (res.reachedFinish) {
              sound.playTokenFinish();
              showCallout('PION FINISH!');
            }
            afterVisuals();
          }
        );
        // Step sound ticks
        const skipMotion = sound.isGameplayMotionDisabled ? sound.isGameplayMotionDisabled() : false;
        if (!skipMotion && board.animatingMove) {
          board.animatingMove.onStepTick = (idx) => sound.playTokenHop(idx);
        }
        return;
      }
    }

    afterVisuals();
  }

  function createLudoPodNode(p, g, activeId, canRollNow, { mirrored = false, alignBottom = false } = {}) {
    const tTheme = LUDO_THEME_COLORS[p.color] || LUDO_THEME_COLORS.RED;
    const done = p.tokens.filter((t) => t.stepProgress === 56).length;
    const isActive = p.id === activeId && g.phase !== 'GAME_OVER';
    const rollable = isActive && canRollNow;

    const pod = document.createElement('div');
    pod.className = 'player-dice-pod';
    if (mirrored) pod.classList.add('is-mirrored');
    if (alignBottom) pod.classList.add('is-align-bottom');
    if (isActive) pod.classList.add('is-active');
    if (p.isFinished) pod.classList.add('is-finished');
    pod.style.setProperty('--pod-color', tTheme.fill);

    const avatar = document.createElement('div');
    avatar.className = 'pod-avatar';
    avatar.textContent = p.isBot ? '🤖' : (p.name || 'P').slice(0, 1).toUpperCase();
    if (p.rank) {
      const rankBadge = document.createElement('span');
      rankBadge.className = 'pod-badge-mini';
      rankBadge.textContent = `#${p.rank}`;
      avatar.appendChild(rankBadge);
    }

    const info = document.createElement('div');
    info.className = 'pod-info';
    const nameEl = document.createElement('strong');
    nameEl.textContent = p.name;
    const statEl = document.createElement('span');
    statEl.textContent = `Finish ${done}/${p.tokens.length}`;
    info.append(nameEl, statEl);

    const diceBtn = document.createElement('button');
    diceBtn.type = 'button';
    diceBtn.className = `pod-dice-btn ${rollable ? 'is-rollable' : ''}`;
    diceBtn.disabled = !rollable;
    diceBtn.setAttribute('aria-label', rollable ? `Lempar dadu untuk ${p.name}` : `Dadu ${p.name}`);

    const dCanvas = document.createElement('canvas');
    dCanvas.width = 52;
    dCanvas.height = 52;
    dCanvas.dataset.podDice = p.id;
    const faceVal = (isActive && g.diceValue) ? g.diceValue : (localState.lastDiceByPlayer[p.id] || 1);
    drawDiceCanvas(dCanvas.getContext('2d'), dCanvas.width, faceVal);
    diceBtn.appendChild(dCanvas);

    if (rollable) {
      diceBtn.addEventListener('click', handleRollClick);
    }

    pod.append(avatar, info, diceBtn);
    return pod;
  }

  function renderPlayHud(g) {
    const canSelect = !localState.isAnimating && isMyLocalControl(g) && g.phase === 'SELECTING_TOKEN';
    board.setState(g, { canSelect });

    const active = g.players[g.currentPlayerIndex];

    const canRollNow = !localState.isAnimating && g.phase === 'WAITING_FOR_ROLL' && isMyLocalControl(g);
    if (localState.activeMode === 'online') {
      sound.syncTurnState?.(`ludo:${onlineClient.code || 'room'}`, isMyLocalControl(g) && g.phase !== 'GAME_OVER');
    }
    if (els.podsLeft && els.podsRight) {
      els.podsLeft.innerHTML = '';
      els.podsRight.innerHTML = '';

      const byColor = new Map(g.players.map((p) => [p.color, p]));
      const red = byColor.get('RED');
      const green = byColor.get('GREEN');
      const blue = byColor.get('BLUE');
      const yellow = byColor.get('YELLOW');

      if (red) els.podsLeft.appendChild(createLudoPodNode(red, g, active?.id, canRollNow, { mirrored: false }));
      if (blue) {
        els.podsLeft.appendChild(
          createLudoPodNode(blue, g, active?.id, canRollNow, { mirrored: false, alignBottom: !red })
        );
      }
      if (green) els.podsRight.appendChild(createLudoPodNode(green, g, active?.id, canRollNow, { mirrored: true }));
      if (yellow) {
        els.podsRight.appendChild(
          createLudoPodNode(yellow, g, active?.id, canRollNow, { mirrored: true, alignBottom: !green })
        );
      }
    }

    if (els.chatBtn) els.chatBtn.hidden = true;
  }

  function maybeScheduleBotTurn(g) {
    if (localState.activeMode === 'online') return;
    if (!g || g.phase === 'GAME_OVER') return;
    const active = g.players[g.currentPlayerIndex];
    if (!active || !active.isBot) return;

    clearTimeout(localState.botTimer);
    localState.botTimer = setTimeout(() => {
      if (!localState.game || localState.game.phase === 'GAME_OVER') return;
      const cur = localState.game.players[localState.game.currentPlayerIndex];
      if (!cur?.isBot) return;
      if (localState.game.phase === 'WAITING_FOR_ROLL') {
        const res = resolveTurn(localState.game, { type: 'ROLL_DICE', playerId: cur.id }, Math.random, Date.now());
        applyNewGameState(res.state);
      } else if (localState.game.phase === 'SELECTING_TOKEN') {
        const tokId = chooseLudoBotToken(localState.game, localState.config.botDifficulty);
        if (tokId) {
          const res = resolveTurn(localState.game, { type: 'MOVE_TOKEN', playerId: cur.id, tokenId: tokId }, Math.random, Date.now());
          applyNewGameState(res.state);
        }
      }
    }, 520);
  }

  async function handleRollClick() {
    const g = localState.game;
    if (!g || localState.isAnimating || g.phase !== 'WAITING_FOR_ROLL' || !isMyLocalControl(g)) return;
    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    if (localState.activeMode === 'online') {
      try {
        await onlineClient.rollDice(g.revision);
      } catch (err) {
        showAlert(err.message);
      }
      return;
    }
    const cur = g.players[g.currentPlayerIndex];
    const res = resolveTurn(g, { type: 'ROLL_DICE', playerId: cur.id }, Math.random, Date.now());
    applyNewGameState(res.state);
  }

  async function handleTokenClick(tokenId) {
    const g = localState.game;
    if (!g || localState.isAnimating || g.phase !== 'SELECTING_TOKEN' || !isMyLocalControl(g)) return;
    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    if (localState.activeMode === 'online') {
      try {
        await onlineClient.moveToken(tokenId, g.revision);
      } catch (err) {
        showAlert(err.message);
      }
      return;
    }
    const cur = g.players[g.currentPlayerIndex];
    const res = resolveTurn(g, { type: 'MOVE_TOKEN', playerId: cur.id, tokenId }, Math.random, Date.now());
    applyNewGameState(res.state);
  }

  function openResultModal(g) {
    const ranked = [...g.players].sort((a, b) => (a.rank || 99) - (b.rank || 99));
    const winner = ranked[0];
    els.resultBadge.textContent = localState.activeMode === 'online' ? 'Online Room' : 'Ludo Kayu';
    els.resultTitle.textContent = winner ? `${winner.name} Juara 1!` : 'Ludo Selesai';
    els.resultSubtitle.textContent = 'Klasemen akhir & statistik pertandingan';
    els.resultSummary.innerHTML = ranked
      .map((p) => {
        const rankText = p.rank ? `Juara #${p.rank}` : p.rankingStatus === 'FORFEIT' ? 'Menyerah' : 'Seri';
        return `<div class="result-rank-row"><strong>${rankText} · ${p.name}</strong><span>Makan: ${p.captures} · Angka 6: ${p.sixesRolled}</span></div>`;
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
  els.backBtn?.addEventListener('click', () => {
    stopTimers();
    setView('hub');
  });
  els.modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      sound.playWoodClick();
      switchSetupMode(tab.dataset.mode);
    });
  });

  els.playerCountGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-players]');
    if (!btn) return;
    sound.playWoodClick();
    localState.playerCount = Number(btn.dataset.ludoPlayers) || 4;
    updateGroupSelection(els.playerCountGrid, 'ludo-players', localState.playerCount);
    syncPlayerInputs();
  });

  els.botDiffGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-diff]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.botDifficulty = btn.dataset.ludoDiff;
    updateGroupSelection(els.botDiffGrid, 'ludo-diff', localState.config.botDifficulty);
  });

  els.diagPairGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-diag]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.diagonalPair = btn.dataset.ludoDiag;
    updateGroupSelection(els.diagPairGrid, 'ludo-diag', localState.config.diagonalPair);
  });

  els.timerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-timer]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.turnTimerSeconds = Number(btn.dataset.ludoTimer) || 0;
    updateGroupSelection(els.timerGrid, 'ludo-timer', localState.config.turnTimerSeconds);
  });

  els.visGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-vis]');
    if (!btn) return;
    sound.playWoodClick();
    localState.visibility = btn.dataset.ludoVis;
    updateGroupSelection(els.visGrid, 'ludo-vis', localState.visibility);
  });

  els.quickModeToggle?.addEventListener('change', () => {
    localState.config.quickMode = els.quickModeToggle.checked;
  });
  els.wajibMakanToggle?.addEventListener('change', () => {
    localState.config.wajibMakan = els.wajibMakanToggle.checked;
  });
  els.safeStackToggle?.addEventListener('change', () => {
    localState.config.safeSameColorStack = els.safeStackToggle.checked;
  });
  els.tripleSixToggle?.addEventListener('change', () => {
    localState.config.tripleSixPenalty = els.tripleSixToggle.checked;
  });
  els.endFirstToggle?.addEventListener('change', () => {
    localState.config.endOnFirstWinner = els.endFirstToggle.checked;
  });
  els.fillBotsToggle?.addEventListener('change', () => {
    localState.fillWithBots = els.fillBotsToggle.checked;
  });

  els.localForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    sound.playWoodClick();
    const mode = localState.setupMode === 'local_multi' ? 'local_multi' : 'solo';
    navigateWithTransition('Menyiapkan Papan Ludo Kayu...', () => startLocalGame(mode));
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
    if (!code) return showAlert('Masukkan kode room Ludo.');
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
    navigator.clipboard?.writeText(els.lobbyCode.textContent).then(() => showAlert('Kode room Ludo disalin!', 'info', 2200));
  });
  els.copyLinkBtn?.addEventListener('click', () => {
    const link = `${window.location.origin}/?game=${LUDO_GAME_ID}&room=${els.lobbyCode.textContent}`;
    navigator.clipboard?.writeText(link).then(() => showAlert('Link Ludo disalin!', 'info', 2200));
  });
  function pushLobbyConfigUpdate(patch) {
    if (!localState.room?.isHost) return;
    sound.playWoodClick();
    onlineClient.updateConfig(patch).catch((err) => showAlert(err.message));
  }

  els.lobbyMaxPlayersGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-lobby-max]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ maxPlayers: Number(btn.dataset.ludoLobbyMax) || 2 });
  });
  els.lobbyDiagGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-lobby-diag]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ config: { diagonalPair: btn.dataset.ludoLobbyDiag } });
  });
  els.lobbyBotDiffGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-lobby-diff]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ config: { botDifficulty: btn.dataset.ludoLobbyDiff } });
  });
  els.lobbyTimerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-lobby-timer]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ config: { turnTimerSeconds: Number(btn.dataset.ludoLobbyTimer) || 0 } });
  });
  els.lobbyVisGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ludo-lobby-vis]');
    if (!btn || btn.disabled) return;
    pushLobbyConfigUpdate({ visibility: btn.dataset.ludoLobbyVis });
  });

  els.lobbyFillBotsToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { fillWithBots: els.lobbyFillBotsToggle.checked } }));
  els.lobbyQuickToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { quickMode: els.lobbyQuickToggle.checked } }));
  els.lobbyWajibMakanToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { wajibMakan: els.lobbyWajibMakanToggle.checked } }));
  els.lobbySafeStackToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { safeSameColorStack: els.lobbySafeStackToggle.checked } }));
  els.lobbyTripleSixToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { tripleSixPenalty: els.lobbyTripleSixToggle.checked } }));
  els.lobbyEndFirstToggle?.addEventListener('change', () => pushLobbyConfigUpdate({ config: { endOnFirstWinner: els.lobbyEndFirstToggle.checked } }));

  els.lobbyLeaveBtn?.addEventListener('click', async () => {
    await onlineClient.leaveRoom();
    setView('ludo_setup');
  });
  els.lobbyStartBtn?.addEventListener('click', async () => {
    try {
      if (localState.room?.isHost) await onlineClient.startGame(localState.room.config || {});
      else await onlineClient.setReady();
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.rulesBtn?.addEventListener('click', () => openRulesModal('ludo'));
  els.chatBtn?.addEventListener('click', () => ctx.toggleRoomChat?.());
  els.soundBtn?.addEventListener('click', () => ctx.toggleSound?.());
  els.exitBtn?.addEventListener('click', () => ctx.openSurrenderModal?.('ludo_exit'));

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
    setView('ludo_setup');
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
    gameId: LUDO_GAME_ID,
    openSetup(mode = 'solo') {
      switchSetupMode(mode);
      setView('ludo_setup');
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
    async exitToMenu() {
      stopTimers();
      clearLocalSnapshot();
      localState.game = null;
      els.resultModal.hidden = true;
      if (localState.activeMode === 'online') await onlineClient.leaveRoom();
      setView('ludo_setup');
    },
    onlineClient,
    getOnlineRoom() {
      return localState.room;
    },
    prefillJoinCode(code) {
      switchSetupMode('online_join');
      if (els.roomCodeInput) els.roomCodeInput.value = code;
      setView('ludo_setup');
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
