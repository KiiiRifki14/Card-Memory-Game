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
  respondToWild4,
  sanitizeViewerState,
  startUnoRound,
  surrenderPlayer,
  timeoutPlayerTurn
} from './engine.js';
import { sound } from '../../js/core/sound.js';

export class UnoLocalRunner {
  constructor({ onStateChange, onError, autoPenaltyDelayMs = 2000, botDelayMs = 1150, turnTimeoutMs = 20_000 } = {}) {
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.autoPenaltyDelayMs = autoPenaltyDelayMs;
    this.botDelayMs = botDelayMs;
    this.turnTimeoutMs = turnTimeoutMs;

    this.state = null;
    this.humanId = 'human';
    this.timers = new Set();
    this.botTimer = null;
    this.botCatchTimer = null;
    this.autoPenaltyTimer = null;
    this.humanTurnTimer = null;
    this.humanTurnKey = '';
    this.turnEndsAt = 0;
    this.lastSoundEventId = 0;
  }

  _clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.botTimer = null;
    this.botCatchTimer = null;
    this.autoPenaltyTimer = null;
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

  _playEventSfx(ev) {
    if (!ev || ev.id === this.lastSoundEventId) return;
    this.lastSoundEventId = ev.id;
    switch (ev.type) {
      case 'uno_call':
        sound.playUnoCall();
        break;
      case 'uno_catch':
        sound.playUnoCatch();
        break;
      case 'round_over':
      case 'game_over':
      case 'game_over_surrender':
        sound.playWin();
        break;
      case 'draw2':
      case 'wild4':
      case 'stack_draw2':
      case 'stack_wild4':
      case 'stack_penalty':
      case 'challenge_fail':
      case 'challenge_success':
        sound.playPenaltyDraw();
        break;
      case 'skip':
      case 'reverse':
      case 'wild':
      case 'turn_timeout':
        sound.playActionCard(ev.type === 'turn_timeout' ? 'skip' : ev.type);
        break;
      case 'play':
      case 'draw_playable':
      case 'draw_pass':
        sound.playCardSlide();
        break;
      default:
        break;
    }
  }

  _buildViewState() {
    if (!this.state) return null;
    const view = sanitizeViewerState(this.state, this.humanId);
    const activePhases = new Set(['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4']);
    const isHumanTurn =
      activePhases.has(this.state.status) &&
      !this.state.pendingAutoPenalty &&
      this.state.players[this.state.currentPlayerIndex]?.id === this.humanId;

    view.turnDurationMs = this.turnTimeoutMs;
    view.turnRemainingMs =
      isHumanTurn && this.turnEndsAt > 0 ? Math.max(0, this.turnEndsAt - Date.now()) : 0;
    return view;
  }

  _emitAndSchedule() {
    if (!this.state) return;
    this._scheduleNext();
    this._playEventSfx(this.state.lastEvent);
    this.onStateChange?.(this._buildViewState());
  }

  _scheduleNext() {
    if (!this.state) return;
    const activePhases = new Set(['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4']);
    if (!activePhases.has(this.state.status)) {
      this._clearTimers();
      return;
    }

    // Deferred classic/strict penalty catch window (2000ms for ALL victims: human & bot)
    if (this.state.pendingAutoPenalty) {
      this._clearHumanTurnTimer();
      if (!this.autoPenaltyTimer) {
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (this.autoPenaltyTimer !== timer) return;
          this.autoPenaltyTimer = null;
          if (!this.state || !this.state.pendingAutoPenalty) return;

          executePendingAutoPenalty(this.state);
          this._emitAndSchedule();
        }, this.autoPenaltyDelayMs);
        this.autoPenaltyTimer = timer;
        this.timers.add(timer);
      }
      return;
    }

    // Schedule Bot catch if Human forgot UNO
    if (this.state.unoVulnerablePlayerId === this.humanId) {
      if (!this.botCatchTimer) {
        const delay = 2000 + Math.floor(Math.random() * 650);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (this.botCatchTimer !== timer) return;
          this.botCatchTimer = null;
          if (!this.state || this.state.unoVulnerablePlayerId !== this.humanId) return;
          const catcher = this.state.players.find((p) => p.isBot && !p.surrendered);
          if (!catcher) return;
          try {
            catchUno(this.state, catcher.id, this.humanId);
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

    const actor = this.state.players[this.state.currentPlayerIndex];
    if (!actor || !actor.isBot || actor.surrendered) {
      if (this.botTimer) {
        clearTimeout(this.botTimer);
        this.timers.delete(this.botTimer);
        this.botTimer = null;
      }
      // Schedule per-turn countdown timer for the human player
      if (actor && !actor.isBot && !actor.surrendered && this.turnTimeoutMs > 0) {
        const turnKey = `${this.state.roundNumber}:${this.state.status}:${this.state.currentPlayerIndex}:${actor.id}`;
        if (this.humanTurnKey !== turnKey || !this.humanTurnTimer) {
          this._clearHumanTurnTimer();
          this.humanTurnKey = turnKey;
          this.turnEndsAt = Date.now() + this.turnTimeoutMs;
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            if (this.humanTurnTimer !== timer) return;
            this.humanTurnTimer = null;
            this.humanTurnKey = '';
            this.turnEndsAt = 0;
            if (!this.state) return;
            const cur = this.state.players[this.state.currentPlayerIndex];
            if (!cur || cur.id !== actor.id || cur.surrendered) return;
            const nowKey = `${this.state.roundNumber}:${this.state.status}:${this.state.currentPlayerIndex}:${cur.id}`;
            if (nowKey !== turnKey) return;

            timeoutPlayerTurn(this.state, actor.id, Math.random, { deferAutoPenalty: true });
            this._emitAndSchedule();
          }, this.turnTimeoutMs);
          this.humanTurnTimer = timer;
          this.timers.add(timer);
        }
      } else {
        this._clearHumanTurnTimer();
      }
      return;
    }

    this._clearHumanTurnTimer();

    if (this.botTimer) return;
    const extraUnoWait = this.state.unoVulnerablePlayerId ? Math.max(this.botDelayMs, this.autoPenaltyDelayMs) : 0;
    const lastType = this.state.lastEvent?.type || '';
    const dramaticTypes = new Set([
      'skip',
      'opener_skip',
      'reverse',
      'opener_reverse',
      'draw2',
      'opener_draw2',
      'wild4',
      'stack_draw2',
      'stack_wild4',
      'stack_penalty',
      'uno_catch',
      'challenge_success',
      'challenge_fail'
    ]);
    const dramaticPad = dramaticTypes.has(lastType) ? Math.round(this.botDelayMs * 0.65) : 0;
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
    if (!actor || !actor.isBot || actor.surrendered) return;

    const action = decideBotAction(this.state, actor.id);
    if (!action) return;

    try {
      if (action.type === 'color') {
        chooseWildColor(this.state, actor.id, action.color, Math.random, { deferAutoPenalty: true });
      } else if (action.type === 'playDrawn') {
        playDrawnCard(this.state, actor.id, Math.random, { deferAutoPenalty: true });
      } else if (action.type === 'keep') {
        keepDrawnCard(this.state, actor.id);
      } else if (action.type === 'challengeResponse') {
        respondToWild4(this.state, actor.id, action.action);
      } else if (action.type === 'draw') {
        drawOneCard(this.state, actor.id);
      } else if (action.type === 'play') {
        if (action.callUnoFirst) {
          callUno(this.state, actor.id);
        }
        playCard(this.state, actor.id, action.cardId, Math.random, { deferAutoPenalty: true });
      }
      this._emitAndSchedule();
    } catch (err) {
      this.onError?.(err.message);
    }
  }

  start({ playerName = 'Anda', seatCount = 4, gameMode = 'quick', wildDraw4Rule = 'challenge', allowStacking = false } = {}) {
    this._clearTimers();
    this.lastSoundEventId = 0;

    const count = Math.max(2, Math.min(4, Number(seatCount) || 4));
    const players = [{ id: this.humanId, name: playerName || 'Anda', isBot: false }];
    for (let i = 1; i < count; i += 1) {
      players.push({ id: `bot_${i}`, name: `Bot ${i}`, isBot: true });
    }

    this.state = createUnoMatch({
      players,
      config: { gameMode, wildDraw4Rule, allowStacking }
    });
    startUnoRound(this.state, Math.random, { rotateDealer: false });
    this._emitAndSchedule();
  }

  getViewerState() {
    return this._buildViewState();
  }

  playCard(cardId) {
    if (!this.state) return;
    playCard(this.state, this.humanId, cardId, Math.random, { deferAutoPenalty: true });
    this._emitAndSchedule();
  }

  chooseColor(color) {
    if (!this.state) return;
    chooseWildColor(this.state, this.humanId, color, Math.random, { deferAutoPenalty: true });
    this._emitAndSchedule();
  }

  drawCard() {
    if (!this.state) return;
    drawOneCard(this.state, this.humanId);
    this._emitAndSchedule();
  }

  resolveDrawn(decision) {
    if (!this.state) return;
    if (decision === 'play') {
      playDrawnCard(this.state, this.humanId, Math.random, { deferAutoPenalty: true });
    } else {
      keepDrawnCard(this.state, this.humanId);
    }
    this._emitAndSchedule();
  }

  respondChallenge(action, cardId = null) {
    if (!this.state) return;
    respondToWild4(this.state, this.humanId, action, { cardId });
    this._emitAndSchedule();
  }

  callUno() {
    if (!this.state) return;
    const res = callUno(this.state, this.humanId);
    if (res.called) {
      this._emitAndSchedule();
    }
  }

  catchUno(targetId = null) {
    if (!this.state) return;
    catchUno(this.state, this.humanId, targetId);
    this._emitAndSchedule();
  }

  nextRound() {
    if (!this.state || this.state.status !== 'ROUND_OVER') return;
    startUnoRound(this.state, Math.random, { rotateDealer: true });
    this._emitAndSchedule();
  }

  surrender() {
    if (!this.state) return;
    this._clearTimers();
    surrenderPlayer(this.state, this.humanId);
    this._emitAndSchedule();
  }

  stop() {
    this._clearTimers();
    this.state = null;
  }
}
