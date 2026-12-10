import { BoardRoomError, timingSafeTokenEqual } from './roomBase.js';

const PREP_MS = 60_000;
const RECONNECT_MS = 180_000;
const INTER_GAME_MS = 20_000;
const PREFIXES = {
  'meja-memori': '/api/rooms',
  'uno-klasik': '/api/uno/rooms',
  'urut-kilat': '/api/urut-kilat/rooms',
  catur: '/api/catur/rooms',
  'ludo-kayu': '/api/ludo/rooms',
  'ular-tangga': '/api/ular-tangga/rooms',
  'sambung-kata': '/api/sambung-kata/rooms'
};
const LOBBY_ACTIONS = new Set(['config', 'ready', 'start', 'kick', 'rematch', 'next-round', 'return-to-lobby', 'request-join', 'respond-request']);

function lockedRules(spec) {
  switch (spec.gameId) {
    case 'catur': return { timePreset: spec.chessTimeControl || '10+5', sideSelection: 'RANDOM', tournamentMode: true };
    case 'meja-memori': return { cardCount: 24, peekSeconds: 3, turnSeconds: 20, skillsEnabled: true };
    case 'uno-klasik': return { variant: 'classic', gameMode: 'quick', turnSeconds: 45 };
    case 'urut-kilat': return { tileCount: 6, speedMode: 'normal' };
    case 'ludo-kayu': return { quickMode: true, endOnFirstWinner: spec.format !== 'points' };
    case 'sambung-kata': return { prefixMode: '1', turnTimerSeconds: 15, initialLives: 3, accelerateTimer: true, fillWithBots: false };
    default: return { endOnFirstWinner: spec.format !== 'points' };
  }
}

function getPlayers(room) {
  return room.state?.players || room.players;
}

function isConnected(room, playerId) {
  return [...room.listeners.values()].some((listener) => (listener.playerId || listener.viewerId) === playerId);
}

function readResult(match) {
  const { room, spec, seats } = match;
  const game = room.state || room.matchState || room;
  if (room.status !== 'finished' && game.status !== 'GAME_OVER') return null;
  const players = getPlayers(room);
  let winner = game.winnerId;
  if (spec.gameId === 'catur') {
    const color = game.winner || (match.tiebreak === 2 ? 'b' : null);
    winner = color ? players.find((player) => player.color === color)?.id : null;
  } else if (spec.gameId === 'meja-memori' || spec.gameId === 'urut-kilat') {
    winner = Number.isInteger(game.winner) ? players[game.winner]?.id : null;
  }
  const ranking = game.rankings?.length ? game.rankings : (game.placements?.length ? game.placements : (game.finishOrder || []));
  const fallback = [...(game.players || players)].sort((a, b) => {
    if (spec.gameId === 'uno-klasik') return Number(a.surrendered) - Number(b.surrendered) || a.hand.length - b.hand.length;
    return (b.score || 0) - (a.score || 0);
  }).map((player) => player.id);
  const placements = [...new Set([winner, ...ranking, ...fallback, ...players.map((p) => p.id)])]
    .map((id) => seats.find((seat) => seat.playerId === id)?.participantId).filter(Boolean);
  const winnerId = seats.find((seat) => seat.playerId === winner)?.participantId || null;
  const reason = game.resultReason === 'TIMEOUT' ? 'LAWAN_WAKTU_HABIS'
    : ['RESIGNATION', 'FORFEIT_WIN'].includes(game.resultReason) || game.endedBySurrender || room.endedBySurrender
      ? 'LAWAN_MENYERAH' : winnerId ? 'SELESAI_NORMAL' : 'TANPA_PEMENANG';
  return { winnerId, placements, reason };
}

export function createTournamentRooms(store, managers) {
  const matches = new Map();
  const byRoom = new Map();

  function createMatch(spec, now) {
    const manager = managers[spec.gameId];
    if (!manager || spec.players.length < 2) return null;
    const config = lockedRules(spec);
    const [host, ...guests] = spec.players;
    const hostSession = manager.createRoom({
      ...config, config, hostName: host.name, maxPlayers: spec.players.length, visibility: 'public'
    });
    const code = hostSession.code || hostSession.room.code;
    const room = manager.rooms.get(code);
    const seats = [{ ...hostSession, participantId: host.id }];
    try {
      for (const player of guests) {
        const guest = manager.joinRoom({ code, guestName: player.name, expectedGameId: spec.gameId });
        seats.push({ ...guest, participantId: player.id });
      }
    } finally {
      room.visibility = 'private';
    }
    for (const player of getPlayers(room)) {
      player.ready = true;
      player.connected = false;
    }
    room.tournament = {
      isTournamentRoom: true, isHost: false, hostPlayerId: null,
      tournamentCode: spec.code, matchId: spec.matchId, matchFormat: spec.matchFormat, gameNumber: 0,
      prepRemainingSecs: PREP_MS / 1000, isSealed: false
    };
    const match = {
      spec, room, code, manager, seats, prepRemaining: PREP_MS, lastTick: now,
      remaining: new Map(seats.map((seat) => [seat.playerId, RECONNECT_MS])),
      wins: new Map(), started: false, nextAt: null, tiebreak: 0, sealed: false
    };
    byRoom.set(`${PREFIXES[spec.gameId]}/${code}`, match);
    store.setManagedRoomCode(spec.code, spec.matchId, code);
    return match;
  }

  function startGame(match) {
    const { manager, code, seats, spec, room } = match;
    const { playerId, playerToken } = seats[0];
    const auth = { code, playerId, playerToken };
    room.tournament.gameNumber += 1;
    if (match.started && spec.gameId !== 'meja-memori') {
      if (match.tiebreak) room.config.timePreset = match.tiebreak === 1 ? '5+3' : 'armageddon';
      manager.rematch(auth);
    } else {
      manager.startGame(auth);
    }
    match.started = true;
    match.nextAt = null;
  }

  function finalize(match, result) {
    const score = match.seats.map((seat) => match.wins.get(seat.participantId) || 0).join('–');
    const response = store.finalizeMatchFromRoom(match.spec.code, match.spec.matchId, { ...result, score });
    if (response.ok) {
      match.sealed = true;
      match.room.tournament.isSealed = true;
      match.manager._broadcastState?.(match.room);
      match.manager._broadcast?.(match.room);
    }
  }

  function advance(match, now) {
    const elapsed = Math.max(0, now - match.lastTick);
    match.lastTick = now;
    const { room, seats, spec } = match;
    room.tournament.isPaused = spec.paused;
    if (spec.paused) {
      if (match.nextAt) match.nextAt += elapsed;
      return;
    }
    if (!match.started) {
      match.prepRemaining = Math.max(0, match.prepRemaining - elapsed);
      room.tournament.prepRemainingSecs = Math.ceil(match.prepRemaining / 1000);
      if (match.prepRemaining === 0 || seats.every((seat) => isConnected(room, seat.playerId))) {
        room.tournament.prepRemainingSecs = 0;
        startGame(match);
      } else {
        match.manager._broadcastState?.(room);
        match.manager._broadcast?.(room);
      }
      return;
    }
    const present = seats.filter((seat) => {
      if (isConnected(room, seat.playerId)) return true;
      const remaining = match.remaining.get(seat.playerId) - elapsed;
      match.remaining.set(seat.playerId, remaining);
      return remaining > 0;
    });
    if (present.length < seats.length) {
      const winnerId = present.length === 1 ? present[0].participantId : null;
      const placements = [...present, ...seats.filter((seat) => !present.includes(seat))].map((seat) => seat.participantId);
      if (spec.format !== 'points' || present.length <= 1) {
        finalize(match, { winnerId, placements, reason: winnerId ? 'LAWAN_TERPUTUS' : 'TANPA_PEMENANG' });
        return;
      }
      for (const seat of seats.filter((entry) => !present.includes(entry) && !entry.forfeited)) {
        seat.forfeited = true;
        match.manager.surrender({ code: match.code, playerId: seat.playerId, playerToken: seat.playerToken });
      }
    }
    if (match.nextAt) {
      room.tournament.interGameRemainingSecs = Math.max(0, Math.ceil((match.nextAt - now) / 1000));
      if (now >= match.nextAt) {
        startGame(match);
      } else {
        match.manager._broadcastState?.(room);
        match.manager._broadcast?.(room);
      }
      return;
    }
    const result = readResult(match);
    if (!result) return;
    if (result.winnerId) match.wins.set(result.winnerId, (match.wins.get(result.winnerId) || 0) + 1);
    if (!result.winnerId && spec.gameId === 'catur' && match.tiebreak < 2) {
      match.tiebreak += 1;
    } else if (spec.matchFormat !== 'bo3' || match.wins.get(result.winnerId) >= 2) {
      finalize(match, result);
      return;
    } else {
      match.tiebreak = 0;
      if (spec.gameId === 'catur') room.config.timePreset = spec.chessTimeControl || '10+5';
    }
    match.nextAt = now + INTER_GAME_MS;
  }

  return {
    sync(now = Date.now()) {
      if (!store.getManagedMatches) return;
      const activeKeys = new Set();
      for (const spec of store.getManagedMatches()) {
        const key = `${spec.code}/${spec.matchId}`;
        activeKeys.add(key);
        let match = matches.get(key);
        try {
          if ((!match || (match.sealed && match.code !== spec.roomCode)) && !spec.paused) {
            match = createMatch(spec, now);
            if (match) matches.set(key, match);
          }
          if (match && !match.sealed) {
            match.spec = spec;
            advance(match, now);
          }
        } catch (err) {
          console.error('Gagal memperbarui room turnamen:', err.message);
        }
      }
      for (const [key, match] of matches) {
        if (activeKeys.has(key)) continue;
        match.sealed = true;
        match.room.tournament.isSealed = true;
        if (!match.manager.rooms.has(match.code)) {
          matches.delete(key);
          byRoom.delete(`${PREFIXES[match.spec.gameId]}/${match.code}`);
        }
      }
    },

    join(code, ticket) {
      const entry = store.consumeMatchTicket?.(code, ticket);
      const match = entry && matches.get(`${entry.tournamentCode}/${entry.matchId}`);
      const seat = match?.seats.find((item) => item.participantId === entry.participantId);
      if (!seat || seat.forfeited || match.sealed || match.spec.paused) {
        throw new BoardRoomError('Tiket masuk meja turnamen tidak valid atau sudah kedaluwarsa.', 403, 'INVALID_MATCH_TICKET');
      }
      return { code, playerId: seat.playerId, playerToken: seat.playerToken, playerIndex: match.seats.indexOf(seat) };
    },

    forfeit(code, playerId, playerToken) {
      const match = [...byRoom.values()].find((entry) => entry.code === code && entry.seats.some((seat) =>
        seat.playerId === playerId && timingSafeTokenEqual(seat.playerToken, playerToken)));
      if (!match || match.sealed || match.spec.paused) {
        throw new BoardRoomError('Sesi meja turnamen tidak aktif.', 403, 'TOURNAMENT_ROOM_INACTIVE');
      }
      const seat = match.seats.find((entry) => entry.playerId === playerId);
      const others = match.seats.filter((entry) => entry !== seat && !entry.forfeited);
      if (others.length === 1) {
        finalize(match, {
          winnerId: others[0].participantId, placements: [others[0].participantId, seat.participantId], reason: 'LAWAN_MUNDUR'
        });
      } else if (!match.started) {
        throw new BoardRoomError('Tunggu pertandingan dimulai sebelum mundur dari meja poin.', 409, 'TOURNAMENT_ROOM_INACTIVE');
      } else {
        match.manager.surrender({ code, playerId, playerToken });
        seat.forfeited = true;
      }
      return { ok: true };
    },

    enforce(pathname, method) {
      if (method !== 'POST') return;
      const i = pathname.lastIndexOf('/');
      const match = byRoom.get(pathname.slice(0, i).replace(/\/([^/]+)$/, (_, code) => `/${code.toUpperCase()}`));
      if (!match) return;
      const action = pathname.slice(i + 1);
      if (LOBBY_ACTIONS.has(action)) {
        throw new BoardRoomError('Aturan meja ini dikendalikan oleh turnamen.', 403, 'SYSTEM_MANAGED_ROOM');
      }
      if (['join', 'sse-ticket', 'chat', 'voice'].includes(action)) return;
      if (match.sealed || match.spec.paused || !match.started || match.nextAt) {
        throw new BoardRoomError('Meja turnamen belum menerima aksi permainan.', 409, 'TOURNAMENT_ROOM_INACTIVE');
      }
      if (action === 'leave') {
        throw new BoardRoomError('Gunakan tombol Menyerah untuk mengakhiri pertandingan.', 409, 'TOURNAMENT_ROOM_ACTIVE');
      }
    }
  };
}
