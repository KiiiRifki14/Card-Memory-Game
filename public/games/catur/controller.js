import {
  CATUR_GAME_ID,
  TIME_PRESETS,
  applyAction,
  applyTimeout,
  canClaimFiftyMove,
  canClaimThreefold,
  createInitialState,
  generateLegalMoves,
  posToSquare,
  settleClock,
  undoMove
} from './domain.js?v=40';
import { chooseChessBotMove } from './bot.js?v=43';
import { analyzeChessMatch } from './analyzer.js?v=4';
import { ChessCanvasBoard } from './canvasBoard.js?v=43';
import { createPremove, generatePremoveCandidates, resolvePremove } from './premove.js?v=1';
import { CaturOnlineClient } from './onlineClient.js?v=55';
import { renderBoardJoinRequests, renderBoardLobbySeats } from '../shared/boardLobbyUi.js?v=8';
import { renderOnlineLobbyBanner } from '../shared/onlineLobbyBanner.js?v=1';

const RESULT_LABELS = {
  CHECKMATE: 'Skakmat!',
  STALEMATE: 'Remis (Pat / Stalemate)',
  DEAD_POSITION: 'Remis (Posisi Mati FIDE)',
  FIVEFOLD_REPETITION: 'Remis Otomatis (Pengulangan 5 Kali)',
  SEVENTY_FIVE_MOVE: 'Remis Otomatis (Aturan 75 Langkah)',
  THREEFOLD_CLAIM: 'Remis (Klaim Pengulangan 3 Kali)',
  THREEFOLD_REPETITION: 'Remis (Pengulangan 3 Kali)',
  FIFTY_MOVE_CLAIM: 'Remis (Klaim Aturan 50 Langkah)',
  FIFTY_MOVE_RULE: 'Remis (Aturan 50 Langkah)',
  ARMAGEDDON_DRAW_BLACK_WIN: 'Remis Armageddon, Hitam Menang',
  DRAW_AGREEMENT: 'Remis (Kesepakatan Bersama)',
  TIMEOUT: 'Waktu Habis!',
  TIMEOUT_DEAD_POSITION: 'Remis (Waktu Habis vs Posisi Mati)',
  RESIGNATION: 'Menyerah',
  ABANDONMENT: 'Lawan Terputus (Walkover)'
};

const PIECE_UNICODE = {
  w: { p: '♙', n: '♘', b: '♗', r: '♖', q: '♕', k: '♔' },
  b: { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' }
};

const PIECE_MAT = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function formatClockMs(ms) {
  const safe = Math.max(0, Math.floor(ms));
  const totalSec = Math.ceil(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (safe < 10_000 && safe > 0) {
    const tenths = Math.floor((safe % 1000) / 100);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function setPremovePreference(enabled) {
  try { localStorage.setItem('catur-premove', String(enabled)); } catch { /* Storage can be unavailable */ }
}

function readPremovePreference() {
  try { return localStorage.getItem('catur-premove') === 'true'; } catch { return false; }
}

export function initCaturModule(ctx) {
  const { sound, setView, navigateWithTransition, showAlert, sanitizeName, syncRoomChatUI, openRulesModal } = ctx;

  const rootSetup = document.getElementById('view-catur-setup');
  const rootLobby = document.getElementById('view-catur-lobby');
  const rootPlay = document.getElementById('view-catur-play');
  if (!rootSetup || !rootLobby || !rootPlay) return null;

  const els = {
    backBtn: document.getElementById('catur-back-hub-btn'),
    modeTabs: Array.from(rootSetup.querySelectorAll('.mode-tab')),
    setupGrid: document.getElementById('catur-setup-grid'),
    localForm: document.getElementById('catur-local-form'),
    localTitle: document.getElementById('catur-local-title'),
    localDesc: document.getElementById('catur-local-desc'),
    p1Name: document.getElementById('catur-p1-name'),
    p2Wrap: document.getElementById('catur-p2-wrap'),
    p2Name: document.getElementById('catur-p2-name'),
    botDiffWrap: document.getElementById('catur-bot-diff-wrap'),
    botDiffGrid: document.getElementById('catur-bot-diff-grid'),
    sideWrap: document.getElementById('catur-side-wrap'),
    sideGrid: document.getElementById('catur-side-grid'),
    autoFlipWrap: document.getElementById('catur-autoflip-wrap'),
    autoFlipToggle: document.getElementById('catur-autoflip-toggle'),
    undoWrap: document.getElementById('catur-undo-wrap'),
    undoToggle: document.getElementById('catur-undo-toggle'),
    hintsToggle: document.getElementById('catur-hints-toggle'),
    autoQueenToggle: document.getElementById('catur-autoqueen-toggle'),
    timeGrid: document.getElementById('catur-time-grid'),
    themeGrid: document.getElementById('catur-theme-grid'),

    onlineCreateWrap: document.getElementById('catur-online-create-wrap'),
    createForm: document.getElementById('catur-create-form'),
    hostName: document.getElementById('catur-host-name'),
    visGrid: document.getElementById('catur-visibility-grid'),
    switchJoinBtn: document.getElementById('catur-switch-join-btn'),

    joinStage: document.getElementById('catur-join-stage'),
    joinForm: document.getElementById('catur-join-form'),
    guestName: document.getElementById('catur-guest-name'),
    roomCodeInput: document.getElementById('catur-room-code-input'),
    switchCreateBtn: document.getElementById('catur-switch-create-btn'),

    browseStage: document.getElementById('catur-browse-stage'),
    browseRefreshBtn: document.getElementById('catur-browse-refresh-btn'),
    browseGuestName: document.getElementById('catur-browse-guest-name'),
    browseList: document.getElementById('catur-server-list'),
    reqWaitCard: document.getElementById('catur-request-wait-card'),
    reqWaitDetail: document.getElementById('catur-request-wait-detail'),
    reqCancelBtn: document.getElementById('catur-request-cancel-btn'),

    // Lobby
    lobbyCode: document.getElementById('catur-lobby-code'),
    copyCodeBtn: document.getElementById('catur-copy-code-btn'),
    copyLinkBtn: document.getElementById('catur-copy-link-btn'),
    lobbyPlayersGrid: document.getElementById('catur-lobby-players'),
    lobbyRequestsWrap: document.getElementById('catur-lobby-requests-wrap'),
    lobbyRequestsList: document.getElementById('catur-lobby-requests-list'),
    lobbyTimeGrid: document.getElementById('catur-lobby-time-grid'),
    lobbySideGrid: document.getElementById('catur-lobby-side-grid'),
    lobbyVisGrid: document.getElementById('catur-lobby-visibility-grid'),
    lobbyLeaveBtn: document.getElementById('catur-lobby-leave-btn'),
    lobbyWaitNote: document.getElementById('catur-lobby-wait-note'),
    lobbyStartBtn: document.getElementById('catur-lobby-start-btn'),

    // Play
    arenaLayout: document.getElementById('catur-arena-layout'),
    sidePanel: document.getElementById('catur-side-panel'),
    toggleHistoryBtn: document.getElementById('catur-toggle-history-btn'),
    minimizeHistoryBtn: document.getElementById('catur-minimize-history-btn'),
    canvas: document.getElementById('catur-canvas'),
    callout: document.getElementById('catur-table-callout'),
    calloutText: document.getElementById('catur-table-callout-text'),
    turnBadge: document.getElementById('catur-turn-badge'),
    topPlayerName: document.getElementById('catur-top-name'),
    topPlayerColor: document.getElementById('catur-top-color'),
    topWins: document.getElementById('catur-top-wins'),
    topCapLabel: document.getElementById('catur-top-cap-label'),
    topCaptured: document.getElementById('catur-top-captured'),
    topMatAdv: document.getElementById('catur-top-adv'),
    topClock: document.getElementById('catur-top-clock'),
    bottomPlayerName: document.getElementById('catur-bottom-name'),
    bottomPlayerColor: document.getElementById('catur-bottom-color'),
    bottomWins: document.getElementById('catur-bottom-wins'),
    bottomCapLabel: document.getElementById('catur-bottom-cap-label'),
    bottomCaptured: document.getElementById('catur-bottom-captured'),
    bottomMatAdv: document.getElementById('catur-bottom-adv'),
    bottomClock: document.getElementById('catur-bottom-clock'),
    sideTitle: document.getElementById('catur-side-title'),
    moveHistory: document.getElementById('catur-move-history'),
    analysisPanel: document.getElementById('catur-analysis-panel'),
    analysisResultBtn: document.getElementById('catur-analysis-result-btn'),
    analysisCloseBtn: document.getElementById('catur-analysis-close-btn'),
    analysisPly: document.getElementById('catur-analysis-ply'),
    analysisEval: document.getElementById('catur-analysis-eval'),
    analysisEvalFill: document.getElementById('catur-analysis-eval-fill'),
    analysisMoveTag: document.getElementById('catur-analysis-move-tag'),
    analysisNote: document.getElementById('catur-analysis-note'),
    analysisMoments: document.getElementById('catur-analysis-moments'),
    replayFirstBtn: document.getElementById('catur-replay-first'),
    replayPrevBtn: document.getElementById('catur-replay-prev'),
    replayPlayBtn: document.getElementById('catur-replay-play'),
    replayNextBtn: document.getElementById('catur-replay-next'),
    replayLastBtn: document.getElementById('catur-replay-last'),
    connBadge: document.getElementById('catur-conn-badge'),
    drawBanner: document.getElementById('catur-draw-offer-banner'),
    drawBannerText: document.getElementById('catur-draw-offer-text'),
    drawAcceptBtn: document.getElementById('catur-draw-accept-btn'),
    drawDeclineBtn: document.getElementById('catur-draw-decline-btn'),
    claimThreefoldBtn: document.getElementById('catur-claim-threefold-btn'),
    claimFiftyBtn: document.getElementById('catur-claim-fifty-btn'),

    flipBtn: document.getElementById('catur-flip-btn'),
    undoBtn: document.getElementById('catur-undo-btn'),
    offerDrawBtn: document.getElementById('catur-offer-draw-btn'),
    resignBtn: document.getElementById('catur-resign-btn'),
    rulesBtn: document.getElementById('catur-play-rules-btn'),
    soundBtn: document.getElementById('catur-play-sound-btn'),
    exitBtn: document.getElementById('catur-play-exit-btn'),
    themeQuickSelect: document.getElementById('catur-play-theme-select'),

    // Promotion Modal
    promoModal: document.getElementById('catur-promo-modal'),
    promoButtons: Array.from(document.querySelectorAll('[data-catur-promo]')),
    promoCancelBtn: document.getElementById('catur-promo-cancel-btn'),

    // Result Modal
    resultModal: document.getElementById('catur-result-modal'),
    resultBadge: document.getElementById('catur-result-badge'),
    resultTitle: document.getElementById('catur-result-title'),
    resultSubtitle: document.getElementById('catur-result-subtitle'),
    resultSummary: document.getElementById('catur-result-summary'),
    resultInsight: document.getElementById('catur-result-insight'),
    resultAnalyzeBtn: document.getElementById('catur-result-analyze-btn'),
    resultMenuBtn: document.getElementById('catur-result-menu-btn'),
    resultRematchBtn: document.getElementById('catur-result-rematch-btn')
  };

  const localState = {
    setupMode: 'solo', // 'solo' | 'local_multi' | 'online_create' | 'online_join' | 'online_browse'
    activeMode: 'solo',
    visibility: 'public',
    config: {
      timePreset: 'off',
      sideSelection: 'WHITE',
      botDifficulty: 'MEDIUM',
      allowUndo: true,
      autoFlipLocal: false,
      showLegalHints: true,
      autoQueen: false,
      boardTheme: 'walnut'
    },
    game: null,
    room: null,
    humanColor: 'w',
    flipped: false,
    historyOpen: false,
    pendingPromoMove: null,
    premoveEnabled: readPremovePreference(),
    queuedPremove: null,
    onlineConnected: false,
    botWorker: null,
    botThinking: false,
    botTimer: null,
    clockRaf: null,
    lastSoundMoveCount: 0,
    lastStatus: null,
    sessionWins: { local_p1: 0, local_p2: 0, draws: 0 },
    scoredMatchId: null,
    pendingJoinReq: null,
    reqPollTimer: null,
    analysis: null,
    analysisRequest: null,
    analysisMatchKey: null,
    analysisActive: false,
    analysisPly: 0,
    analysisAutoTimer: null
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

  function playMoveAudio(state) {
    const count = state.moveHistory?.length || 0;
    if (count > localState.lastSoundMoveCount) {
      const last = state.moveHistory[count - 1];
      if (last) {
        if (last.promotion) sound.playChessPromote();
        else if (last.isCastle) sound.playChessCastle();
        else if (last.captured || last.isEnPassant) sound.playChessCapture();
        else sound.playChessMove();
        if (state.isCheck && state.status === 'PLAYING') {
          setTimeout(() => sound.playChessCheck(), 75);
          showCallout('SKAK!');
        } else if (last.isCastle) {
          showCallout('ROKADE!');
        } else if (last.promotion) {
          showCallout('PROMOSI!');
        }
      }
    }
    localState.lastSoundMoveCount = count;

    if (state.status !== 'PLAYING' && localState.lastStatus === 'PLAYING') {
      const won =
        localState.activeMode === 'local_multi'
          ? Boolean(state.winner)
          : state.winner === localState.humanColor;
      sound.playChessGameOver(state.winner === null ? true : won);
      if (state.status === 'CHECKMATE') showCallout('SKAKMAT!');
    }
    localState.lastStatus = state.status;
  }

  const board = new ChessCanvasBoard(els.canvas, {
    isReducedMotion: () => sound.isReducedMotionPreferred(),
    isGameplayMotionDisabled: () => (sound.isGameplayMotionDisabled ? sound.isGameplayMotionDisabled() : false),
    onPieceSelect: () => sound.playWoodClick?.(),
    onMoveIntent: ({ from, to }) => handlePlayerMoveIntent(from, to)
  });

  const premoveToggle = document.getElementById('catur-premove-toggle');
  const premoveStatus = document.getElementById('catur-premove-status');
  const lobbyBotSettings = document.getElementById('catur-lobby-bot-settings');
  const lobbyFillBots = document.getElementById('catur-lobby-fill-bots');
  const lobbyBotLevel = document.getElementById('catur-lobby-bot-level');

  const onlineClient = new CaturOnlineClient({
    onConnectionChange: (status) => {
      sound.syncConnectionState?.('catur', status);
      localState.onlineConnected = status === 'connected';
      if (!localState.onlineConnected) clearPremove();
      if (!els.connBadge) return;
      const map = {
        connected: 'Live Tersambung',
        connecting: 'Menyambung...',
        reconnecting: 'Menyambung ulang...',
        idle: ''
      };
      els.connBadge.textContent = map[status] || '';
      els.connBadge.hidden = !map[status];
    },
    onError: (msg) => showAlert(msg),
    onKicked: (payload) => {
      stopTimers();
      setView('catur_setup');
      showAlert(payload?.message || 'Anda dikeluarkan dari room.');
    },
    onChat: (msg) => {
      ctx.onIncomingRoomChat?.('Catur Kayu', onlineClient.code, msg);
    },
    onVoice: (payload) => {
      ctx.onIncomingRoomVoice?.(payload);
    },
    onEmote: (payload) => ctx.onIncomingRoomEmote?.(payload, 'catur'),
    onRoomState: (room) => {
      if (room.game?.matchId === localState.game?.matchId && room.game?.revision < localState.game?.revision) return;
      clearLocalSnapshot();
      localState.room = room;
      syncRoomChatUI();
      if (room.status === 'lobby') {
        const wasInPlay = Boolean(localState.game);
        stopTimers();
        exitAnalysisMode({ keepHistoryOpen: false });
        localState.analysis = null;
        localState.analysisMatchKey = null;
        localState.game = null;
        localState.pendingPromoMove = null;
        if (els.promoModal) els.promoModal.hidden = true;
        if (els.drawBanner) els.drawBanner.hidden = true;
        if (els.resultModal) els.resultModal.hidden = true;
        renderOnlineLobby(room);
        setView('catur_lobby');
        if (wasInPlay) {
          showAlert('Host mengembalikan semua pemain ke lobi room.', 'info', 3200);
        }
        return;
      }
      if (room.game) {
        if (localState.game?.matchId !== room.game.matchId) {
          clearPremove();
          cancelAnalysisRequest();
        }
        localState.activeMode = 'online';
        localState.game = room.game;
        const me = room.game.players?.find((p) => p.id === onlineClient.playerId);
        localState.humanColor = me?.color || 'w';
        localState.flipped = localState.humanColor === 'b';
        board.setFlipped(localState.flipped);
        setView('catur_play');
        renderPlayState();
        maybeTriggerBotOrClock();
      }
    }
  });

  function stopTimers() {
    clearPremove();
    cancelAnalysisRequest();
    clearTimeout(localState.botTimer);
    localState.botTimer = null;
    localState.botThinking = false;
    if (localState.clockRaf) {
      cancelAnimationFrame(localState.clockRaf);
      localState.clockRaf = null;
    }
    clearInterval(localState.reqPollTimer);
    localState.reqPollTimer = null;
    if (localState.botWorker) {
      localState.botWorker.terminate();
      localState.botWorker = null;
    }
    stopAnalysisAutoPlay();
  }

  function clearPremove(message = '') {
    localState.queuedPremove = null;
    board.setPremove(null);
    if (localState.pendingPromoMove?.isPremove) {
      localState.pendingPromoMove = null;
      els.promoModal.hidden = true;
    }
    if (premoveStatus) premoveStatus.textContent = message;
    if (premoveToggle) premoveToggle.textContent = localState.premoveEnabled ? 'Premove aktif' : 'Premove';
  }

  function mayPremove(game) {
    return localState.premoveEnabled && game.status === 'PLAYING' && game.turn !== localState.humanColor &&
      (localState.activeMode === 'solo' || (localState.activeMode === 'online' && localState.onlineConnected && !localState.room?.isSpectator));
  }

  function playQueuedMove(game) {
    const queued = localState.queuedPremove;
    if (!queued || game.turn !== localState.humanColor) return;
    const move = resolvePremove(game, queued);
    clearPremove(move ? '' : 'Premove batal karena langkah tersebut sudah tidak sah.');
    if (move && (localState.activeMode !== 'online' || localState.onlineConnected)) {
      handlePlayerMoveIntent(move.from, move.to, move.promotion);
    }
  }

  function stopAnalysisAutoPlay() {
    if (localState.analysisAutoTimer) {
      clearInterval(localState.analysisAutoTimer);
      localState.analysisAutoTimer = null;
    }
    if (els.replayPlayBtn) {
      els.replayPlayBtn.textContent = '\u25B6';
      els.replayPlayBtn.setAttribute('aria-label', 'Putar otomatis');
    }
  }

  function exitAnalysisMode({ keepHistoryOpen = false } = {}) {
    stopAnalysisAutoPlay();
    localState.analysisActive = false;
    if (els.analysisPanel) els.analysisPanel.hidden = true;
    if (els.sideTitle) els.sideTitle.textContent = 'Riwayat Langkah (SAN)';
    if (!keepHistoryOpen && localState.historyOpen) {
      setHistoryOpen(false);
    }
  }

  function getAnalysisKey(g) {
    return `${g.matchId || 'm'}:${g.moveHistory?.length || 0}:${g.status}:${g.resultReason || ''}`;
  }

  function cancelAnalysisRequest() {
    localState.analysisRequest?.worker?.terminate();
    localState.analysisRequest = null;
  }

  function requestAnalysis(game) {
    const key = getAnalysisKey(game);
    if (!game.moveHistory?.length || localState.analysisRequest?.key === key) return;
    cancelAnalysisRequest();
    const pending = { key, worker: null };
    localState.analysisRequest = pending;
    const finish = (report) => {
      if (localState.analysisRequest !== pending) return;
      cancelAnalysisRequest();
      localState.analysis = report;
      localState.analysisMatchKey = key;
      if (localState.game && getAnalysisKey(localState.game) === key && !els.resultModal.hidden) {
        renderResultAnalysis(report);
      }
    };
    const fallback = () => setTimeout(() => {
      if (localState.analysisRequest === pending) finish(analyzeChessMatch(game));
    }, 0);
    try {
      pending.worker = new Worker(new URL('./analysisWorker.js?v=1', import.meta.url), { type: 'module' });
      pending.worker.onmessage = ({ data }) => finish(data);
      pending.worker.onerror = () => {
        pending.worker.terminate();
        fallback();
      };
      pending.worker.postMessage(game);
    } catch {
      pending.worker?.terminate();
      fallback();
    }
  }

  function playReplayMoveSound(frame) {
    const mv = frame?.move;
    if (!mv) return;
    if (mv.promotion) sound.playChessPromote();
    else if (mv.isCastle) sound.playChessCastle();
    else if (mv.captured || mv.isEnPassant) sound.playChessCapture();
    else sound.playChessMove();
    if (frame.state?.isCheck && frame.state.status === 'PLAYING') {
      setTimeout(() => sound.playChessCheck(), 70);
    }
  }

  function renderSanList(g) {
    if (!els.moveHistory) return;
    els.moveHistory.innerHTML = '';
    const hist = g.moveHistory || [];
    const report = localState.analysisActive ? localState.analysis : null;
    const canJump = Boolean(report && g.status !== 'PLAYING');

    const makePlyEl = (plyIdx, moveObj) => {
      if (!moveObj) {
        const empty = document.createElement('span');
        empty.className = 'catur-san-ply';
        return empty;
      }
      const frame = report?.frames?.[plyIdx];
      const el = document.createElement(canJump ? 'button' : 'span');
      if (canJump) el.type = 'button';
      el.className = 'catur-san-ply';
      if (canJump) {
        el.classList.add('is-clickable');
        el.dataset.ply = String(plyIdx);
        if (localState.analysisPly === plyIdx) {
          el.classList.add('is-active');
        }
        el.addEventListener('click', () => {
          stopAnalysisAutoPlay();
          renderAnalysisFrame(plyIdx, { playSound: true });
        });
      }

      const txt = document.createElement('span');
      txt.textContent = moveObj.san || '';
      el.appendChild(txt);

      if (frame && frame.badge && ['blunder', 'mistake', 'strong', 'checkmate'].includes(frame.quality)) {
        const b = document.createElement('span');
        b.className = `catur-ply-badge is-${frame.quality}`;
        b.textContent = frame.badge;
        el.appendChild(b);
      }
      return el;
    };

    for (let i = 0; i < hist.length; i += 2) {
      const row = document.createElement('div');
      row.className = 'catur-san-row';
      const num = document.createElement('span');
      num.className = 'catur-san-num';
      num.textContent = `${Math.floor(i / 2) + 1}.`;
      const wCell = makePlyEl(i + 1, hist[i]);
      const bCell = makePlyEl(i + 2, hist[i + 1]);
      row.append(num, wCell, bCell);
      els.moveHistory.appendChild(row);
    }

    if (canJump) {
      const activeCell = els.moveHistory.querySelector('.catur-san-ply.is-active');
      if (activeCell) {
        const listRect = els.moveHistory.getBoundingClientRect();
        const cellRect = activeCell.getBoundingClientRect();
        if (cellRect.top < listRect.top) {
          els.moveHistory.scrollTop += cellRect.top - listRect.top - 6;
        } else if (cellRect.bottom > listRect.bottom) {
          els.moveHistory.scrollTop += cellRect.bottom - listRect.bottom + 6;
        }
      }
    } else {
      els.moveHistory.scrollTop = els.moveHistory.scrollHeight;
    }
  }

  function renderAnalysisMoments(report) {
    if (!els.analysisMoments) return;
    els.analysisMoments.replaceChildren();
    const moments = report?.keyMoments || [];
    if (moments.length === 0) {
      els.analysisMoments.hidden = true;
      return;
    }
    els.analysisMoments.hidden = false;
    for (const m of moments) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `catur-moment-chip is-${m.kind}`;
      if (localState.analysisPly === m.ply) chip.classList.add('is-active');
      chip.textContent = m.label;
      chip.title = m.detail;
      chip.dataset.ply = String(m.ply);
      chip.addEventListener('click', () => {
        stopAnalysisAutoPlay();
        renderAnalysisFrame(m.ply, { playSound: true });
      });
      els.analysisMoments.appendChild(chip);
    }
  }

  function renderAnalysisFrame(ply, { playSound = false } = {}) {
    const report = localState.analysis;
    if (!report || !report.frames?.length) return;
    const clamped = Math.max(0, Math.min(report.totalPlies, Number(ply) || 0));
    localState.analysisPly = clamped;
    const frame = report.frames[clamped];
    if (!frame) return;

    board.setState(frame.state, {
      canInteract: false,
      allowedColor: null,
      showLegalHints: false,
      animateLastMove: true
    });

    const topColor = localState.flipped ? 'w' : 'b';
    const bottomColor = localState.flipped ? 'b' : 'w';
    renderCapturedRow(els.topCaptured, els.topMatAdv, null, topColor, frame.state);
    renderCapturedRow(els.bottomCaptured, els.bottomMatAdv, null, bottomColor, frame.state);

    if (els.analysisPly) {
      els.analysisPly.textContent = `Langkah ${frame.ply} / ${report.totalPlies}`;
    }
    if (els.analysisEval) {
      els.analysisEval.textContent = frame.evalLabel;
    }
    if (els.analysisEvalFill) {
      els.analysisEvalFill.style.width = `${frame.whitePct}%`;
    }
    if (els.analysisMoveTag) {
      els.analysisMoveTag.textContent =
        frame.ply === 0
          ? 'Posisi Awal'
          : `#${frame.moveNum} ${frame.san} · ${frame.tagLabel}`;
      els.analysisMoveTag.className = `catur-move-tag is-${frame.quality}`;
    }
    if (els.analysisNote) {
      els.analysisNote.textContent = frame.note;
    }

    if (els.replayFirstBtn) els.replayFirstBtn.disabled = clamped <= 0;
    if (els.replayPrevBtn) els.replayPrevBtn.disabled = clamped <= 0;
    if (els.replayNextBtn) els.replayNextBtn.disabled = clamped >= report.totalPlies;
    if (els.replayLastBtn) els.replayLastBtn.disabled = clamped >= report.totalPlies;

    renderAnalysisMoments(report);
    if (localState.game) {
      renderSanList(localState.game);
    }

    if (playSound && frame.move) {
      playReplayMoveSound(frame);
    }
  }

  function enterAnalysisMode(startPly = null) {
    const g = localState.game;
    if (!g || g.status === 'PLAYING') return;
    const report = localState.analysisMatchKey === getAnalysisKey(g) ? localState.analysis : null;
    if (!report) return;

    stopAnalysisAutoPlay();
    if (els.resultModal) els.resultModal.hidden = true;
    localState.analysisActive = true;
    if (els.analysisPanel) els.analysisPanel.hidden = false;
    if (els.sideTitle) els.sideTitle.textContent = 'Langkah & Analisis';
    setHistoryOpen(true);
    if (els.arenaLayout) els.arenaLayout.scrollTop = 0;

    const targetPly = startPly !== null ? startPly : report.totalPlies;
    renderAnalysisFrame(targetPly, { playSound: false });
  }

  function toggleAnalysisAutoPlay() {
    const report = localState.analysis;
    if (!localState.analysisActive || !report || report.totalPlies <= 0) return;
    if (localState.analysisAutoTimer) {
      stopAnalysisAutoPlay();
      return;
    }
    if (localState.analysisPly >= report.totalPlies) {
      renderAnalysisFrame(0, { playSound: false });
    }
    if (els.replayPlayBtn) {
      els.replayPlayBtn.textContent = '\u23F8';
      els.replayPlayBtn.setAttribute('aria-label', 'Jeda putar ulang');
    }
    localState.analysisAutoTimer = setInterval(() => {
      if (!localState.analysisActive || !localState.analysis) {
        stopAnalysisAutoPlay();
        return;
      }
      const next = localState.analysisPly + 1;
      if (next > localState.analysis.totalPlies) {
        stopAnalysisAutoPlay();
        return;
      }
      renderAnalysisFrame(next, { playSound: true });
      if (next >= localState.analysis.totalPlies) {
        stopAnalysisAutoPlay();
      }
    }, 900);
  }

  function setHistoryOpen(open) {
    localState.historyOpen = Boolean(open);
    if (els.arenaLayout) {
      els.arenaLayout.classList.toggle('is-history-collapsed', !localState.historyOpen);
    }
    if (els.sidePanel) {
      els.sidePanel.hidden = !localState.historyOpen;
    }
    if (els.toggleHistoryBtn) {
      els.toggleHistoryBtn.setAttribute('aria-expanded', String(localState.historyOpen));
      els.toggleHistoryBtn.textContent = localState.historyOpen ? 'Tutup Riwayat' : 'Riwayat';
    }
    requestAnimationFrame(() => board.setPaused(false));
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
    els.modeTabs.forEach((tab) => {
      const active = tab.dataset.mode === mode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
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
      const isSolo = mode === 'solo';
      els.localTitle.textContent = isSolo ? 'Main Solo vs Bot AI' : 'Duel Lokal 1 Layar';
      els.localDesc.textContent = isSolo
        ? 'Uji strategi catur Anda melawan Bot AI 4 tingkat kesulitan.'
        : 'Bermain catur berdua bergiliran langsung di satu perangkat.';
      els.p2Wrap.hidden = isSolo;
      els.botDiffWrap.hidden = !isSolo;
      els.sideWrap.hidden = !isSolo;
      els.autoFlipWrap.hidden = isSolo;
      els.undoWrap.hidden = false;
    }
    if (isCreate) {
      els.sideWrap.hidden = false;
      els.botDiffWrap.hidden = true;
      els.autoFlipWrap.hidden = true;
      els.undoWrap.hidden = true;
    }
    if (isBrowse) {
      refreshServerBrowser();
    }
  }

  async function refreshServerBrowser() {
    if (!els.browseList) return;
    els.browseList.innerHTML = '<div class="server-list-state">Memuat daftar server aktif Catur Kayu...</div>';
    try {
      const rooms = await onlineClient.listRooms();
      if (rooms.length === 0) {
        els.browseList.innerHTML = '<div class="server-list-state">Belum ada server Catur aktif saat ini. Buat room baru sekarang!</div>';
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
        meta.textContent = `Kursi: ${r.playerCount}/${r.maxPlayers} · Catur Kayu`;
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
        els.reqWaitDetail.textContent = `Menunggu persetujuan ${res.hostName} di Room ${roomInfo.code}...`;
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
              showAlert(st.message || 'Permintaan masuk ditolak.');
            }
          } catch {
            // Keep polling briefly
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
    renderOnlineLobbyBanner(document.getElementById('view-catur-lobby'), room, { gameId: CATUR_GAME_ID });
    els.lobbyCode.textContent = room.code;
    const isHost = Boolean(room.isHost);
    renderBoardLobbySeats(els.lobbyPlayersGrid, {
      room,
      viewerPlayerId: onlineClient.playerId,
      maxSlots: 2,
      emptyTitle: () => 'Kursi Kosong',
      emptySubtitle: () => 'Menunggu lawan bergabung...',
      onKick: (playerId) => onlineClient.kickPlayer(playerId).catch((e) => showAlert(e.message))
    });

    renderBoardJoinRequests({
      wrapEl: els.lobbyRequestsWrap,
      listEl: els.lobbyRequestsList,
      countEl: document.getElementById('catur-lobby-requests-count'),
      isHost,
      requests: room.joinRequests,
      onRespond: (reqId, accept) => onlineClient.respondJoinRequest(reqId, accept).catch((e) => showAlert(e.message))
    });

    const cfg = room.config || {};
    const showBotSettings = !room.isTournamentRoom && !room.tournamentMode;
    lobbyBotSettings.hidden = !showBotSettings;
    lobbyFillBots.checked = cfg.fillWithBots === true;
    lobbyFillBots.disabled = !isHost || room.players.length > 1;
    lobbyBotLevel.value = cfg.botDifficulty || 'MEDIUM';
    lobbyBotLevel.disabled = lobbyFillBots.disabled || !lobbyFillBots.checked;
    updateGroupSelection(els.lobbyTimeGrid, 'catur-lobby-time', cfg.timePreset || 'off');
    updateGroupSelection(els.lobbySideGrid, 'catur-lobby-side', cfg.sideSelection || 'WHITE');
    updateGroupSelection(els.lobbyVisGrid, 'catur-lobby-vis', room.visibility || 'public');
    els.lobbyTimeGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    els.lobbySideGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });
    els.lobbyVisGrid?.querySelectorAll('button').forEach((b) => { b.disabled = !isHost; });

    if (isHost) {
      const fillEmptySeat = showBotSettings && cfg.fillWithBots && room.players.length === 1;
      const canStart = fillEmptySeat || (room.players.length === 2 && room.players.every((p) => p.id === room.hostPlayerId || p.ready));
      els.lobbyStartBtn.textContent = 'Mulai Pertandingan';
      els.lobbyStartBtn.disabled = !canStart;
      els.lobbyWaitNote.textContent = fillEmptySeat
        ? 'Bot akan mengisi kursi kosong saat pertandingan dimulai.'
        : canStart
        ? 'Semua pemain siap! Klik Mulai untuk bermain.'
        : 'Menunggu lawan bergabung dan menekan Siap.';
    } else {
      const me = room.players.find((p) => p.id === onlineClient.playerId);
      els.lobbyStartBtn.textContent = me?.ready ? 'Batal Siap' : 'Saya Siap';
      els.lobbyStartBtn.disabled = false;
      els.lobbyWaitNote.textContent = 'Menunggu Host memulai pertandingan...';
    }
  }

  const CATUR_LOCAL_SNAPSHOT_KEY = 'catur-kayu-local-snapshot';

  function clearLocalSnapshot() {
    try {
      sessionStorage.removeItem(CATUR_LOCAL_SNAPSHOT_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function persistLocalSnapshot() {
    try {
      const g = localState.game;
      if (localState.activeMode === 'online' || !g || g.status !== 'PLAYING') {
        clearLocalSnapshot();
        return;
      }
      const clocks = g.clocks?.enabled ? settleClock(g.clocks, Date.now()).clock : g.clocks;
      sessionStorage.setItem(
        CATUR_LOCAL_SNAPSHOT_KEY,
        JSON.stringify({
          v: 1,
          activeMode: localState.activeMode,
          config: localState.config,
          humanColor: localState.humanColor,
          flipped: localState.flipped,
          sessionWins: localState.sessionWins,
          game: { ...g, clocks }
        })
      );
    } catch {
      // Ignore storage errors
    }
  }

  function restoreLocalSnapshot() {
    try {
      const raw = sessionStorage.getItem(CATUR_LOCAL_SNAPSHOT_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed?.game || parsed.game.status !== 'PLAYING' || !Array.isArray(parsed.game.players)) {
        clearLocalSnapshot();
        return false;
      }
      stopTimers();
      localState.activeMode = parsed.activeMode === 'local_multi' ? 'local_multi' : 'solo';
      localState.room = null;
      if (parsed.config && typeof parsed.config === 'object') {
        localState.config = { ...localState.config, ...parsed.config };
      }
      localState.humanColor = parsed.humanColor === 'b' ? 'b' : 'w';
      localState.flipped = Boolean(parsed.flipped);
      if (parsed.sessionWins && typeof parsed.sessionWins === 'object') {
        localState.sessionWins = {
          local_p1: Number(parsed.sessionWins.local_p1 || 0),
          local_p2: Number(parsed.sessionWins.local_p2 || 0),
          draws: Number(parsed.sessionWins.draws || 0)
        };
      }
      localState.scoredMatchId = null;
      const restoredGame = parsed.game;
      if (restoredGame.clocks?.enabled && restoredGame.clocks.activeSinceServerTime != null) {
        restoredGame.clocks = { ...restoredGame.clocks, activeColor: restoredGame.turn, activeSinceServerTime: Date.now() };
      }
      localState.game = restoredGame;
      localState.lastSoundMoveCount = restoredGame.moveHistory?.length || 0;
      localState.lastStatus = restoredGame.status;
      board.setTheme(localState.config.boardTheme);
      board.setFlipped(localState.flipped);
      if (els.themeQuickSelect) els.themeQuickSelect.value = localState.config.boardTheme;
      setView('catur_play');
      renderPlayState();
      maybeTriggerBotOrClock();
      return true;
    } catch {
      clearLocalSnapshot();
      return false;
    }
  }

  function startLocalGame(mode, { isRematch = false } = {}) {
    ctx.onLocalGameStart?.();
    stopTimers();
    exitAnalysisMode({ keepHistoryOpen: false });
    localState.analysis = null;
    localState.analysisMatchKey = null;
    localState.activeMode = mode;
    localState.room = null;
    localState.lastSoundMoveCount = 0;
    localState.lastStatus = 'PLAYING';
    localState.scoredMatchId = null;
    if (!isRematch) {
      localState.sessionWins = { local_p1: 0, local_p2: 0, draws: 0 };
    }
    const p1Name = sanitizeName(els.p1Name?.value, 'Pemain 1');
    const p2Name =
      mode === 'solo'
        ? `Bot (${localState.config.botDifficulty})`
        : sanitizeName(els.p2Name?.value, 'Pemain 2');

    let p1Color = 'w';
    if (mode === 'solo') {
      if (localState.config.sideSelection === 'BLACK') p1Color = 'b';
      else if (localState.config.sideSelection === 'RANDOM') p1Color = Math.random() < 0.5 ? 'w' : 'b';
    } else if (isRematch && localState.game?.players) {
      const prevP1 = localState.game.players.find((p) => p.id === 'local_p1');
      if (prevP1?.color) {
        p1Color = prevP1.color === 'w' ? 'b' : 'w';
      }
    }
    localState.humanColor = p1Color;

    const players = [
      { id: 'local_p1', name: p1Name, color: p1Color, isBot: false },
      { id: 'local_p2', name: p2Name, color: p1Color === 'w' ? 'b' : 'w', isBot: mode === 'solo' }
    ];

    localState.game = createInitialState(players, {
      ...localState.config,
      allowUndo: localState.config.allowUndo
    });

    localState.flipped = mode === 'solo' && p1Color === 'b';
    board.setTheme(localState.config.boardTheme);
    board.setFlipped(localState.flipped);
    if (els.themeQuickSelect) els.themeQuickSelect.value = localState.config.boardTheme;

    setView('catur_play');
    renderPlayState();
    maybeTriggerBotOrClock();
  }

  function maybeTriggerBotOrClock() {
    const g = localState.game;
    if (!g) return;

    if (g.clocks?.enabled && g.status === 'PLAYING' && !localState.clockRaf) {
      const tick = () => {
        if (!localState.game || localState.game.status !== 'PLAYING' || !localState.game.clocks?.enabled) {
          localState.clockRaf = null;
          return;
        }
        const now = Date.now();
        const settled = settleClock(localState.game.clocks, now);
        updateClockLabels(settled.clock);
        if (settled.timedOut && localState.activeMode !== 'online') {
          localState.game = applyTimeout(localState.game, settled.timedOutColor, now).state;
          localState.clockRaf = null;
          renderPlayState();
          return;
        }
        localState.clockRaf = requestAnimationFrame(tick);
      };
      localState.clockRaf = requestAnimationFrame(tick);
    }

    if (localState.activeMode === 'solo' && g.status === 'PLAYING') {
      const activePlayer = g.players.find((p) => p.color === g.turn);
      if (activePlayer?.isBot && !localState.botThinking) {
        localState.botThinking = true;
        localState.botTimer = setTimeout(() => {
          runBotSearch(g);
        }, 420);
      }
    }
  }

  function runBotSearch(gameSnapshot) {
    const finishBot = (chosenMove) => {
      localState.botThinking = false;
      if (localState.game !== gameSnapshot || gameSnapshot.status !== 'PLAYING') {
        return;
      }
      if (!chosenMove) return;
      const actor = localState.game.players.find((p) => p.color === localState.game.turn);
      try {
        const res = applyAction(
          localState.game,
          {
            type: 'MOVE',
            actorId: actor.id,
            from: chosenMove.from,
            to: chosenMove.to,
            promotion: chosenMove.promotion
          },
          Date.now()
        );
        localState.game = res.state;
        renderPlayState();
        maybeTriggerBotOrClock();
      } catch (err) {
        showAlert(err.message);
      }
    };

    if (typeof Worker !== 'undefined') {
      try {
        if (!localState.botWorker) {
          localState.botWorker = new Worker(new URL('./botWorker.js?v=43', import.meta.url), { type: 'module' });
        }
        const reqId = Date.now();
        const onMsg = (ev) => {
          if (ev.data?.requestId !== reqId) return;
          localState.botWorker.removeEventListener('message', onMsg);
          if (ev.data.ok && ev.data.result?.move) {
            finishBot(ev.data.result.move);
          } else {
            const fallback = chooseChessBotMove(gameSnapshot, localState.config.botDifficulty);
            finishBot(fallback?.move);
          }
        };
        const budgetByDiff = {
          EASY: 350,
          MEDIUM: 650,
          HARD: 1100,
          MASTER: 1800
        };
        localState.botWorker.addEventListener('message', onMsg);
        localState.botWorker.postMessage({
          requestId: reqId,
          state: gameSnapshot,
          difficulty: localState.config.botDifficulty,
          timeBudgetMs: budgetByDiff[localState.config.botDifficulty] || 1100
        });
        return;
      } catch {
        // Fallback to main thread if worker blocked
      }
    }

    const res = chooseChessBotMove(gameSnapshot, localState.config.botDifficulty);
    finishBot(res?.move);
  }

  async function handlePlayerMoveIntent(from, to, chosenPromo = null) {
    const g = localState.game;
    if (!g || g.status !== 'PLAYING') return;

    const isPremove = mayPremove(g);
    if (!isPremove && localState.activeMode !== 'local_multi' && g.turn !== localState.humanColor) return;
    const legal = isPremove ? generatePremoveCandidates(g, localState.humanColor) : generateLegalMoves(g, g.turn);
    const matches = legal.filter(
      (m) => m.from.row === from.row && m.from.col === from.col && m.to.row === to.row && m.to.col === to.col
    );
    if (matches.length === 0) return;

    let promotion = chosenPromo;
    if (matches.some((m) => m.promotion)) {
      if (!promotion) {
        if (localState.config.autoQueen || g.rules?.autoQueen) {
          promotion = 'q';
        } else {
          localState.pendingPromoMove = { from, to, isPremove };
          els.promoModal.hidden = false;
          return;
        }
      }
    }

    if (isPremove) {
      const queued = createPremove(g, localState.humanColor, from, to, promotion);
      if (!queued) return;
      localState.queuedPremove = queued;
      board.setPremove(queued);
      const squares = `${posToSquare(from)}–${posToSquare(to)}`;
      premoveToggle.textContent = `Batal ${squares}`;
      premoveStatus.textContent = `Premove ${squares}. Tekan Escape untuk membatalkan.`;
      return;
    }

    if (localState.activeMode === 'online') {
      try {
        await onlineClient.sendChessAction({
          type: 'MOVE',
          from,
          to,
          promotion,
          expectedRevision: g.revision
        });
      } catch (err) {
        showAlert(err.message);
      }
      return;
    }

    const actor = g.players.find((p) => p.color === g.turn);
    try {
      const res = applyAction(g, { type: 'MOVE', actorId: actor.id, from, to, promotion }, Date.now());
      localState.game = res.state;
      if (localState.activeMode === 'local_multi' && localState.config.autoFlipLocal && res.state.status === 'PLAYING') {
        localState.flipped = res.state.turn === 'b';
        board.setFlipped(localState.flipped);
      }
      renderPlayState();
      maybeTriggerBotOrClock();
    } catch (err) {
      showAlert(err.message);
    }
  }

  function updateClockLabels(clock) {
    if (!clock || !clock.enabled) {
      els.topClock.hidden = true;
      els.bottomClock.hidden = true;
      return;
    }
    const topColor = localState.flipped ? 'w' : 'b';
    const bottomColor = localState.flipped ? 'b' : 'w';
    const topMs = topColor === 'w' ? clock.whiteRemainingMs : clock.blackRemainingMs;
    const botMs = bottomColor === 'w' ? clock.whiteRemainingMs : clock.blackRemainingMs;

    els.topClock.hidden = false;
    els.bottomClock.hidden = false;
    els.topClock.textContent = formatClockMs(topMs);
    els.bottomClock.textContent = formatClockMs(botMs);

    els.topClock.classList.toggle('is-active', clock.activeColor === topColor);
    els.bottomClock.classList.toggle('is-active', clock.activeColor === bottomColor);
    els.topClock.classList.toggle('is-low', topMs > 0 && topMs <= 15_000);
    els.bottomClock.classList.toggle('is-low', botMs > 0 && botMs <= 15_000);
  }

  function renderCapturedRow(container, advEl, capturedByOpponent, myColor, state) {
    if (!container || !advEl) return;
    // capturedPieces[c] holds pieces of color `c` that were lost.
    // So pieces captured BY `myColor` are `state.capturedPieces[oppositeColor]`.
    const enemyColor = myColor === 'w' ? 'b' : 'w';
    const list = state.capturedPieces?.[enemyColor] || [];
    const order = { q: 0, r: 1, b: 2, n: 3, p: 4 };
    const sorted = [...list].sort((a, b) => (order[a] ?? 9) - (order[b] ?? 9));
    const pieceNodes = sorted.map((t) => {
      const span = document.createElement('span');
      span.className = `catur-cap-piece is-${enemyColor}`;
      span.textContent = PIECE_UNICODE[enemyColor][t] || '';
      return span;
    });
    container.replaceChildren(...pieceNodes);
    container.classList.toggle('is-empty', sorted.length === 0);

    const myLost = (state.capturedPieces?.[myColor] || []).reduce((acc, t) => acc + (PIECE_MAT[t] || 0), 0);
    const enemyLost = list.reduce((acc, t) => acc + (PIECE_MAT[t] || 0), 0);
    const diff = enemyLost - myLost;
    if (diff > 0) {
      advEl.textContent = `+${diff}`;
      advEl.hidden = false;
    } else {
      advEl.hidden = true;
    }
  }

  function recordLocalOutcomeIfNeeded(g) {
    if (localState.activeMode === 'online' || !g || g.status === 'PLAYING') return;
    const matchKey = g.matchId || `${g.startedAt || 'local'}`;
    if (localState.scoredMatchId === matchKey) return;
    localState.scoredMatchId = matchKey;
    if (g.winner === 'w' || g.winner === 'b') {
      const winnerPlayer = g.players.find((p) => p.color === g.winner);
      if (winnerPlayer?.id === 'local_p1' || winnerPlayer?.id === 'local_p2') {
        localState.sessionWins[winnerPlayer.id] = (Number(localState.sessionWins[winnerPlayer.id]) || 0) + 1;
      }
    } else {
      localState.sessionWins.draws = (Number(localState.sessionWins.draws) || 0) + 1;
    }
  }

  function getPlayerWins(player) {
    if (!player) return 0;
    if (localState.activeMode === 'online') {
      const rp = localState.room?.players?.find((p) => p.id === player.id);
      return Number(rp?.wins ?? player.wins ?? 0) || 0;
    }
    return Number(localState.sessionWins[player.id] || 0) || 0;
  }

  function getSeriesDrawsCount() {
    if (localState.activeMode === 'online') {
      return Number(localState.room?.seriesDraws || 0) || 0;
    }
    return Number(localState.sessionWins.draws || 0) || 0;
  }

  function renderPlayState() {
    const g = localState.game;
    if (!g) return;
    if (g.status !== 'PLAYING') clearPremove();
    premoveToggle.hidden = g.status !== 'PLAYING' || localState.activeMode === 'local_multi' || Boolean(localState.room?.isSpectator);
    premoveToggle.setAttribute('aria-pressed', String(localState.premoveEnabled));
    if (!localState.queuedPremove) premoveToggle.textContent = localState.premoveEnabled ? 'Premove aktif' : 'Premove';

    recordLocalOutcomeIfNeeded(g);
    playMoveAudio(g);

    if (g.status === 'PLAYING' && localState.analysisActive) {
      exitAnalysisMode({ keepHistoryOpen: localState.historyOpen });
      localState.analysis = null;
      localState.analysisMatchKey = null;
    }

    const allowedColor =
      localState.activeMode === 'local_multi' ? null : localState.humanColor;
    const canInteract = g.status === 'PLAYING' && !localState.room?.isSpectator &&
      (allowedColor === null || g.turn === allowedColor);
    if (localState.activeMode === 'online') {
      sound.syncTurnState?.(`catur:${onlineClient.code || 'room'}`, canInteract);
    }

    if (!localState.analysisActive) {
      board.setState(g, {
        canInteract,
        allowedColor,
        premoveColor: mayPremove(g) ? allowedColor : null,
        showLegalHints: g.rules?.showLegalHints !== false,
        animateLastMove: true
      });
    }

    const topColor = localState.flipped ? 'w' : 'b';
    const bottomColor = localState.flipped ? 'b' : 'w';
    const topPlayer = g.players.find((p) => p.color === topColor);
    const bottomPlayer = g.players.find((p) => p.color === bottomColor);
    const topWinsVal = getPlayerWins(topPlayer);
    const bottomWinsVal = getPlayerWins(bottomPlayer);

    els.topPlayerName.textContent = topPlayer?.name || (topColor === 'w' ? 'Putih' : 'Hitam');
    els.bottomPlayerName.textContent = bottomPlayer?.name || (bottomColor === 'w' ? 'Putih' : 'Hitam');
    els.topPlayerColor.textContent = topColor === 'w' ? 'Putih' : 'Hitam';
    els.bottomPlayerColor.textContent = bottomColor === 'w' ? 'Putih' : 'Hitam';
    if (els.topCapLabel) els.topCapLabel.textContent = topColor === 'w' ? 'Putih' : 'Hitam';
    if (els.bottomCapLabel) els.bottomCapLabel.textContent = bottomColor === 'w' ? 'Putih' : 'Hitam';
    if (els.topWins) {
      els.topWins.textContent = `Skor: ${topWinsVal}`;
      els.topWins.classList.toggle('has-score', topWinsVal > 0);
    }
    if (els.bottomWins) {
      els.bottomWins.textContent = `Skor: ${bottomWinsVal}`;
      els.bottomWins.classList.toggle('has-score', bottomWinsVal > 0);
    }

    if (!localState.analysisActive) {
      renderCapturedRow(els.topCaptured, els.topMatAdv, null, topColor, g);
      renderCapturedRow(els.bottomCaptured, els.bottomMatAdv, null, bottomColor, g);
    }

    const turnName = g.players.find((p) => p.color === g.turn)?.name || (g.turn === 'w' ? 'Putih' : 'Hitam');
    els.turnBadge.textContent =
      g.status === 'PLAYING'
        ? `Giliran ${g.turn === 'w' ? 'Putih' : 'Hitam'} (${turnName})${g.isCheck ? ' · SKAK!' : ''}`
        : RESULT_LABELS[g.resultReason] || 'Pertandingan Selesai';

    if (g.clocks?.enabled) {
      const settled = settleClock(g.clocks, Date.now());
      updateClockLabels(settled.clock);
    } else {
      updateClockLabels(null);
    }

    // Move history SAN table
    renderSanList(g);

    // Undo / Draw / Claim controls
    const undoAllowed =
      localState.activeMode !== 'online' && Boolean(g.rules?.allowUndo) && g.status === 'PLAYING' && (g.moveHistory?.length || 0) > 0;
    els.undoBtn.hidden = localState.activeMode === 'online' || !g.rules?.allowUndo;
    els.undoBtn.disabled = !undoAllowed;

    const myTurn = allowedColor === null ? true : g.turn === allowedColor;
    const can3Fold = g.status === 'PLAYING' && myTurn && !g.rules?.tournamentMode && canClaimThreefold(g);
    const can50Move = g.status === 'PLAYING' && myTurn && !g.rules?.tournamentMode && canClaimFiftyMove(g);
    els.claimThreefoldBtn.hidden = !can3Fold;
    els.claimFiftyBtn.hidden = !can50Move;

    const incomingDraw =
      g.status === 'PLAYING' &&
      g.drawOfferBy &&
      (localState.activeMode === 'local_multi'
        ? g.drawOfferBy !== g.turn
        : g.drawOfferBy !== localState.humanColor);
    els.drawBanner.hidden = !incomingDraw;
    if (incomingDraw) {
      const offerer = g.players.find((p) => p.color === g.drawOfferBy)?.name || 'Lawan';
      els.drawBannerText.textContent = `${offerer} menawarkan Remis.`;
    }
    if ((incomingDraw || can3Fold || can50Move) && !localState.historyOpen) {
      setHistoryOpen(true);
    if (els.arenaLayout) els.arenaLayout.scrollTop = 0;
    }

    els.offerDrawBtn.disabled =
      g.status !== 'PLAYING' ||
      localState.activeMode === 'solo' ||
      Boolean(localState.room?.isTournamentRoom) ||
      Boolean(localState.room?.isSpectator) ||
      g.drawOfferBy === localState.humanColor;
    els.offerDrawBtn.hidden = g.players.some((player) => player.isBot) || Boolean(localState.room?.isTournamentRoom);
    els.resignBtn.disabled = g.status !== 'PLAYING' || Boolean(localState.room?.isSpectator);

    if (g.status !== 'PLAYING') {
      clearLocalSnapshot();
      if (localState.room?.isTournamentRoom && !localState.room?.isSealed) {
        els.resultModal.hidden = true;
      } else if (!localState.analysisActive) {
        openResultModal(g);
      } else {
        renderAnalysisFrame(localState.analysisPly, { playSound: false });
      }
    } else {
      els.resultModal.hidden = true;
      if (localState.activeMode !== 'online') {
        persistLocalSnapshot();
      }
    }
    playQueuedMove(g);
  }

  function openResultModal(g) {
    if (g.status === 'PLAYING') return;
    const reasonText = RESULT_LABELS[g.resultReason] || 'Permainan Selesai';
    const winnerPlayer = g.winner ? g.players.find((p) => p.color === g.winner) : null;
    els.resultBadge.textContent =
      localState.activeMode === 'solo'
        ? 'Solo vs Bot'
        : localState.activeMode === 'local_multi'
          ? 'Lokal 1 Layar'
          : 'Online Room';
    els.resultTitle.textContent = winnerPlayer ? `${winnerPlayer.name} Menang!` : 'Pertandingan Remis';
    els.resultSubtitle.textContent = g.resultReason === 'TIMEOUT' && winnerPlayer
      ? `Waktu ${g.winner === 'w' ? 'Hitam' : 'Putih'} habis.`
      : reasonText;

    const p0 = g.players[0];
    const p1 = g.players[1];
    const w0 = getPlayerWins(p0);
    const w1 = getPlayerWins(p1);
    const draws = getSeriesDrawsCount();
    const seriesLabel = draws > 0
      ? `${p0?.name || 'P1'} ${w0} - ${w1} ${p1?.name || 'P2'} (${draws} Seri)`
      : `${p0?.name || 'P1'} ${w0} - ${w1} ${p1?.name || 'P2'}`;

    const grid = document.createElement('div');
    grid.className = 'result-stat-grid';
    const addCard = (label, value) => {
      const card = document.createElement('div');
      card.className = 'result-stat-card';
      const span = document.createElement('span');
      span.textContent = label;
      const strong = document.createElement('strong');
      strong.textContent = value;
      card.append(span, strong);
      grid.appendChild(card);
    };
    addCard('Total Langkah', `${Math.ceil((g.moveHistory?.length || 0) / 2)} Langkah`);
    addCard('Hasil Babak', g.winner === 'w' ? 'Putih Menang' : g.winner === 'b' ? 'Hitam Menang' : 'Seri (1/2 - 1/2)');
    addCard('Skor Sesi', seriesLabel);
    els.resultSummary.replaceChildren(grid);

    const report = localState.analysisMatchKey === getAnalysisKey(g) ? localState.analysis : null;
    renderResultAnalysis(report, !report && g.moveHistory?.length > 0);
    if (!report) requestAnalysis(g);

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

  function renderResultAnalysis(report, loading = false) {
    if (els.resultInsight) {
      if (report && report.totalPlies > 0) {
        els.resultInsight.replaceChildren();
        const heading = document.createElement('strong');
        heading.textContent = 'Analisis Singkat';
        const body = document.createElement('span');
        body.textContent = report.headline;
        const statsRow = document.createElement('div');
        statsRow.className = 'catur-result-insight-stats';
        statsRow.textContent =
          `Putih: ${report.stats.w.captures} makan · ${report.stats.w.checks} skak · ${report.stats.w.blunders} blunder  |  ` +
          `Hitam: ${report.stats.b.captures} makan · ${report.stats.b.checks} skak · ${report.stats.b.blunders} blunder`;
        const accuracyRow = document.createElement('div');
        accuracyRow.className = 'catur-result-insight-stats';
        const formatAccuracy = (value) => value === null ? '—' : `${value.toLocaleString('id-ID')}%`;
        accuracyRow.textContent = `Akurasi Putih ${formatAccuracy(report.stats.w.accuracy)} · Hitam ${formatAccuracy(report.stats.b.accuracy)}`;
        els.resultInsight.append(heading, body, accuracyRow, statsRow);
        els.resultInsight.hidden = false;
      } else {
        els.resultInsight.textContent = loading ? 'Menganalisis langkah…' : '';
        els.resultInsight.hidden = !loading;
      }
    }
    if (els.resultAnalyzeBtn) {
      els.resultAnalyzeBtn.hidden = !report || report.totalPlies <= 0;
    }
  }

  // --- Wire Setup Events ---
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

  els.botDiffGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-diff]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.botDifficulty = btn.dataset.caturDiff;
    updateGroupSelection(els.botDiffGrid, 'catur-diff', localState.config.botDifficulty);
  });

  els.sideGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-side]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.sideSelection = btn.dataset.caturSide;
    updateGroupSelection(els.sideGrid, 'catur-side', localState.config.sideSelection);
  });

  els.timeGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-time]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.timePreset = btn.dataset.caturTime;
    updateGroupSelection(els.timeGrid, 'catur-time', localState.config.timePreset);
  });

  els.themeGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-theme]');
    if (!btn) return;
    sound.playWoodClick();
    localState.config.boardTheme = btn.dataset.caturTheme;
    updateGroupSelection(els.themeGrid, 'catur-theme', localState.config.boardTheme);
  });

  els.visGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-vis]');
    if (!btn) return;
    sound.playWoodClick();
    localState.visibility = btn.dataset.caturVis;
    updateGroupSelection(els.visGrid, 'catur-vis', localState.visibility);
  });

  els.autoFlipToggle?.addEventListener('change', () => {
    localState.config.autoFlipLocal = els.autoFlipToggle.checked;
  });
  els.undoToggle?.addEventListener('change', () => {
    localState.config.allowUndo = els.undoToggle.checked;
  });
  els.hintsToggle?.addEventListener('change', () => {
    localState.config.showLegalHints = els.hintsToggle.checked;
  });
  els.autoQueenToggle?.addEventListener('change', () => {
    localState.config.autoQueen = els.autoQueenToggle.checked;
  });

  els.localForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    sound.playWoodClick();
    const mode = localState.setupMode === 'local_multi' ? 'local_multi' : 'solo';
    navigateWithTransition('Menyiapkan Papan Catur...', () => startLocalGame(mode));
  });

  els.createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    sound.playWoodClick();
    try {
      await onlineClient.createRoom({
        hostName: sanitizeName(els.hostName?.value, 'Pemain 1'),
        maxPlayers: 2,
        visibility: localState.visibility,
        config: { ...localState.config, allowUndo: false }
      });
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.joinForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    sound.playWoodClick();
    const code = String(els.roomCodeInput?.value || '').trim().toUpperCase();
    const guestName = sanitizeName(els.guestName?.value, 'Pemain 2');
    if (!code) {
      showAlert('Masukkan kode room Catur terlebih dahulu.');
      return;
    }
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
    if (localState.pendingJoinReq) {
      onlineClient.cancelJoinRequest(localState.pendingJoinReq).catch(() => {});
    }
    els.reqWaitCard.hidden = true;
  });

  // --- Wire Lobby Events ---
  els.copyCodeBtn?.addEventListener('click', () => {
    navigator.clipboard?.writeText(els.lobbyCode.textContent).then(() => showAlert('Kode room Catur disalin!', 'info', 2200));
  });
  els.copyLinkBtn?.addEventListener('click', () => {
    const link = `${window.location.origin}/?game=${CATUR_GAME_ID}&room=${els.lobbyCode.textContent}`;
    navigator.clipboard?.writeText(link).then(() => showAlert('Link undangan Catur disalin!', 'info', 2200));
  });

  els.lobbyTimeGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-lobby-time]');
    if (!btn || !localState.room?.isHost) return;
    onlineClient.updateConfig({ config: { timePreset: btn.dataset.caturLobbyTime } }).catch((err) => showAlert(err.message));
  });
  lobbyFillBots?.addEventListener('change', () => {
    onlineClient.updateConfig({ config: { fillWithBots: lobbyFillBots.checked } }).catch((err) => {
      renderOnlineLobby(localState.room);
      showAlert(err.message);
    });
  });
  lobbyBotLevel?.addEventListener('change', () => {
    onlineClient.updateConfig({ config: { botDifficulty: lobbyBotLevel.value } }).catch((err) => {
      renderOnlineLobby(localState.room);
      showAlert(err.message);
    });
  });
  els.lobbySideGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-lobby-side]');
    if (!btn || btn.disabled || !localState.room?.isHost) return;
    sound.playWoodClick();
    onlineClient.updateConfig({ config: { sideSelection: btn.dataset.caturLobbySide } }).catch((err) => showAlert(err.message));
  });
  els.lobbyVisGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-catur-lobby-vis]');
    if (!btn || btn.disabled || !localState.room?.isHost) return;
    sound.playWoodClick();
    onlineClient.updateConfig({ visibility: btn.dataset.caturLobbyVis }).catch((err) => showAlert(err.message));
  });
  els.lobbyLeaveBtn?.addEventListener('click', async () => {
    await onlineClient.leaveRoom();
    setView('catur_setup');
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

  // --- Wire Play Events ---
  premoveToggle?.addEventListener('click', () => {
    if (localState.queuedPremove) {
      clearPremove('Premove dibatalkan.');
      board.clearSelection();
      return;
    }
    localState.premoveEnabled = !localState.premoveEnabled;
    setPremovePreference(localState.premoveEnabled);
    if (!localState.premoveEnabled) clearPremove();
    if (localState.game) renderPlayState();
  });
  els.flipBtn?.addEventListener('click', () => {
    sound.playWoodClick();
    localState.flipped = !localState.flipped;
    board.setFlipped(localState.flipped);
    renderPlayState();
    if (localState.analysisActive) {
      renderAnalysisFrame(localState.analysisPly, { playSound: false });
    }
  });

  els.themeQuickSelect?.addEventListener('change', () => {
    localState.config.boardTheme = els.themeQuickSelect.value;
    board.setTheme(localState.config.boardTheme);
  });

  els.undoBtn?.addEventListener('click', () => {
    if (localState.activeMode === 'online' || !localState.game) return;
    sound.playWoodClick();
    const plies = localState.activeMode === 'solo' && localState.game.turn === localState.humanColor ? 2 : 1;
    try {
      const restored = undoMove(localState.game, plies);
      stopTimers();
      localState.game = restored;
      localState.lastSoundMoveCount = localState.game.moveHistory.length;
      renderPlayState();
      maybeTriggerBotOrClock();
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.offerDrawBtn?.addEventListener('click', async () => {
    if (localState.activeMode !== 'online' || !localState.game) return;
    try {
      await onlineClient.sendChessAction({ type: 'OFFER_DRAW' });
      showAlert('Tawaran remis dikirim ke lawan.', 'info', 2200);
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.drawAcceptBtn?.addEventListener('click', async () => {
    if (localState.activeMode !== 'online') return;
    try {
      await onlineClient.sendChessAction({ type: 'ACCEPT_DRAW' });
    } catch (err) {
      showAlert(err.message);
    }
  });
  els.drawDeclineBtn?.addEventListener('click', async () => {
    if (localState.activeMode !== 'online') return;
    try {
      await onlineClient.sendChessAction({ type: 'DECLINE_DRAW' });
    } catch (err) {
      showAlert(err.message);
    }
  });

  els.claimThreefoldBtn?.addEventListener('click', async () => {
    if (!localState.game) return;
    if (localState.activeMode === 'online') {
      await onlineClient.sendChessAction({ type: 'CLAIM_THREEFOLD', expectedRevision: localState.game.revision }).catch((e) => showAlert(e.message));
    } else {
      const actor = localState.game.players.find((p) => p.color === localState.game.turn);
      localState.game = applyAction(localState.game, { type: 'CLAIM_THREEFOLD', actorId: actor.id }).state;
      renderPlayState();
    }
  });

  els.claimFiftyBtn?.addEventListener('click', async () => {
    if (!localState.game) return;
    if (localState.activeMode === 'online') {
      await onlineClient.sendChessAction({ type: 'CLAIM_FIFTY_MOVE', expectedRevision: localState.game.revision }).catch((e) => showAlert(e.message));
    } else {
      const actor = localState.game.players.find((p) => p.color === localState.game.turn);
      localState.game = applyAction(localState.game, { type: 'CLAIM_FIFTY_MOVE', actorId: actor.id }).state;
      renderPlayState();
    }
  });

  els.resignBtn?.addEventListener('click', () => {
    ctx.openSurrenderModal?.('catur');
  });
  els.exitBtn?.addEventListener('click', () => {
    ctx.openSurrenderModal?.('catur_exit');
  });
  els.toggleHistoryBtn?.addEventListener('click', () => {
    sound.playWoodClick();
    if (!localState.historyOpen && localState.game && localState.game.status !== 'PLAYING' && (localState.game.moveHistory?.length || 0) > 0) {
      enterAnalysisMode(localState.analysisActive ? localState.analysisPly : null);
      return;
    }
    setHistoryOpen(!localState.historyOpen);
  });
  els.minimizeHistoryBtn?.addEventListener('click', () => {
    sound.playWoodClick();
    setHistoryOpen(false);
  });
  els.rulesBtn?.addEventListener('click', () => openRulesModal('catur'));
  els.soundBtn?.addEventListener('click', () => ctx.toggleSound?.());

  els.promoButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const piece = btn.dataset.caturPromo;
      const pending = localState.pendingPromoMove;
      localState.pendingPromoMove = null;
      els.promoModal.hidden = true;
      if (pending) {
        handlePlayerMoveIntent(pending.from, pending.to, piece);
      }
    });
  });
  els.promoCancelBtn?.addEventListener('click', () => {
    localState.pendingPromoMove = null;
    els.promoModal.hidden = true;
    board.clearSelection();
  });

  els.resultAnalyzeBtn?.addEventListener('click', () => {
    sound.playWoodClick();
    enterAnalysisMode();
  });

  els.analysisResultBtn?.addEventListener('click', () => {
    sound.playWoodClick();
    stopAnalysisAutoPlay();
    if (localState.game) {
      openResultModal(localState.game);
    }
  });

  els.analysisCloseBtn?.addEventListener('click', () => {
    sound.playWoodClick();
    exitAnalysisMode({ keepHistoryOpen: false });
    if (localState.game) {
      board.setState(localState.game, {
        canInteract: false,
        allowedColor: null,
        showLegalHints: false,
        animateLastMove: false
      });
      const topColor = localState.flipped ? 'w' : 'b';
      const bottomColor = localState.flipped ? 'b' : 'w';
      renderCapturedRow(els.topCaptured, els.topMatAdv, null, topColor, localState.game);
      renderCapturedRow(els.bottomCaptured, els.bottomMatAdv, null, bottomColor, localState.game);
      renderSanList(localState.game);
    }
  });

  els.replayFirstBtn?.addEventListener('click', () => {
    stopAnalysisAutoPlay();
    renderAnalysisFrame(0, { playSound: false });
  });
  els.replayPrevBtn?.addEventListener('click', () => {
    stopAnalysisAutoPlay();
    renderAnalysisFrame(localState.analysisPly - 1, { playSound: true });
  });
  els.replayPlayBtn?.addEventListener('click', () => {
    toggleAnalysisAutoPlay();
  });
  els.replayNextBtn?.addEventListener('click', () => {
    stopAnalysisAutoPlay();
    renderAnalysisFrame(localState.analysisPly + 1, { playSound: true });
  });
  els.replayLastBtn?.addEventListener('click', () => {
    stopAnalysisAutoPlay();
    if (localState.analysis) {
      renderAnalysisFrame(localState.analysis.totalPlies, { playSound: true });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && localState.queuedPremove) {
      clearPremove('Premove dibatalkan.');
      return;
    }
    if (!localState.analysisActive || !localState.analysis) return;
    if (els.resultModal && !els.resultModal.hidden) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stopAnalysisAutoPlay();
      renderAnalysisFrame(localState.analysisPly - 1, { playSound: true });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stopAnalysisAutoPlay();
      renderAnalysisFrame(localState.analysisPly + 1, { playSound: true });
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopAnalysisAutoPlay();
      renderAnalysisFrame(0, { playSound: false });
    } else if (e.key === 'End') {
      e.preventDefault();
      stopAnalysisAutoPlay();
      renderAnalysisFrame(localState.analysis.totalPlies, { playSound: true });
    } else if (e.key === ' ') {
      e.preventDefault();
      toggleAnalysisAutoPlay();
    }
  });

  els.resultMenuBtn?.addEventListener('click', async () => {
    exitAnalysisMode({ keepHistoryOpen: false });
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
    if (localState.activeMode === 'online') {
      await onlineClient.leaveRoom();
    }
    setView('catur_setup');
  });

  els.resultRematchBtn?.addEventListener('click', async () => {
    exitAnalysisMode({ keepHistoryOpen: false });
    els.resultModal.hidden = true;
    if (localState.activeMode === 'online') {
      try {
        await onlineClient.rematch();
      } catch (err) {
        showAlert(err.message);
      }
    } else {
      startLocalGame(localState.activeMode, { isRematch: true });
    }
  });

  return {
    gameId: CATUR_GAME_ID,
    openSetup(mode = 'solo') {
      switchSetupMode(mode);
      setView('catur_setup');
    },
    setPaused(paused) {
      if (paused) clearPremove();
      board.setPaused(paused);
    },
    async confirmSurrender() {
      if (!localState.game) return;
      if (localState.activeMode === 'online') {
        await onlineClient.sendChessAction({ type: 'RESIGN' }).catch((e) => showAlert(e.message));
      } else {
        const loserColor = localState.activeMode === 'solo' ? localState.humanColor : localState.game.turn;
        const actor = localState.game.players.find((p) => p.color === loserColor) || localState.game.players[0];
        localState.game = applyAction(localState.game, { type: 'RESIGN', actorId: actor.id }).state;
        renderPlayState();
      }
    },
    async exitToMenu() {
      stopTimers();
      exitAnalysisMode({ keepHistoryOpen: false });
      clearLocalSnapshot();
      localState.analysis = null;
      localState.analysisMatchKey = null;
      localState.game = null;
      els.resultModal.hidden = true;
      if (localState.activeMode === 'online') {
        await onlineClient.leaveRoom();
      }
      setView('catur_setup');
    },
    isGamePlaying() {
      return localState.game?.status === 'PLAYING';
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
    onlineClient,
    getOnlineRoom() {
      return localState.room;
    },
    prefillJoinCode(code) {
      switchSetupMode('online_join');
      if (els.roomCodeInput) els.roomCodeInput.value = code;
      setView('catur_setup');
      els.guestName?.focus();
    },
    async cleanup() {
      stopTimers();
      exitAnalysisMode({ keepHistoryOpen: false });
      clearLocalSnapshot();
      localState.analysis = null;
      localState.analysisMatchKey = null;
      localState.game = null;
      if (onlineClient.code) {
        await onlineClient.leaveRoom();
      }
    }
  };
}
