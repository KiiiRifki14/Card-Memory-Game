import { randomInt } from 'node:crypto';
import {
  BoardRoomError,
  BoardRoomManagerBase,
  generateId,
  generateSecretToken,
  normalizeRoomVisibility,
  sanitizeName
} from '../../shared/roomBase.js';

const GAME_ID = 'urut-kilat';
const GAME_NAME = 'Urut Kilat';

function boardConfig({ tileCount = 6, speedMode = 'normal' } = {}) {
  if (![4, 6, 9].includes(tileCount)) {
    throw new BoardRoomError('Jumlah ubin harus 4, 6, atau 9.', 400, 'INVALID_TILE_COUNT');
  }
  if (!['santai', 'normal', 'kilat'].includes(speedMode)) {
    throw new BoardRoomError('Tempo pola tidak valid.', 400, 'INVALID_SPEED_MODE');
  }
  return { tileCount, speedMode };
}

function clampSeats(value, fallback) {
  return Math.max(2, Math.min(4, Math.floor(Number(value) || fallback)));
}

export class SequenceRoomManager extends BoardRoomManagerBase {
  constructor({ randomTile = randomInt, ...options } = {}) {
    super({ gameId: GAME_ID, gameName: GAME_NAME, minPlayers: 2, maxPlayersCap: 4, ...options });
    this.randomTile = randomTile;
  }

  createRoom({ hostName, maxPlayers = 2, visibility = 'public', config = {} } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      throw new BoardRoomError('Kapasitas room Urut Kilat penuh.', 503, 'SERVER_FULL');
    }
    const code = this._generateRoomCode();
    const playerId = generateId('p');
    const playerToken = generateSecretToken(24);
    const now = Date.now();
    const room = {
      code,
      status: 'lobby',
      hostPlayerId: playerId,
      maxPlayers: clampSeats(maxPlayers, 2),
      visibility: normalizeRoomVisibility(visibility, 'public'),
      players: [{ id: playerId, name: sanitizeName(hostName, 'Pemain 1'), ready: true, connected: true }],
      tokens: new Map([[playerId, playerToken]]),
      listeners: new Set(),
      joinRequests: new Map(),
      disconnectTimers: new Map(),
      idempotencyCache: new Map(),
      config: boardConfig(config || {}),
      matchState: null,
      turnTimer: null,
      createdAt: now,
      updatedAt: now
    };
    this.rooms.set(code, room);
    return { code, gameId: GAME_ID, playerId, playerToken, playerIndex: 0, room: this.serializeForViewer(room, playerId) };
  }

  getRoomState({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    return this.serializeForViewer(room, playerId);
  }

  listRooms() {
    return super.listRooms().map((summary) => ({ ...summary, ...this.rooms.get(summary.code).config }));
  }

  serializeForViewer(room, viewerId) {
    const result = super.serializeForViewer(room, viewerId);
    if (result.game) {
      result.game.players = result.players.map((player, index) => ({
        ...player,
        ...room.matchState.scores[index]
      }));
    }
    return result;
  }

  sanitizeGameState({ sequence, scores, ...visible }) {
    return { ...visible, sequenceLength: sequence.length };
  }

  updateConfig({ code, playerId, playerToken, maxPlayers, visibility, config, ...settings }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Pengaturan hanya dapat diubah di lobi.', 409, 'INVALID_PHASE');
    }
    const nextMax = clampSeats(maxPlayers, room.maxPlayers);
    if (nextMax < room.players.length) {
      throw new BoardRoomError('Kursi harus cukup untuk semua pemain.', 400, 'CONFIG_INVALID');
    }
    room.config = boardConfig({ ...room.config, ...(config || settings) });
    room.maxPlayers = nextMax;
    room.visibility = normalizeRoomVisibility(visibility, room.visibility);
    this._publish(room);
    return this.serializeForViewer(room, playerId);
  }

  startGame(args) {
    return this._startMatch(args, 'lobby');
  }

  rematch(args) {
    return this._startMatch(args, 'finished');
  }

  _startMatch({ code, playerId, playerToken }, requiredStatus) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status !== requiredStatus) {
      throw new BoardRoomError('Pertandingan belum bisa dimulai.', 409, 'INVALID_PHASE');
    }
    const players = room.players.filter((p) => room.tokens.has(p.id));
    if (players.length < 2 || players.some((p) => !p.connected)) {
      throw new BoardRoomError('Minimal 2 pemain harus terhubung untuk mulai.', 409, 'MIN_PLAYERS');
    }
    room.players = players;
    room.status = 'playing';
    room.matchState = {
      ...room.config,
      currentTurn: 0,
      roundLevel: 1,
      winner: null,
      winners: [],
      endedBySurrender: false,
      sequence: Array.from({ length: 2 }, () => this.randomTile(room.config.tileCount)),
      scores: room.players.map(() => ({ score: 0, cleared: 0, lives: 2, surrendered: false }))
    };
    this._beginShowing(room);
    this._publish(room);
    return this.serializeForViewer(room, playerId);
  }

  _publish(room) {
    this._touch(room);
    this._broadcastState(room);
  }

  _after(room, delayMs, step) {
    this._clearTimeout(room.turnTimer);
    const game = room.matchState;
    room.turnTimer = this._trackTimeout(() => {
      room.turnTimer = null;
      if (room.matchState !== game || room.status !== 'playing') return;
      step(game);
      this._publish(room);
    }, delayMs);
  }

  _beginShowing(room) {
    const game = room.matchState;
    game.phase = 'showing';
    game.inputIndex = 0;
    game.litTile = -1;
    game.litErrorTile = -1;
    game.statusNote = `Perhatikan pola (${game.sequence.length} langkah)…`;
    this._after(room, 450, () => this._showStep(room, 0));
  }

  _showStep(room, index) {
    const game = room.matchState;
    const speed = { santai: 1.25, normal: 1, kilat: 0.72 }[game.speedMode];
    const progress = Math.max(0.58, 1 - (game.sequence.length - 2) * 0.04);
    game.litTile = game.sequence[index];
    this._after(room, Math.round(470 * speed * progress), () => {
      game.litTile = -1;
      if (index + 1 < game.sequence.length) {
        this._after(room, Math.round(170 * speed * progress), () => this._showStep(room, index + 1));
      } else {
        this._after(room, 80, () => {
          game.phase = 'input';
          game.statusNote = `Giliran ${room.players[game.currentTurn].name}: ulangi ${game.sequence.length} langkah`;
        });
      }
    });
  }

  _advanceTurn(room, { grow = false, surrendered = false } = {}) {
    const game = room.matchState;
    const active = game.scores.flatMap((score, index) => score.surrendered ? [] : [index]);
    if (active.length <= 1) {
      this._clearTimeout(room.turnTimer);
      room.turnTimer = null;
      room.status = 'finished';
      game.phase = 'finished';
      game.litTile = -1;
      game.litErrorTile = -1;
      game.winner = active[0] ?? 'draw';
      game.winners = active;
      game.endedBySurrender = surrendered;
      return;
    }
    if (grow) game.sequence.push(this.randomTile(game.tileCount));
    game.currentTurn = active.find((index) => index > game.currentTurn) ?? active[0];
    this._beginShowing(room);
  }

  pressTile({ code, playerId, playerToken, tileIndex }) {
    const room = this._getRoom(code);
    const index = this._requireAuth(room, playerId, playerToken);
    const game = room.matchState;
    if (game?.phase !== 'input') {
      throw new BoardRoomError('Tunggu pola selesai ditampilkan.', 409, 'NOT_INPUT_PHASE');
    }
    if (game.currentTurn !== index || game.scores[index].surrendered) {
      throw new BoardRoomError('Bukan giliran Anda.', 403, 'NOT_YOUR_TURN');
    }
    if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= game.tileCount) {
      throw new BoardRoomError('Indeks ubin tidak valid.', 400, 'INVALID_TILE');
    }

    const score = game.scores[index];
    if (tileIndex === game.sequence[game.inputIndex]) {
      game.litTile = tileIndex;
      game.inputIndex += 1;
      game.statusNote = `Langkah benar (${game.inputIndex}/${game.sequence.length})`;
      if (game.inputIndex === game.sequence.length) {
        const points = game.sequence.length * 10;
        score.score += points;
        score.cleared += 1;
        game.roundLevel += 1;
        game.phase = 'feedback';
        game.statusNote = `Tepat! +${points} poin. Bersiap pola berikutnya…`;
        this._after(room, 720, () => this._advanceTurn(room, { grow: true }));
      }
    } else {
      score.lives -= 1;
      score.surrendered = score.lives === 0;
      game.litTile = -1;
      game.litErrorTile = tileIndex;
      game.phase = 'feedback';
      game.statusNote = score.surrendered
        ? `${room.players[index].name} kehabisan nyawa!`
        : `${room.players[index].name} salah urutan. Sisa ${score.lives} nyawa.`;
      this._after(room, 850, () => this._advanceTurn(room));
    }
    this._publish(room);
    return this.serializeForViewer(room, playerId);
  }

  surrender({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (room.status !== 'playing') {
      throw new BoardRoomError('Pertandingan tidak sedang berlangsung.', 409, 'INVALID_PHASE');
    }
    this._eliminate(room, playerId);
    this._publish(room);
    return this.serializeForViewer(room, playerId);
  }

  _eliminate(room, playerId) {
    const index = room.players.findIndex((player) => player.id === playerId);
    const game = room.matchState;
    const score = game?.scores[index];
    if (room.status !== 'playing' || !score || score.surrendered) return;
    score.lives = 0;
    score.surrendered = true;
    game.statusNote = `${room.players[index].name} menyerah.`;
    if (index === game.currentTurn || game.scores.filter((p) => !p.surrendered).length <= 1) {
      this._advanceTurn(room, { surrendered: true });
    }
  }

  onPlayerSurrenderOrLeaveInGame(room, playerId) {
    const player = room.players.find((item) => item.id === playerId);
    if (!player) return;
    player.connected = false;
    room.tokens.delete(playerId);
    for (const listener of room.listeners) {
      if (listener.viewerId === playerId) room.listeners.delete(listener);
    }
    this._eliminate(room, playerId);
    const nextHost = room.players.find((item) => room.tokens.has(item.id));
    if (!nextHost) {
      this.deleteRoom(room.code);
      return;
    }
    if (room.hostPlayerId === playerId) room.hostPlayerId = nextHost.id;
    this._publish(room);
  }

  onDisconnectGraceExpired(room, playerId) {
    if (room.status === 'lobby') super.onDisconnectGraceExpired(room, playerId);
    else this.onPlayerSurrenderOrLeaveInGame(room, playerId);
  }

  returnToLobby(args) {
    const room = this._getRoom(args.code);
    this._requireHost(room, args.playerId, args.playerToken);
    room.players = room.players.filter((player) => room.tokens.has(player.id));
    return super.returnToLobby(args);
  }
}
