import {
  callUno,
  catchUno,
  chooseWildColor,
  createUnoMatch,
  decideBotAction,
  drawOneCard,
  executePendingAutoPenalty,
  keepDrawnCard,
  playCard,
  playDrawnCard,
  releasePendingUnoHold,
  respondToWild4,
  sanitizeViewerState,
  startUnoRound,
  surrenderPlayer,
  timeoutPlayerTurn
} from './engine.js?v=40';

const ACTIVE_PHASES = new Set(['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4']);

function createBrowserCryptoRng() {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    return () => {
      globalThis.crypto.getRandomValues(buf);
      return buf[0] / 0x100000000;
    };
  }
  return Math.random;
}

export class UnoLocalRunner {
  constructor({ onStateChange, onError, autoPenaltyDelayMs = 2000, botDelayMs = 1150, turnTimeoutMs = 20_000, rng = createBrowserCryptoRng() } = {}) {
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.autoPenaltyDelayMs = autoPenaltyDelayMs;
    this.botDelayMs = botDelayMs;
    this.turnTimeoutMs = turnTimeoutMs;
    this.rng = rng;

    this.state = null;
    this.humanId = 'human';
    this.passAndPlay = false;
    this.revealedPlayerId = null;
    this.timers = new Set();
    this.botTimer = null;
    this.botTurnKey = '';
    this.botCatchTimer = null;
    this.autoPenaltyTimer = null;
    this.unoHoldTimer = null;
    this.humanTurnTimer = null;
    this.humanTurnKey = '';
    this.turnEndsAt = 0;
  }

  _clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.botTimer = null;
    this.botTurnKey = '';
    this.botCatchTimer = null;
    this.autoPenaltyTimer = null;
    this.unoHoldTimer = null;
    this.humanTurnTimer = null;
    this.humanTurnKey = '';
    this.turnEndsAt = 0;
  }

  _clearHumanTurnTimer() {
    if (this.humanTurnTimer) {
      clearTimeout(this.humanTurnTimer);
      this.timers.delete(this.humanTurnTimer);
      this.humanTurnTimer = null;
    }
    this.humanTurnKey = '';
    this.turnEndsAt = 0;
  }

  _clearBotTurnTimer() {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.timers.delete(this.botTimer);
      this.botTimer = null;
    }
    this.botTurnKey = '';
  }

  _turnKey(actor) {
    const { roundNumber, status, discardPile } = this.state;
    return `${roundNumber}:${status}:${actor.id}:${discardPile.at(-1)?.id || ''}`;
  }

  _buildViewState() {
    if (!this.state) return null;
    const active = ACTIVE_PHASES.has(this.state.status);
    const currentPlayer = this.state.players[this.state.currentPlayerIndex];
    const viewerId = this.passAndPlay ? this.revealedPlayerId : this.humanId;
    const view = sanitizeViewerState(this.state, viewerId);
    view.viewerPlayerId = viewerId;
    view.handoffPending = this.passAndPlay && active && !viewerId;
    view.passAndPlay = this.passAndPlay;
    const isHumanTurn =
      active &&
      !this.state.pendingAutoPenalty &&
      !this.state.pendingUnoHold &&
      currentPlayer?.id === viewerId &&
      !currentPlayer?.finished &&
      !currentPlayer?.eliminated;

    const effectiveTurnMs =
      this.state.config && Number.isFinite(this.state.config.turnSeconds)
        ? this.state.config.turnSeconds * 1000
        : this.turnTimeoutMs;
    view.turnDurationMs = effectiveTurnMs;
    view.turnRemainingMs =
      isHumanTurn && effectiveTurnMs > 0 && this.turnEndsAt > 0 ? Math.max(0, this.turnEndsAt - Date.now()) : 0;
    return view;
  }

  _emitAndSchedule() {
    if (!this.state) return;
    if (this.passAndPlay && (!ACTIVE_PHASES.has(this.state.status) ||
        this.revealedPlayerId !== this.state.players[this.state.currentPlayerIndex]?.id)) {
      this.revealedPlayerId = null;
    }
    this._scheduleNext();
    this.onStateChange?.(this._buildViewState());
  }

  _scheduleNext() {
    if (!this.state) return;
    if (!ACTIVE_PHASES.has(this.state.status)) {
      this._clearTimers();
      return;
    }

    // Deferred classic/strict/gali penalty catch window (2000ms for ALL victims: human & bot)
    if (this.state.pendingAutoPenalty) {
      this._clearHumanTurnTimer();
      this._clearBotTurnTimer();
      if (!this.autoPenaltyTimer) {
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (this.autoPenaltyTimer !== timer) return;
          this.autoPenaltyTimer = null;
          if (!this.state || !this.state.pendingAutoPenalty) return;

          executePendingAutoPenalty(this.state, this.rng);
          this._emitAndSchedule();
        }, this.autoPenaltyDelayMs);
        this.autoPenaltyTimer = timer;
        this.timers.add(timer);
      }
      return;
    }

    // Hold self-continuation (Skip Everyone / A=2 Skip/Reverse) briefly so Catch UNO works
    if (this.state.pendingUnoHold) {
      this._clearHumanTurnTimer();
      this._clearBotTurnTimer();
      if (!this.unoHoldTimer) {
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (this.unoHoldTimer !== timer) return;
          this.unoHoldTimer = null;
          if (!this.state || !this.state.pendingUnoHold) return;

          releasePendingUnoHold(this.state);
          this._emitAndSchedule();
        }, this.autoPenaltyDelayMs);
        this.unoHoldTimer = timer;
        this.timers.add(timer);
      }
    } else if (this.unoHoldTimer) {
      clearTimeout(this.unoHoldTimer);
      this.timers.delete(this.unoHoldTimer);
      this.unoHoldTimer = null;
    }

    // Schedule Bot catch if any opponent (typically Human) forgot UNO
    const humanVuln = Array.isArray(this.state.unoVulnerablePlayerIds)
      ? this.state.unoVulnerablePlayerIds.includes(this.humanId)
      : this.state.unoVulnerablePlayerId === this.humanId;
    if (humanVuln && !this.passAndPlay) {
      if (!this.botCatchTimer) {
        const delay = 2000 + Math.floor(Math.random() * 650);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (this.botCatchTimer !== timer) return;
          this.botCatchTimer = null;
          const stillVuln = Array.isArray(this.state?.unoVulnerablePlayerIds)
            ? this.state.unoVulnerablePlayerIds.includes(this.humanId)
            : this.state?.unoVulnerablePlayerId === this.humanId;
          if (!this.state || !stillVuln) return;
          const catcher = this.state.players.find(
            (p) => p.isBot && !p.surrendered && !p.finished && !p.eliminated
          );
          if (!catcher) return;
          try {
            catchUno(this.state, catcher.id, this.humanId, this.rng);
            this._emitAndSchedule();
          } catch {
            // Window closed just before timer fired
          }
        }, delay);
        this.botCatchTimer = timer;
        this.timers.add(timer);
      }
    } else if (this.botCatchTimer) {
      clearTimeout(this.botCatchTimer);
      this.timers.delete(this.botCatchTimer);
      this.botCatchTimer = null;
    }

    if (this.state.pendingUnoHold) {
      return;
    }

    const actor = this.state.players[this.state.currentPlayerIndex];
    const effectiveTurnMs =
      this.state.config && Number.isFinite(this.state.config.turnSeconds)
        ? this.state.config.turnSeconds * 1000
        : this.turnTimeoutMs;
    if (!actor || !actor.isBot || actor.surrendered || actor.finished || actor.eliminated) {
      this._clearBotTurnTimer();
      // Schedule per-turn countdown timer for the human player
      if (actor && !actor.isBot && !actor.surrendered && !actor.finished && !actor.eliminated && effectiveTurnMs > 0 &&
          (!this.passAndPlay || this.revealedPlayerId === actor.id)) {
        const turnKey = this._turnKey(actor);
        if (this.humanTurnKey !== turnKey || !this.humanTurnTimer) {
          this._clearHumanTurnTimer();
          this.humanTurnKey = turnKey;
          this.turnEndsAt = Date.now() + effectiveTurnMs;
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            if (this.humanTurnTimer !== timer) return;
            this.humanTurnTimer = null;
            this.humanTurnKey = '';
            this.turnEndsAt = 0;
            if (!this.state) return;
            const cur = this.state.players[this.state.currentPlayerIndex];
            if (!cur || cur.id !== actor.id || cur.surrendered || cur.finished) return;
            const nowKey = this._turnKey(cur);
            if (nowKey !== turnKey) return;

            timeoutPlayerTurn(this.state, actor.id, this.rng, { deferAutoPenalty: true });
            this._emitAndSchedule();
          }, effectiveTurnMs);
          this.humanTurnTimer = timer;
          this.timers.add(timer);
        }
      } else {
        this._clearHumanTurnTimer();
      }
      return;
    }

    this._clearHumanTurnTimer();

    const turnKey = this._turnKey(actor);
    if (this.botTimer && this.botTurnKey === turnKey) return;
    this._clearBotTurnTimer();
    this.botTurnKey = turnKey;
    const extraUnoWait = this.state.unoVulnerablePlayerId ? Math.max(this.botDelayMs, this.autoPenaltyDelayMs) : 0;
    const lastEv = this.state.lastEvent || {};
    const lastType = lastEv.type || '';
    const dramaticTypes = new Set([
      'skip',
      'skip_everyone',
      'opener_skip',
      'reverse',
      'opener_reverse',
      'draw2',
      'draw4',
      'opener_draw2',
      'wild4',
      'wild_plus',
      'stack_draw2',
      'stack_draw4',
      'stack_wild4',
      'stack_wild_reverse4',
      'stack_wild_plus',
      'stack_penalty',
      'discard_all',
      'mercy_eliminated',
      'player_finished',
      'uno_catch',
      'challenge_success',
      'challenge_fail'
    ]);
    let dramaticPad = 0;
    if (this.botDelayMs >= 300) {
      if (lastType === 'wild_roulette_resolved' || lastType === 'wild_gali_resolved') {
        const revealedLen = Array.isArray(lastEv.revealedCards)
          ? lastEv.revealedCards.length
          : lastEv.drawnCount || 1;
        dramaticPad = Math.min(4600, 1200 + Math.min(revealedLen, 8) * 420);
      } else if (lastType === 'seven_swap' || lastType === 'zero_pass') {
        dramaticPad = 1850;
      } else if (dramaticTypes.has(lastType)) {
        const drawnCount = Number(lastEv.drawnCount) || 0;
        const drawExtra = drawnCount > 1 ? Math.min(1400, drawnCount * 140) : 0;
        dramaticPad = Math.round(this.botDelayMs * 0.65) + drawExtra;
      }
    }
    const dealPad = (this.state.eventSeq || 0) <= 1 && this.botDelayMs >= 500 ? 1300 : 0;
    const delayMs = Math.max(
      extraUnoWait,
      this.botDelayMs + dramaticPad + dealPad + Math.floor(Math.random() * 350)
    );

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.botTimer !== timer) return;
      this.botTimer = null;
      this._executeBotStep();
    }, delayMs);
    this.botTimer = timer;
    this.timers.add(timer);
  }

  _executeBotStep() {
    if (!this.state) return;
    const actor = this.state.players[this.state.currentPlayerIndex];
    if (!actor || !actor.isBot || actor.surrendered || actor.finished) return;

    const action = decideBotAction(this.state, actor.id, this.rng);
    if (!action) return;

    try {
      if (action.type === 'color') {
        chooseWildColor(this.state, actor.id, action.color, this.rng, { deferAutoPenalty: true });
      } else if (action.type === 'playDrawn') {
        playDrawnCard(this.state, actor.id, this.rng, { deferAutoPenalty: true });
      } else if (action.type === 'keep') {
        keepDrawnCard(this.state, actor.id);
      } else if (action.type === 'challengeResponse') {
        respondToWild4(this.state, actor.id, action.action, { cardId: action.cardId || null }, this.rng);
      } else if (action.type === 'draw') {
        drawOneCard(this.state, actor.id, this.rng);
      } else if (action.type === 'play') {
        if (action.callUnoFirst) {
          callUno(this.state, actor.id);
        }
        playCard(this.state, actor.id, action.cardId, this.rng, { deferAutoPenalty: true });
      }
      this._emitAndSchedule();
    } catch (err) {
      this.onError?.(err.message);
    }
  }

  start({
    playerName = 'Anda',
    playerNames,
    seatCount = 4,
    variant = 'classic',
    deckType = 'classic',
    gameMode = 'quick',
    wildDraw4Rule = 'challenge',
    allowStacking = false,
    initialHandSize = 7,
    finishMode = 'first_win',
    turnSeconds = 20,
    mercyLimit = 0,
    enable07Rules = false,
    enableJumpIn = false,
    manualSevenSwap = false,
    plusCardScale = 100,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty,
    preserveWins = false
  } = {}) {
    this._clearTimers();
    this.lastSoundEventId = 0;
    this.passAndPlay = Array.isArray(playerNames);
    this.revealedPlayerId = null;

    const prevWinsById = new Map(
      preserveWins && this.state?.players?.length
        ? this.state.players.map((p) => [p.id, p.wins || 0])
        : []
    );

    const count = Math.max(2, Math.min(6, Number(seatCount) || 4));
    const safeFinishMode = count < 3 && finishMode === 'last_loser' ? 'first_win' : finishMode;
    const players = Array.from({ length: count }, (_, i) => {
      const isBot = !this.passAndPlay && i > 0;
      const id = i === 0 ? this.humanId : isBot ? `bot_${i}` : `local_${i}`;
      const name = this.passAndPlay ? playerNames[i] || `Pemain ${i + 1}` : isBot ? `Bot ${i}` : playerName || 'Anda';
      return { id, name, isBot, wins: prevWinsById.get(id) || 0 };
    });

    this.state = createUnoMatch({
      players,
      config: {
        variant,
        deckType,
        gameMode,
        wildDraw4Rule,
        allowStacking,
        initialHandSize,
        finishMode: safeFinishMode,
        turnSeconds,
        mercyLimit,
        enable07Rules,
        enableJumpIn: enableJumpIn && !this.passAndPlay,
        manualSevenSwap,
        plusCardScale,
        pointTarget,
        drawMode,
        stackingRule,
        openingCardRule,
        unoPenalty,
        maxStackPenalty
      }
    });
    startUnoRound(this.state, this.rng, { rotateDealer: false });
    this._emitAndSchedule();
  }

  getViewerState() {
    return this._buildViewState();
  }

  restart(preserveWins = false) {
    if (!this.state) return;
    const { config, players } = this.state;
    this.start({
      ...config,
      playerName: players[0].name,
      playerNames: this.passAndPlay ? players.map((p) => p.name) : undefined,
      seatCount: players.length,
      preserveWins
    });
  }

  revealHand() {
    if (!this.passAndPlay || !this.state || !ACTIVE_PHASES.has(this.state.status)) return;
    this.revealedPlayerId = this.state.players[this.state.currentPlayerIndex]?.id || null;
    this._emitAndSchedule();
  }

  _actionPlayer() {
    if (!this.passAndPlay) return this.humanId;
    if (this.revealedPlayerId) return this.revealedPlayerId;
    throw new Error('Serahkan perangkat dan buka kartu sebelum bermain.');
  }

  playCard(cardId, swapTargetId) {
    if (!this.state) return;
    playCard(this.state, this._actionPlayer(), cardId, this.rng, { deferAutoPenalty: true, swapTargetId });
    this._emitAndSchedule();
  }

  chooseColor(color) {
    if (!this.state) return;
    chooseWildColor(this.state, this._actionPlayer(), color, this.rng, { deferAutoPenalty: true });
    this._emitAndSchedule();
  }

  drawCard() {
    if (!this.state) return;
    drawOneCard(this.state, this._actionPlayer(), this.rng);
    this._emitAndSchedule();
  }

  resolveDrawn(decision, swapTargetId) {
    if (!this.state) return;
    if (decision === 'play') {
      playDrawnCard(this.state, this._actionPlayer(), this.rng, { deferAutoPenalty: true, swapTargetId });
    } else {
      keepDrawnCard(this.state, this._actionPlayer());
    }
    this._emitAndSchedule();
  }

  respondChallenge(action, cardId = null) {
    if (!this.state) return;
    respondToWild4(this.state, this._actionPlayer(), action, { cardId }, this.rng);
    this._emitAndSchedule();
  }

  callUno() {
    if (!this.state) return;
    const res = callUno(this.state, this._actionPlayer());
    if (res.called) {
      this._emitAndSchedule();
    }
  }

  catchUno(targetId = null) {
    if (!this.state) return;
    catchUno(this.state, this._actionPlayer(), targetId, this.rng);
    this._emitAndSchedule();
  }

  nextRound() {
    if (!this.state || this.state.status !== 'ROUND_OVER') return;
    this.revealedPlayerId = null;
    startUnoRound(this.state, this.rng, { rotateDealer: true });
    this._emitAndSchedule();
  }

  surrender() {
    if (!this.state) return;
    const playerId = this._actionPlayer();
    this._clearTimers();
    surrenderPlayer(this.state, playerId, this.rng);
    this._emitAndSchedule();
  }

  restore(snapshotState) {
    if (!snapshotState || !Array.isArray(snapshotState.players)) return;
    this._clearTimers();
    this.state = snapshotState;
    this.passAndPlay = snapshotState.players.every((p) => !p.isBot);
    this.revealedPlayerId = null;
    this._emitAndSchedule();
  }

  stop() {
    this._clearTimers();
    this.state = null;
  }
}
