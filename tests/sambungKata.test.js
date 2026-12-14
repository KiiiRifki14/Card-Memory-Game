import assert from 'node:assert/strict';
import test from 'node:test';
import { createDictionaryFromText } from '../public/games/sambung-kata/dictionary.js';
import {
  computeTurnDurationMs,
  createInitialState,
  handleSurrender,
  handleTimeout,
  resolveNextPrefix,
  submitWord,
  validateWord
} from '../public/games/sambung-kata/engine.js';
import { chooseBotWord, getBotThinkDelayMs } from '../public/games/sambung-kata/bot.js';
import { getServerDictionary } from '../server/games/sambung-kata/dictionary.js';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { handleSambungKataRoutes } from '../server/games/sambung-kata/routes.js';

function twoPlayers() {
  return [
    { id: 'p1', name: 'Raka', isBot: false },
    { id: 'p2', name: 'Dina', isBot: false }
  ];
}

test('Kamus diperluas memuat >= 18.279 kata dan starterWords valid di mode 1 & 2 huruf', () => {
  const dict = getServerDictionary();
  assert.ok(dict.size >= 18279);
  assert.ok(dict.starterWords.length >= 100);
  for (const starter of dict.starterWords.slice(0, 60)) {
    assert.ok(dict.hasContinuation(starter.slice(-1), new Set([starter]), 3));
    assert.ok(dict.hasContinuation(starter.slice(-2), new Set([starter]), 4));
  }
});

test('Validasi kata, penolakan tanpa kehilangan nyawa, skor kilat, dan akselerasi timer', () => {
  const dict = getServerDictionary();
  const baseNow = 1_700_000_000_000;
  let state = createInitialState({
    mode: 'solo',
    players: twoPlayers(),
    config: { prefixMode: '1', turnTimerSeconds: 10, initialLives: 3, accelerateTimer: true },
    dictionary: dict,
    rng: () => 0.1,
    now: baseNow
  });

  assert.equal(state.phase, 'playing');
  assert.equal(state.players[0].lives, 3);

  // Salah format huruf
  const badChars = submitWord(state, { playerId: 'p1', word: 'ab12', now: baseNow + 500 }, dict);
  assert.equal(badChars.ok, false);
  assert.equal(badChars.code, 'INVALID_WORD_CHARS');
  assert.equal(badChars.state.players[0].lives, 3);
  assert.equal(badChars.state.currentTurn, 0);

  // Terlalu pendek
  const shortRes = submitWord(state, { playerId: 'p1', word: state.requiredPrefix + 'a', now: baseNow + 500 }, dict);
  assert.equal(shortRes.ok, false);
  assert.equal(shortRes.code, 'WORD_TOO_SHORT');

  // Salah awalan
  const wrongPrefix = state.requiredPrefix === 'a' ? 'b' : 'a';
  const wrongRes = submitWord(state, { playerId: 'p1', word: `${wrongPrefix}aaa`, now: baseNow + 500 }, dict);
  assert.equal(wrongRes.ok, false);
  assert.equal(wrongRes.code, 'WRONG_PREFIX');
  assert.equal(wrongRes.state.players[0].lives, 3);

  // Bukan di kamus
  const unknown = validateWord(state, `${state.requiredPrefix}qqqqqq`, dict);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'WORD_NOT_IN_DICTIONARY');

  // Kata sah < 4 detik mendapat bonus Kilat (+5) & tidak bisa diulang
  const cand1 = dict.getCandidates(state.requiredPrefix, new Set(state.usedWords), 3)[0];
  const accept1 = submitWord(state, { playerId: 'p1', word: cand1, now: baseNow + 1500 }, dict);
  assert.equal(accept1.ok, true);
  assert.equal(accept1.speedBonus, true);
  assert.ok(accept1.points >= 15);
  state = accept1.state;
  assert.equal(state.currentTurn, 1);

  // Duplikat ditolak jika cocok prefixnya
  if (cand1.startsWith(state.requiredPrefix)) {
    const dupRes = submitWord(state, { playerId: 'p2', word: cand1, now: baseNow + 3000 }, dict);
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.code, 'WORD_ALREADY_USED');
  }

  // Akselerasi timer menurunkan durasi setiap 5 giliran sukses sampai lantai 6 dtk
  assert.equal(computeTurnDurationMs({ turnTimerSeconds: 10, accelerateTimer: true }, 0), 10000);
  assert.equal(computeTurnDurationMs({ turnTimerSeconds: 10, accelerateTimer: true }, 5), 9000);
  assert.equal(computeTurnDurationMs({ turnTimerSeconds: 10, accelerateTimer: true }, 25), 6000);
  assert.equal(computeTurnDurationMs({ turnTimerSeconds: 10, accelerateTimer: false }, 25), 10000);
});

test('Dead-end protection otomatis mengganti kata pemantik saat akhiran buntu', () => {
  const miniDict = createDictionaryFromText('meja\naaaa\naaab\naaac\nzooz\n');
  let state = createInitialState({
    mode: 'local_multi',
    players: twoPlayers(),
    config: { prefixMode: '2', turnTimerSeconds: 15, initialLives: 3 },
    dictionary: miniDict,
    rng: () => 0,
    now: 1000
  });
  // Paksa starter ke kata berakhiran "oz" lewat state manual
  state = {
    ...state,
    currentWord: 'meja',
    requiredPrefix: 'aa',
    usedWords: ['meja', 'aaaa', 'aaab', 'aaac']
  };
  const customDict = createDictionaryFromText('meja\naaaz\nbola\nlama\n');
  state.usedWords = ['meja'];
  const res = submitWord(state, { playerId: 'p1', word: 'aaaz', now: 2000 }, customDict, () => 0);
  assert.equal(res.ok, true);
  // Tidak ada kata lain berakhiran/diawali 'az' setelah 'aaaz' -> dead-end reset!
  assert.equal(res.deadEndReset, true);
  assert.notEqual(res.state.currentWord, 'aaaz');
});

test('Timeout mengurangi nyawa hingga eliminasi & refresh kata setelah 2 timeout beruntun', () => {
  const dict = getServerDictionary();
  let state = createInitialState({
    mode: 'local_multi',
    players: twoPlayers(),
    config: { prefixMode: '1', turnTimerSeconds: 10, initialLives: 2 },
    dictionary: dict,
    rng: () => 0.25,
    now: 1000
  });
  const firstWord = state.currentWord;

  // Timeout p1 (sisa 1 nyawa)
  let t1 = handleTimeout(state, { now: 12000 }, dict, () => 0.7);
  assert.equal(t1.changed, true);
  assert.equal(t1.state.players[0].lives, 1);
  assert.equal(t1.state.currentTurn, 1);

  // Timeout p2 (timeout ke-2 beruntun pada kata sama -> kata diganti)
  let t2 = handleTimeout(t1.state, { now: 23000 }, dict, () => 0.7);
  assert.equal(t2.changed, true);
  assert.equal(t2.state.players[1].lives, 1);
  assert.notEqual(t2.state.currentWord, firstWord);
  assert.equal(t2.state.currentTurn, 0);

  // Timeout p1 ke-2 -> gugur -> p2 menang
  let t3 = handleTimeout(t2.state, { now: 34000 }, dict, () => 0.7);
  assert.equal(t3.state.phase, 'finished');
  assert.equal(t3.state.winnerId, 'p2');
  assert.equal(t3.state.players[0].alive, false);
  assert.deepEqual(t3.state.placements, ['p2', 'p1']);
});

test('Surrender dan Bot AI bekerja sesuai tingkat kesulitan', () => {
  const dict = getServerDictionary();
  const state = createInitialState({
    mode: 'solo',
    players: [
      { id: 'p1', name: 'Raka', isBot: false },
      { id: 'bot1', name: 'Bot Kayu', isBot: true }
    ],
    config: { prefixMode: '2', botDifficulty: 'cerdas', initialLives: 3 },
    dictionary: dict,
    rng: () => 0.2,
    now: 1000
  });

  const botPick = chooseBotWord(state, dict, 'cerdas', () => 0.3);
  assert.ok(botPick && botPick.startsWith(state.requiredPrefix));
  const delay = getBotThinkDelayMs('cerdas', 15000, () => 0.5);
  assert.ok(delay >= 900 && delay < 15000);

  const sur = handleSurrender(state, { playerId: 'p1', now: 2000 });
  assert.equal(sur.changed, true);
  assert.equal(sur.state.phase, 'finished');
  assert.equal(sur.state.winnerId, 'bot1');
  assert.equal(sur.state.endedBySurrender, true);
});

test('SambungKataRoomManager & routes menangani room privat, submit word, rematch, dan returnToLobby', async (t) => {
  const dictDb = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: true });
  const manager = new SambungKataRoomManager({ dictionaryDb: dictDb, rng: () => 0.25 });
  t.after(() => {
    manager.dispose();
    dictDb.close();
  });
  const prefix = '/api/sambung-kata/rooms';

  const request = async (method, pathname, body = {}) => {
    let response;
    const handled = await handleSambungKataRoutes({
      sambungKataRoomManager: manager,
      req: { headers: {} },
      res: {},
      url: new URL(pathname, 'http://localhost'),
      pathname,
      method,
      sendJson: (_res, status, data) => { response = { status, ...data }; },
      readJsonBody: async () => body
    });
    assert.equal(handled, true);
    return response;
  };

  const host = await request('POST', prefix, {
    hostName: 'Raka',
    maxPlayers: 3,
    visibility: 'private',
    config: { prefixMode: '1', turnTimerSeconds: 15, initialLives: 3, fillWithBots: true }
  });
  assert.equal(host.status, 201);
  const roomPath = `${prefix}/${host.code}`;

  // Privat ACC flow
  await assert.rejects(request('POST', `${roomPath}/join`, { guestName: 'Dina' }), { code: 'PRIVATE_ROOM' });
  const reqJoin = await request('POST', `${roomPath}/request-join`, { guestName: 'Dina' });
  await request('POST', `${roomPath}/respond-request`, { ...host, ...reqJoin, accept: true });
  const guest = await request('POST', `${roomPath}/request-status`, reqJoin);
  assert.equal(guest.status, 'approved');

  // Update config di lobi
  const updated = await request('POST', `${roomPath}/config`, {
    ...host,
    config: { prefixMode: '1', turnTimerSeconds: 10, initialLives: 2, fillWithBots: true }
  });
  assert.equal(updated.room.config.turnTimerSeconds, 10);

  // Guest menekan Siap lalu Host memulai dengan fillWithBots (2 human + 1 bot = 3 kursi)
  await request('POST', `${roomPath}/ready`, { ...guest, ready: true });
  const started = await request('POST', `${roomPath}/start`, host);
  assert.equal(started.room.status, 'playing');
  assert.equal(started.room.game.players.length, 3);
  assert.equal(Object.hasOwn(started.room.game, 'usedWords'), false);

  // Bukan giliran guest ditolak
  await assert.rejects(request('POST', `${roomPath}/word`, { ...guest, word: 'apel' }), { code: 'NOT_YOUR_TURN' });

  // Host kirim kata valid
  const dict = getServerDictionary();
  const validWord = dict.getCandidates(started.room.game.requiredPrefix, new Set([started.room.game.currentWord]), 3)[0];
  const played = await request('POST', `${roomPath}/word`, { ...host, word: validWord });
  assert.equal(played.room.game.currentTurn, 1);
  assert.ok(played.room.game.players[0].score >= 10);

  // Surrender berturut-turut sampai game selesai -> rematch -> returnToLobby
  await request('POST', `${roomPath}/surrender`, guest);
  const ended = await request('POST', `${roomPath}/surrender`, host);
  assert.equal(ended.room.status, 'finished');

  const rematched = await request('POST', `${roomPath}/rematch`, host);
  assert.equal(rematched.room.status, 'playing');

  const returned = await request('POST', `${roomPath}/return-to-lobby`, host);
  assert.equal(returned.room.status, 'lobby');
  assert.equal(returned.room.players.length, 2);
});

test('Mode awalan smart memilih 2 huruf saat akhiran umum (>= 20 kata) dan turun ke 1 huruf saat langka', () => {
  const dict = getServerDictionary();
  const used = new Set();
  assert.equal(resolveNextPrefix('toge', { prefixMode: 'smart' }, dict, used), 'ge');
  assert.equal(resolveNextPrefix('kelasi', { prefixMode: 'smart' }, dict, used), 'si');
  assert.equal(resolveNextPrefix('rumah', { prefixMode: 'smart' }, dict, used), 'h');
  assert.equal(resolveNextPrefix('nyanyi', { prefixMode: 'smart' }, dict, used), 'i');

  const state = createInitialState({
    mode: 'solo',
    players: twoPlayers(),
    config: { prefixMode: 'smart' },
    dictionary: dict,
    rng: () => 0.1,
    now: 1000
  });
  assert.equal(state.config.prefixMode, 'smart');
  const nextRes = submitWord(
    { ...state, currentWord: 'toge', requiredPrefix: 'ge', usedWords: ['toge'] },
    { playerId: 'p1', word: 'gelas', now: 2000 },
    dict
  );
  // 'gelas' berakhiran 'as' -> cek apakah di kamus >= 20 kata berawalan 'as'
  const expectedTail = resolveNextPrefix('gelas', { prefixMode: 'smart' }, dict, new Set(['toge', 'gelas']));
  assert.equal(nextRes.ok, true);
  assert.equal(nextRes.state.requiredPrefix, expectedTail);
});

test('Keamanan input Sambung Kata menolak payload XSS, SQL, non-string, dan kata > 24 huruf tanpa mengurangi nyawa', () => {
  const dict = getServerDictionary();
  const baseState = createInitialState({
    mode: 'solo',
    players: twoPlayers(),
    config: { prefixMode: '1', initialLives: 3 },
    dictionary: dict,
    rng: () => 0.1,
    now: 1000
  });

  for (const xssOrSql of ['<script>alert(1)</script>', "' OR 1=1--", 'meja;DROP']) {
    const res = submitWord(baseState, { playerId: 'p1', word: xssOrSql, now: 1500 }, dict);
    assert.equal(res.ok, false);
    assert.ok(['INVALID_WORD_CHARS', 'WORD_TOO_LONG'].includes(res.code));
    assert.equal(res.state.players[0].lives, 3);
    assert.equal(res.state.currentTurn, 0);
  }

  const tooLong = submitWord(baseState, { playerId: 'p1', word: 'a'.repeat(30), now: 1500 }, dict);
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, 'WORD_TOO_LONG');
  assert.equal(tooLong.state.players[0].lives, 3);

  const nonString = validateWord(baseState, { evil: true }, dict);
  assert.equal(nonString.ok, false);
  assert.equal(nonString.code, 'WORD_TOO_LONG');
});
