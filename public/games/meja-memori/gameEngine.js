import {
  DEFAULT_MULTI_PLAYERS,
  DEFAULT_PEEK_SECONDS,
  DEFAULT_TURN_SECONDS,
  MISMATCH_REVEAL_MS,
  calculateMatchPoints,
  computeWinners,
  createShuffledDeck,
  findNextActivePlayer,
  normalizeCardCount,
  normalizeMaxPlayers,
  normalizePeekSeconds,
  normalizeTurnSeconds
} from '../../js/shared/rules.js?v=39';
import {
  SKILL_HINT_DURATION_MS,
  dealRandomSkills,
  getSkillDef
} from './skills.js?v=37';

const BEST_SCORE_PREFIX = 'meja-memori-solo-best-';

function loadSoloBest(cardCount) {
  try {
    const raw = localStorage.getItem(`${BEST_SCORE_PREFIX}${cardCount}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveSoloBest(cardCount, score, elapsedSec) {
  try {
    const existing = loadSoloBest(cardCount);
    const isBetter =
      !existing ||
      score > existing.score ||
      (score === existing.score && elapsedSec < existing.elapsedSec);
    if (isBetter) {
      const record = { score, elapsedSec };
      localStorage.setItem(`${BEST_SCORE_PREFIX}${cardCount}`, JSON.stringify(record));
      return { record, isNewBest: true };
    }
    return { record: existing, isNewBest: false };
  } catch {
    return { record: null, isNewBest: false };
  }
}

function pickRandomHiddenPair(deck) {
  const bySymbol = new Map();
  for (const card of deck) {
    if (!card.faceUp && card.matchedBy === null) {
      if (!bySymbol.has(card.symbolId)) bySymbol.set(card.symbolId, []);
      bySymbol.get(card.symbolId).push(card.index);
    }
  }
  const pairs = [];
  for (const indices of bySymbol.values()) {
    if (indices.length >= 2) pairs.push([indices[0], indices[1]]);
  }
  if (pairs.length === 0) return null;
  return pairs[Math.floor(Math.random() * pairs.length)];
}

export class LocalGameEngine {
  constructor({ onChange, onAudio } = {}) {
    this.onChange = onChange;
    this.onAudio = onAudio;

    this.mode = 'solo';
    this.playerCount = DEFAULT_MULTI_PLAYERS;
    this.cardCount = 16;
    this.peekSeconds = DEFAULT_PEEK_SECONDS;
    this.turnSeconds = DEFAULT_TURN_SECONDS;
    this.skillsEnabled = true;
    this.playerNames = ['Pemain 1', 'Pemain 2', 'Pemain 3', 'Pemain 4'];
    this.round = 0;
    this.startingPlayer = 0;

    this.state = null;
    this.mismatchTimer = null;
    this.peekTimer = null;
    this.peekTickTimer = null;
    this.turnTimer = null;
    this.turnTickTimer = null;
    this.hintTimer = null;
    this.clockTimer = null;
    this.startedAt = null;
    this.eventSeq = 0;
  }

  _clearTurnTimers() {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.turnTickTimer) {
      clearInterval(this.turnTickTimer);
      this.turnTickTimer = null;
    }
  }

  _clearHintTimer() {
    if (this.hintTimer) {
      clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    if (this.state) {
      for (const card of this.state.deck) {
        card.hinted = false;
      }
    }
  }

  _clearTimers() {
    if (this.mismatchTimer) {
      clearTimeout(this.mismatchTimer);
      this.mismatchTimer = null;
    }
    if (this.peekTimer) {
      clearTimeout(this.peekTimer);
      this.peekTimer = null;
    }
    if (this.peekTickTimer) {
      clearInterval(this.peekTickTimer);
      this.peekTickTimer = null;
    }
    this._clearHintTimer();
    this._clearTurnTimers();
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  _nextEventId() {
    this.eventSeq += 1;
    return this.eventSeq;
  }

  _scheduleTurnMs(turnMs) {
    this._clearTurnTimers();
    const s = this.state;
    if (!s || s.status !== 'playing' || s.resolving || turnMs <= 0) {
      if (s) {
        s.turnDurationMs = 0;
        s.turnRemainingMs = 0;
      }
      return;
    }

    const endsAt = Date.now() + turnMs;
    s.turnDurationMs = turnMs;
    s.turnRemainingMs = turnMs;

    this.turnTickTimer = setInterval(() => {
      if (!this.state || this.state !== s || s.status !== 'playing' || s.resolving) return;
      s.turnRemainingMs = Math.max(0, endsAt - Date.now());
      this._emit();
    }, 60);

    this.turnTimer = setTimeout(() => {
      this._handleTurnTimeout(s);
    }, turnMs);
  }

  _startTurnTimer(consumePenalty = false) {
    this._clearTurnTimers();
    const s = this.state;
    if (!s || s.status !== 'playing' || s.resolving || this.turnSeconds <= 0) {
      if (s) {
        s.turnDurationMs = 0;
        s.turnRemainingMs = 0;
      }
      return;
    }

    let effectiveSec = this.turnSeconds;
    if (consumePenalty && s.nextTurnPenaltySec > 0) {
      effectiveSec = Math.max(3, effectiveSec - s.nextTurnPenaltySec);
      s.nextTurnPenaltySec = 0;
    }
    this._scheduleTurnMs(Math.round(effectiveSec * 1000));
  }

  _handleTurnTimeout(targetState) {
    this._clearTurnTimers();
    if (!this.state || this.state !== targetState) return;
    if (targetState.status !== 'playing' || targetState.resolving) return;

    for (const idx of targetState.openIndices) {
      if (targetState.deck[idx] && targetState.deck[idx].matchedBy === null) {
        targetState.deck[idx].faceUp = false;
      }
    }
    targetState.openIndices = [];
    targetState.streak = 0;
    targetState.moves += 1;

    const timedOutPlayer = targetState.currentTurn;
    if (targetState.players[timedOutPlayer]?.buffs) {
      targetState.players[timedOutPlayer].buffs.doublePoints = false;
      targetState.players[timedOutPlayer].buffs.shield = false;
    }
    if (this.mode !== 'solo') {
      targetState.currentTurn = findNextActivePlayer(targetState.players, timedOutPlayer);
    }

    targetState.lastEvent = {
      id: this._nextEventId(),
      type: 'turn_timeout',
      timedOutPlayer,
      currentTurn: targetState.currentTurn
    };

    this.onAudio?.('timeout');
    this._startTurnTimer(true);
    this._emit();
  }

  _setHint(indices) {
    this._clearHintTimer();
    const s = this.state;
    if (!s) return;
    for (const idx of indices) {
      const card = s.deck[idx];
      if (card && !card.faceUp && card.matchedBy === null) {
        card.hinted = true;
      }
    }
    this.hintTimer = setTimeout(() => {
      this.hintTimer = null;
      if (!this.state || this.state !== s) return;
      for (const card of s.deck) {
        card.hinted = false;
      }
      this._emit();
    }, SKILL_HINT_DURATION_MS);
  }

  start({
    mode,
    playerCount,
    cardCount,
    peekSeconds,
    turnSeconds,
    skillsEnabled,
    playerNames,
    p1Name,
    p2Name
  }) {
    this._clearTimers();

    const nextMode = mode === 'solo' ? 'solo' : 'local_multi';
    const nextPlayerCount =
      nextMode === 'solo' ? 1 : normalizeMaxPlayers(playerCount ?? this.playerCount);
    const modeChanged = this.mode !== nextMode || this.playerCount !== nextPlayerCount;

    this.mode = nextMode;
    this.playerCount = nextPlayerCount;
    this.cardCount = normalizeCardCount(cardCount);
    this.peekSeconds =
      peekSeconds !== undefined && peekSeconds !== null
        ? normalizePeekSeconds(peekSeconds)
        : this.peekSeconds;
    this.turnSeconds =
      turnSeconds !== undefined && turnSeconds !== null
        ? normalizeTurnSeconds(turnSeconds)
        : this.turnSeconds;
    if (skillsEnabled !== undefined && skillsEnabled !== null) {
      this.skillsEnabled = Boolean(skillsEnabled);
    }

    const rawNames = Array.isArray(playerNames)
      ? playerNames
      : [p1Name, p2Name, this.playerNames[2], this.playerNames[3]];

    const players = [];
    const isSolo = this.mode === 'solo';

    if (isSolo) {
      const cleanName = String(rawNames[0] || '').trim().slice(0, 24) || 'Anda';
      this.playerNames[0] = cleanName;
      players.push({
        name: cleanName,
        score: 0,
        pairs: 0,
        maxStreak: 0,
        surrendered: false,
        skills: this.skillsEnabled ? dealRandomSkills({ isSolo: true }) : [],
        buffs: { doublePoints: false, shield: false }
      });
    } else {
      for (let i = 0; i < this.playerCount; i += 1) {
        const cleanName = String(rawNames[i] || '').trim().slice(0, 24) || `Pemain ${i + 1}`;
        this.playerNames[i] = cleanName;
        players.push({
          name: cleanName,
          score: 0,
          pairs: 0,
          maxStreak: 0,
          surrendered: false,
          skills: this.skillsEnabled ? dealRandomSkills({ isSolo: false }) : [],
          buffs: { doublePoints: false, shield: false }
        });
      }
    }

    if (modeChanged) {
      this.round = 1;
      this.startingPlayer = 0;
    } else {
      this.round += 1;
      this.startingPlayer =
        !isSolo && this.round > 1 ? (this.startingPlayer + 1) % players.length : 0;
    }

    const deck = createShuffledDeck(this.cardCount).map((c) => ({ ...c, hinted: false }));
    const hasPeek = this.peekSeconds > 0;
    const peekDurationMs = hasPeek ? Math.round(this.peekSeconds * 1000) : 0;

    if (hasPeek) {
      for (const card of deck) {
        card.faceUp = true;
      }
    }

    this.startedAt = null;
    this.state = {
      mode: this.mode,
      playerCount: players.length,
      skillsEnabled: this.skillsEnabled,
      status: hasPeek ? 'peeking' : 'playing',
      cardCount: this.cardCount,
      peekSeconds: this.peekSeconds,
      peekDurationMs,
      peekRemainingMs: peekDurationMs,
      turnSeconds: this.turnSeconds,
      turnDurationMs: 0,
      turnRemainingMs: 0,
      nextTurnPenaltySec: 0,
      round: this.round,
      currentTurn: this.startingPlayer,
      streak: 0,
      resolving: false,
      moves: 0,
      elapsedSec: 0,
      winner: null,
      winners: [],
      endedBySurrender: false,
      bestRecord: isSolo ? loadSoloBest(this.cardCount) : null,
      isNewBest: false,
      players,
      deck,
      openIndices: [],
      lastEvent: {
        id: this._nextEventId(),
        type: hasPeek ? 'peek_started' : 'game_started'
      }
    };

    if (hasPeek) {
      const endsAt = Date.now() + peekDurationMs;
      this.peekTickTimer = setInterval(() => {
        if (!this.state || this.state.status !== 'peeking') return;
        this.state.peekRemainingMs = Math.max(0, endsAt - Date.now());
        this._emit();
      }, 60);

      this.peekTimer = setTimeout(() => {
        this._finishPeek();
      }, peekDurationMs);
    } else {
      this._startTurnTimer(false);
    }

    this._emit();
    return this.getState();
  }

  _finishPeek() {
    if (this.peekTimer) {
      clearTimeout(this.peekTimer);
      this.peekTimer = null;
    }
    if (this.peekTickTimer) {
      clearInterval(this.peekTickTimer);
      this.peekTickTimer = null;
    }
    if (!this.state || this.state.status !== 'peeking') return;

    for (const card of this.state.deck) {
      card.faceUp = false;
    }
    this.state.status = 'playing';
    this.state.peekRemainingMs = 0;
    this.state.peekDurationMs = 0;
    this.state.lastEvent = {
      id: this._nextEventId(),
      type: 'peek_ended'
    };
    this.onAudio?.('flip');
    this._startTurnTimer(false);
    this._emit();
  }

  skipPeek() {
    if (this.state?.status === 'peeking') {
      this._finishPeek();
    }
  }

  reset(newCardCount, newPeekSeconds, newTurnSeconds, newSkillsEnabled) {
    return this.start({
      mode: this.mode,
      playerCount: this.playerCount,
      cardCount: newCardCount ?? this.cardCount,
      peekSeconds: newPeekSeconds ?? this.peekSeconds,
      turnSeconds: newTurnSeconds ?? this.turnSeconds,
      skillsEnabled: newSkillsEnabled ?? this.skillsEnabled,
      playerNames: this.playerNames
    });
  }

  _startClockIfNeeded() {
    if (this.mode !== 'solo' || this.startedAt !== null) return;
    this.startedAt = Date.now();
    this.clockTimer = setInterval(() => {
      if (!this.state || this.state.status !== 'playing') return;
      this.state.elapsedSec = Math.floor((Date.now() - this.startedAt) / 1000);
      this._emit();
    }, 500);
  }

  _awardMatchPair(firstIdx, secondIdx, extraEvent = {}) {
    const s = this.state;
    const actor = s.currentTurn;
    const first = s.deck[firstIdx];
    const second = s.deck[secondIdx];
    const player = s.players[actor];

    first.faceUp = true;
    second.faceUp = true;
    first.hinted = false;
    second.hinted = false;
    first.matchedBy = actor;
    second.matchedBy = actor;
    s.streak += 1;

    const basePoints = calculateMatchPoints(s.streak);
    const doubled = Boolean(player.buffs?.doublePoints);
    if (player.buffs) {
      player.buffs.doublePoints = false;
    }
    const points = doubled ? basePoints * 2 : basePoints;

    player.score += points;
    player.pairs += 1;
    if (s.streak > player.maxStreak) {
      player.maxStreak = s.streak;
    }

    s.openIndices = [];
    s.lastEvent = {
      id: this._nextEventId(),
      type: 'match',
      indices: [firstIdx, secondIdx],
      playerIndex: actor,
      points,
      doubled,
      streak: s.streak,
      ...extraEvent
    };

    const totalPairs = s.deck.length / 2;
    const totalMatched = s.players.reduce((acc, p) => acc + p.pairs, 0);

    if (totalMatched >= totalPairs) {
      s.status = 'finished';
      this._clearTimers();
      s.turnRemainingMs = 0;
      if (this.startedAt !== null) {
        s.elapsedSec = Math.max(1, Math.floor((Date.now() - this.startedAt) / 1000));
      }

      if (this.mode === 'solo') {
        s.winner = 0;
        s.winners = [0];
        const saved = saveSoloBest(s.cardCount, s.players[0].score, s.elapsedSec);
        s.bestRecord = saved.record;
        s.isNewBest = saved.isNewBest;
      } else {
        const outcome = computeWinners(s.players);
        s.winner = outcome.winner;
        s.winners = outcome.winners;
      }
      this.onAudio?.('win');
    } else {
      this.onAudio?.('match', s.streak);
      this._startTurnTimer(false);
    }
  }

  flipCard(index) {
    const s = this.state;
    if (!s || s.status !== 'playing' || s.resolving) return;
    const card = s.deck[index];
    if (!card || card.faceUp || card.matchedBy !== null) return;

    this._startClockIfNeeded();

    card.faceUp = true;
    card.hinted = false;
    s.openIndices.push(index);
    this.onAudio?.('flip');

    if (s.openIndices.length === 1) {
      s.lastEvent = {
        id: this._nextEventId(),
        type: 'card_flipped',
        cardIndex: index,
        playerIndex: s.currentTurn
      };
      this._emit();
      return;
    }

    const [firstIdx, secondIdx] = s.openIndices;
    const first = s.deck[firstIdx];
    const second = s.deck[secondIdx];
    s.moves += 1;

    if (first.symbolId === second.symbolId) {
      this._awardMatchPair(firstIdx, secondIdx);
      this._emit();
      return;
    }

    const player = s.players[s.currentTurn];
    const shieldSaved = Boolean(player.buffs?.shield);
    this._clearTurnTimers();
    s.turnRemainingMs = 0;
    s.resolving = true;
    s.lastEvent = {
      id: this._nextEventId(),
      type: 'mismatch',
      indices: [firstIdx, secondIdx],
      playerIndex: s.currentTurn,
      shieldSaved
    };
    this.onAudio?.('mismatch');
    this._emit();

    this.mismatchTimer = setTimeout(() => {
      this.mismatchTimer = null;
      if (!this.state || this.state !== s) return;
      first.faceUp = false;
      second.faceUp = false;
      s.openIndices = [];
      s.resolving = false;

      if (shieldSaved && !player.surrendered) {
        player.buffs.shield = false;
        s.lastEvent = {
          id: this._nextEventId(),
          type: 'shield_saved',
          playerIndex: s.currentTurn,
          currentTurn: s.currentTurn
        };
        this._startTurnTimer(false);
      } else {
        if (player.buffs) {
          player.buffs.doublePoints = false;
          player.buffs.shield = false;
        }
        s.streak = 0;
        if (this.mode !== 'solo') {
          s.currentTurn = findNextActivePlayer(s.players, s.currentTurn);
        }
        s.lastEvent = {
          id: this._nextEventId(),
          type: 'turn_change',
          currentTurn: s.currentTurn
        };
        this._startTurnTimer(true);
      }
      this._emit();
    }, MISMATCH_REVEAL_MS);
  }

  useSkill(skillId) {
    const s = this.state;
    if (!s || !s.skillsEnabled) throw new Error('Mode skill tidak aktif.');
    if (s.status !== 'playing') throw new Error('Skill hanya dapat dipakai saat permainan dimulai.');
    if (s.resolving) throw new Error('Tunggu kartu selesai ditutup terlebih dahulu.');

    const actorIdx = s.currentTurn;
    const player = s.players[actorIdx];
    if (!player || player.surrendered) throw new Error('Pemain ini tidak aktif.');

    const entry = player.skills.find((sk) => sk.id === skillId && !sk.used);
    if (!entry) throw new Error('Skill tidak tersedia atau sudah terpakai.');

    this._startClockIfNeeded();

    const def = getSkillDef(skillId);
    let message = `${player.name} memakai ${def?.name || skillId}!`;
    let extraEvent = {};

    if (skillId === 'radar') {
      const pair = pickRandomHiddenPair(s.deck);
      if (!pair) throw new Error('Tidak ada pasangan kartu tertutup tersisa.');
      this._setHint(pair);
      message = `${player.name} mengaktifkan Radar Pasang!`;
    } else if (skillId === 'kilas') {
      const hidden = s.deck.filter((c) => !c.faceUp && c.matchedBy === null).map((c) => c.index);
      if (hidden.length === 0) throw new Error('Tidak ada kartu tertutup tersisa.');
      for (let i = hidden.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [hidden[i], hidden[j]] = [hidden[j], hidden[i]];
      }
      this._setHint(hidden.slice(0, 4));
      message = `${player.name} memakai Kilas Meja!`;
    } else if (skillId === 'baris') {
      const hidden = s.deck.filter((c) => !c.faceUp && c.matchedBy === null).map((c) => c.index);
      if (hidden.length === 0) throw new Error('Tidak ada kartu tertutup tersisa.');
      const maxStart = Math.max(0, hidden.length - 6);
      const start = Math.floor(Math.random() * (maxStart + 1));
      this._setHint(hidden.slice(start, start + 6));
      message = `${player.name} memakai Intip Sebaris!`;
    } else if (skillId === 'magnet') {
      if (s.openIndices.length === 1) {
        const openCard = s.deck[s.openIndices[0]];
        const partner = s.deck.find(
          (c) => c.index !== openCard.index && c.symbolId === openCard.symbolId && c.matchedBy === null
        );
        if (!partner) throw new Error('Pasangan kartu tidak ditemukan.');
        this._setHint([partner.index]);
      } else {
        const pair = pickRandomHiddenPair(s.deck);
        if (!pair) throw new Error('Tidak ada pasangan tertutup tersisa.');
        this._setHint(pair);
      }
      message = `${player.name} memakai Magnet Jodoh!`;
    } else if (skillId === 'buka_pasti') {
      let firstIdx;
      let secondIdx;
      if (s.openIndices.length === 1) {
        firstIdx = s.openIndices[0];
        const openCard = s.deck[firstIdx];
        const partner = s.deck.find(
          (c) => c.index !== firstIdx && c.symbolId === openCard.symbolId && c.matchedBy === null
        );
        if (!partner) throw new Error('Pasangan kartu tidak ditemukan.');
        secondIdx = partner.index;
      } else {
        const pair = pickRandomHiddenPair(s.deck);
        if (!pair) throw new Error('Tidak ada pasangan tertutup tersisa.');
        [firstIdx, secondIdx] = pair;
      }
      entry.used = true;
      s.moves += 1;
      this._awardMatchPair(firstIdx, secondIdx, {
        viaSkill: 'buka_pasti',
        message: `${player.name} memakai Buka Pasti dan langsung cocok!`
      });
      this._emit();
      return;
    } else if (skillId === 'poin_ganda') {
      if (player.buffs.doublePoints) throw new Error('Poin Ganda 2x sudah aktif.');
      player.buffs.doublePoints = true;
      message = `${player.name} mengaktifkan Poin Ganda 2x!`;
    } else if (skillId === 'tameng') {
      if (player.buffs.shield) throw new Error('Tameng Giliran sudah aktif.');
      player.buffs.shield = true;
      message = `${player.name} memasang Tameng Giliran!`;
    } else if (skillId === 'tambah_waktu') {
      if (this.turnSeconds > 0 && s.turnRemainingMs > 0) {
        this._scheduleTurnMs(s.turnRemainingMs + 8000);
        message = `${player.name} menambah +8 detik waktu berpikir!`;
      } else {
        player.score += 5;
        message = `${player.name} memakai Tambah Waktu (Mode Bebas -> +5 poin)!`;
      }
    } else if (skillId === 'seri_instan') {
      s.streak += 2;
      message = `${player.name} memakai Seri Instan (Seri sekarang ${s.streak}x)!`;
    } else if (skillId === 'acak_posisi') {
      const hiddenCards = s.deck.filter((c) => !c.faceUp && c.matchedBy === null);
      if (hiddenCards.length < 2) throw new Error('Tidak cukup kartu tertutup untuk diacak.');
      const symbols = hiddenCards.map((c) => c.symbolId);
      for (let i = symbols.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [symbols[i], symbols[j]] = [symbols[j], symbols[i]];
      }
      hiddenCards.forEach((c, i) => {
        c.symbolId = symbols[i];
      });
      this._clearHintTimer();
      extraEvent = { shuffled: true };
      message = `${player.name} mengacak ulang seluruh kartu tertutup!`;
    } else if (skillId === 'curi_poin') {
      let topOpp = null;
      s.players.forEach((p, idx) => {
        if (idx !== actorIdx && !p.surrendered) {
          if (!topOpp || p.score > topOpp.score) topOpp = p;
        }
      });
      if (topOpp && topOpp.score > 0) {
        const stolen = Math.min(10, topOpp.score);
        topOpp.score -= stolen;
        player.score += stolen;
        message = `${player.name} mencuri ${stolen} poin dari ${topOpp.name}!`;
      } else {
        player.score += 5;
        message = `${player.name} memakai Curi Poin (skor lawan 0 -> +5 poin)!`;
      }
    } else if (skillId === 'tekanan_waktu') {
      if (this.turnSeconds > 0) {
        s.nextTurnPenaltySec = Math.min(this.turnSeconds - 3, s.nextTurnPenaltySec + 3);
        if (s.nextTurnPenaltySec < 0) s.nextTurnPenaltySec = 0;
        message = `${player.name} memasang Tekanan Waktu (-3d untuk pemain berikutnya)!`;
      } else {
        player.score += 5;
        message = `${player.name} memakai Tekanan Waktu (Mode Bebas -> +5 poin)!`;
      }
    } else {
      throw new Error('Skill tidak dikenal.');
    }

    entry.used = true;
    this.onAudio?.('skill');
    s.lastEvent = {
      id: this._nextEventId(),
      type: 'skill_used',
      skillId,
      skillName: def?.name || skillId,
      playerIndex: actorIdx,
      message,
      ...extraEvent
    };
    this._emit();
  }

  surrender(playerIndex) {
    const s = this.state;
    if (!s || (s.status !== 'playing' && s.status !== 'peeking')) return;

    const targetIdx =
      this.mode === 'solo'
        ? 0
        : Number.isInteger(playerIndex)
          ? playerIndex
          : s.currentTurn;
    const player = s.players[targetIdx];
    if (!player || player.surrendered) return;

    player.surrendered = true;
    if (player.buffs) {
      player.buffs.doublePoints = false;
      player.buffs.shield = false;
    }
    this.onAudio?.('surrender');

    if (this.mode === 'solo') {
      this._clearTimers();
      for (const card of s.deck) {
        card.faceUp = true;
        card.hinted = false;
      }
      if (this.startedAt !== null) {
        s.elapsedSec = Math.max(1, Math.floor((Date.now() - this.startedAt) / 1000));
      }
      s.status = 'finished';
      s.resolving = false;
      s.openIndices = [];
      s.peekRemainingMs = 0;
      s.peekDurationMs = 0;
      s.turnRemainingMs = 0;
      s.turnDurationMs = 0;
      s.endedBySurrender = true;
      s.winner = null;
      s.winners = [];
      s.lastEvent = {
        id: this._nextEventId(),
        type: 'surrender_end',
        surrenderedPlayer: 0
      };
      this._emit();
      return;
    }

    const activeIndices = [];
    s.players.forEach((p, idx) => {
      if (!p.surrendered) activeIndices.push(idx);
    });

    if (activeIndices.length <= 1) {
      this._clearTimers();
      for (const card of s.deck) {
        card.faceUp = true;
        card.hinted = false;
      }
      s.status = 'finished';
      s.resolving = false;
      s.openIndices = [];
      s.streak = 0;
      s.peekRemainingMs = 0;
      s.peekDurationMs = 0;
      s.turnRemainingMs = 0;
      s.turnDurationMs = 0;
      s.endedBySurrender = true;
      s.winner = activeIndices.length === 1 ? activeIndices[0] : 'draw';
      s.winners = activeIndices;
      s.lastEvent = {
        id: this._nextEventId(),
        type: 'surrender_end',
        surrenderedPlayer: targetIdx,
        winner: s.winner
      };
      this._emit();
      return;
    }

    if (targetIdx === s.currentTurn && !s.resolving) {
      if (s.status === 'playing') {
        for (const idx of s.openIndices) {
          if (s.deck[idx] && s.deck[idx].matchedBy === null) {
            s.deck[idx].faceUp = false;
          }
        }
        s.openIndices = [];
        s.streak = 0;
        s.currentTurn = findNextActivePlayer(s.players, targetIdx);
        this._startTurnTimer(true);
      } else {
        s.currentTurn = findNextActivePlayer(s.players, targetIdx);
      }
    }

    s.lastEvent = {
      id: this._nextEventId(),
      type: 'player_surrendered',
      surrenderedPlayer: targetIdx,
      currentTurn: s.currentTurn
    };
    this._emit();
  }

  getState() {
    return this.state;
  }

  restore(snapshotState) {
    this._clearTimers();
    if (
      !snapshotState ||
      typeof snapshotState !== 'object' ||
      !Array.isArray(snapshotState.deck) ||
      !Array.isArray(snapshotState.players) ||
      snapshotState.status === 'finished'
    ) {
      return false;
    }

    this.mode = snapshotState.mode === 'solo' ? 'solo' : 'local_multi';
    this.playerCount = Math.max(1, snapshotState.players.length);
    this.cardCount = Number(snapshotState.cardCount) || snapshotState.deck.length || this.cardCount;
    this.peekSeconds = Number(snapshotState.peekSeconds) || 0;
    this.turnSeconds = Number(snapshotState.turnSeconds) || 0;
    this.skillsEnabled = Boolean(snapshotState.skillsEnabled);
    this.playerNames = snapshotState.players.map((p) => p.name);
    this.round = Number(snapshotState.round) || 1;
    this.eventSeq = Math.max(this.eventSeq, Number(snapshotState.lastEvent?.id) || 0);

    const restoredDeck = snapshotState.deck.map((c) => ({
      ...c,
      faceUp: c.matchedBy !== null ? true : snapshotState.status === 'peeking',
      hinted: false
    }));

    this.state = {
      ...snapshotState,
      resolving: false,
      openIndices: [],
      deck: restoredDeck,
      players: snapshotState.players.map((p) => ({
        ...p,
        skills: Array.isArray(p.skills) ? [...p.skills] : [],
        buffs: { ...(p.buffs || {}) }
      })),
      bestRecord: this.mode === 'solo' ? loadSoloBest(this.cardCount) : null
    };

    if (this.mode === 'solo') {
      this.startedAt = Date.now() - Math.max(0, Number(this.state.elapsedSec) || 0) * 1000;
      if (this.state.status === 'playing') {
        this._startClockIfNeeded();
      }
    } else {
      this.startedAt = null;
    }

    if (this.state.status === 'peeking') {
      const rem = Math.max(350, Number(this.state.peekRemainingMs) || Math.round(this.peekSeconds * 1000) || 1200);
      const endsAt = Date.now() + rem;
      this.peekTickTimer = setInterval(() => {
        if (!this.state || this.state.status !== 'peeking') return;
        this.state.peekRemainingMs = Math.max(0, endsAt - Date.now());
        this._emit();
      }, 60);
      this.peekTimer = setTimeout(() => {
        this._finishPeek();
      }, rem);
    } else if (this.state.status === 'playing' && this.turnSeconds > 0) {
      const rem = Math.max(1500, Number(this.state.turnRemainingMs) || this.turnSeconds * 1000);
      this._scheduleTurnMs(rem);
    }

    this._emit();
    return true;
  }

  _emit() {
    if (this.state) {
      this.onChange?.(this.getState());
    }
  }

  destroy() {
    this._clearTimers();
    this.state = null;
  }
}
