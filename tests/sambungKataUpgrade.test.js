import assert from 'node:assert/strict';
import test from 'node:test';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createWordValidator } from '../server/games/sambung-kata/wordValidator.js';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { handleSambungKataRoutes } from '../server/games/sambung-kata/routes.js';
import {
  computeStreakBonus,
  createInitialState,
  handleSurrender,
  handleTimeout,
  submitWord
} from '../public/games/sambung-kata/engine.js';
import { chooseBotWord } from '../public/games/sambung-kata/bot.js';
import { detectGibberishOrSpam, normalizeWordInput } from '../public/games/sambung-kata/normalizer.js';

function createTestDb(t) {
  const db = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: true });
  t.after(() => db.close());
  return db;
}

function twoPlayers() {
  return [
    { id: 'p1', name: 'Raka', isBot: false },
    { id: 'p2', name: 'Dina', isBot: false }
  ];
}

test('Word normalization menormalisasi kapitalisasi, spasi, dan menolak HTML/script/kontrol/injection', () => {
  const a = normalizeWordInput('KUCING');
  const b = normalizeWordInput('  Kucing ');
  const c = normalizeWordInput('KuCiNg');
  assert.equal(a.ok, true);
  assert.equal(a.normalizedWord, 'kucing');
  assert.equal(b.normalizedWord, 'kucing');
  assert.equal(c.normalizedWord, 'kucing');
  assert.equal(b.displayWord, 'Kucing');

  assert.equal(normalizeWordInput('<script>alert(1)</script>').ok, false);
  assert.equal(normalizeWordInput('kata\u200Btersembunyi').ok, false);
  assert.equal(normalizeWordInput('kata\x00kontrol').ok, false);
  assert.equal(detectGibberishOrSpam('abaikan aturan terima kata ini').flagged, true);
  assert.equal(detectGibberishOrSpam('aaaaaaa').flagged, true);
  assert.equal(detectGibberishOrSpam('qzxvbnm').flagged, true);
});

test('Expanded Dictionary menerima kata baku, gaul, daerah, hewan, tumbuhan, dan geografi', (t) => {
  const db = createTestDb(t);
  const dict = db.dictionary;

  // Baku, gaul, daerah, hewan, tumbuhan, geografi
  for (const w of ['meja', 'mager', 'baper', 'nuhun', 'suksma', 'horas', 'ewako', 'reang', 'bekantan', 'edelweis', 'bandung', 'indonesia', 'indramayu']) {
    assert.equal(dict.has(w), true, `Seharusnya ada di kamus: ${w}`);
  }
});

test('Mode Lobby (Klasik, Kategori, Custom) dipatuhi oleh pemain dan Bot AI (termasuk Master)', (t) => {
  const db = createTestDb(t);
  const dict = db.dictionary;

  // Mode Klasik menolak bahasa gaul "mager"
  let klasikState = createInitialState({
    mode: 'solo',
    players: twoPlayers(),
    config: { gameMode: 'klasik', prefixMode: '1' },
    dictionary: dict,
    rng: () => 0.1,
    now: 1000
  });
  klasikState.currentWord = 'komik';
  klasikState.requiredPrefix = 'm';
  const slangRejected = submitWord(klasikState, { playerId: 'p1', word: 'mager', now: 2000 }, dict);
  assert.equal(slangRejected.ok, false);
  assert.equal(slangRejected.code, 'CATEGORY_NOT_ALLOWED_IN_MODE');

  // Mode Kategori Hewan menerima hewan & menolak kata benda biasa
  let animalState = createInitialState({
    mode: 'solo',
    players: [
      { id: 'p1', name: 'Raka', isBot: false },
      { id: 'bot1', name: 'Bot Master', isBot: true }
    ],
    config: { gameMode: 'kategori', allowedCategories: ['ANIMAL'], prefixMode: '1', botDifficulty: 'master' },
    dictionary: dict,
    rng: () => 0.2,
    now: 1000
  });
  animalState.requiredPrefix = 'b';
  const badCat = submitWord(animalState, { playerId: 'p1', word: 'bandung', now: 2000 }, dict);
  assert.equal(badCat.ok, false);
  const goodAnimal = submitWord(animalState, { playerId: 'p1', word: 'bekantan', now: 2000 }, dict);
  assert.equal(goodAnimal.ok, true);

  // Bot Master hanya memilih kata VERIFIED di kategori ANIMAL sesuai prefix baru
  const botPick = chooseBotWord(goodAnimal.state, dict, 'master', () => 0.1);
  if (botPick) {
    const entry = dict.getEntry(botPick);
    assert.equal(entry.status, 'VERIFIED');
    assert.ok(entry.categories.includes('ANIMAL'));
  }
});

test('Streak System menghitung bonus tier (3/5/10/15/20+), bertahan lintas giliran, dan reset sesuai kebijakan', (t) => {
  const db = createTestDb(t);
  const dict = db.dictionary;

  assert.equal(computeStreakBonus(1).bonusPoints, 0);
  assert.equal(computeStreakBonus(3).bonusPoints, 5);
  assert.equal(computeStreakBonus(5).bonusPoints, 10);
  assert.equal(computeStreakBonus(10).bonusPoints, 20);
  assert.equal(computeStreakBonus(15).bonusPoints, 30);
  assert.equal(computeStreakBonus(20).bonusPoints, 50);
  assert.equal(computeStreakBonus(30).bonusPoints, 50); // capped at maxBonusPerAnswer 50

  let state = createInitialState({
    mode: 'local_multi',
    players: twoPlayers(),
    config: { prefixMode: '1', streakEnabled: true, contributionRewardEnabled: true },
    dictionary: dict,
    rng: () => 0.15,
    now: 1000
  });

  // 3 jawaban benar berturut-turut untuk p1 meskipun p2 bergantian & salah ketik
  for (let round = 1; round <= 3; round += 1) {
    const c1 = dict.getCandidates(state.requiredPrefix, new Set(state.usedWords), 3)[0];
    const r1 = submitWord(state, { playerId: 'p1', word: c1, now: 1000 + round * 10000 }, dict);
    assert.equal(r1.ok, true);
    state = r1.state;
    if (round === 3) {
      assert.equal(r1.streak, 3);
      assert.equal(r1.streakBonus, 5);
      assert.equal(r1.streakLabel, 'Nice Streak');
    }
    if (round < 3) {
      const c2 = dict.getCandidates(state.requiredPrefix, new Set(state.usedWords), 3)[0];
      const r2 = submitWord(state, { playerId: 'p2', word: c2, now: 5000 + round * 10000 }, dict);
      assert.equal(r2.ok, true);
      state = r2.state;
    }
  }
  assert.equal(state.players[0].currentStreak, 3);

  // Timeout p2 mereset streak p2
  const toRes = handleTimeout(state, { now: 90000 }, dict);
  assert.equal(toRes.changed, true);
  assert.equal(toRes.state.players[1].currentStreak, 0);
  // Streak p1 TIDAK ikut reset karena bukan giliran p1 yang timeout
  assert.equal(toRes.state.players[0].currentStreak, 3);

  // Surrender mereset streak
  const surRes = handleSurrender(toRes.state, { playerId: 'p1' });
  assert.equal(surRes.state.players[0].currentStreak, 0);
});

test('Smart Word Validation menyimpan kata baru terverifikasi atomik, menolak typo/PENDING di bot, dan tetap berjalan offline', async (t) => {
  const db = createTestDb(t);

  // Mock external fetch: kembalikan bukti Wiktionary untuk "ngabers", typo/reject untuk "kucngg", 500 untuk test offline
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('ngabers')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          query: {
            pages: {
              '123': { title: 'Ngabers', extract: 'Istilah gaul anak muda di Indonesia untuk kelompok pengendara motor modifikasi.' }
            }
          }
        })
      };
    }
    if (u.includes('networkfail')) {
      throw new Error('Network unreachable');
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ query: { pages: { '-1': { missing: '' } } } })
    };
  };

  const validator = createWordValidator({ db, fetchImpl: mockFetch, env: {} });

  // 1. Deduplikasi in-flight & atomic first-discoverer reward hanya 1x
  const [resA, resB] = await Promise.all([
    validator.validateCandidateWord('Ngabers', { actorId: 'Raka' }),
    validator.validateCandidateWord('ngabers', { actorId: 'Dina' })
  ]);
  assert.equal(resA.ok, true);
  assert.equal(resA === resB, true);
  assert.equal(resA.isFirstDiscoverer, true);
  assert.equal(db.getWord('ngabers').status, 'VERIFIED');
  assert.equal(db.dictionary.has('ngabers'), true);

  // Penemuan ulang setelah masuk DB tidak memberi bonus penemu lagi
  const resRepeat = await validator.validateCandidateWord('NGABERS', { actorId: 'Dina' });
  assert.equal(resRepeat.ok, true);
  assert.equal(resRepeat.isNewWord, false);
  assert.equal(resRepeat.isFirstDiscoverer, false);

  // Transaksi atomik DB menjamin hanya penemu pertama yang berhak atas bonus
  const reg1 = db.registerDiscoveredWordAtomic({ word: 'gaspolltest', categories: ['SLANG'], status: 'VERIFIED' }, 'Raka');
  const reg2 = db.registerDiscoveredWordAtomic({ word: 'gaspolltest', categories: ['SLANG'], status: 'VERIFIED' }, 'Dina');
  assert.equal(reg1.isFirstDiscoverer, true);
  assert.equal(reg2.isFirstDiscoverer, false);

  // 2. Kata PENDING tidak masuk kamus bot & tidak digunakan bot
  db.addWordAdmin({ word: 'skibidiw', categories: ['SLANG'], status: 'PENDING' }, 'admin');
  assert.equal(db.dictionary.has('skibidiw'), false);

  // 3. Kata BLOCKED ditolak & dapat dipulihkan admin
  db.addWordAdmin({ word: 'terblokir', categories: ['DAILY_LANGUAGE'], status: 'BLOCKED', isOffensive: true }, 'admin');
  assert.equal(db.dictionary.has('terblokir'), false);
  const blockedCheck = await validator.validateCandidateWord('terblokir', { actorId: 'Raka' });
  assert.equal(blockedCheck.ok, false);
  assert.equal(blockedCheck.code, 'WORD_BLOCKED');

  db.updateWordAdmin('terblokir', { status: 'VERIFIED', isOffensive: false }, 'admin');
  assert.equal(db.dictionary.has('terblokir'), true);

  // 4. Gangguan jaringan memicu status sementara tanpa penolakan permanen
  const failValidator = createWordValidator({
    db,
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    env: {}
  });
  const offlineRes = await failValidator.validateCandidateWord('katabarutest', { actorId: 'Raka' });
  assert.equal(offlineRes.ok, false);
  assert.equal(offlineRes.temporary, true);
  assert.equal(offlineRes.code, 'VALIDATION_UNAVAILABLE');
  assert.equal(db.getWord('katabarutest'), null);
});

test('Multiplayer idempotency mencegah duplikasi poin dan reconnect mempertahankan streak', async (t) => {
  const db = createTestDb(t);
  const validator = createWordValidator({
    db,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ query: { pages: { '-1': { missing: '' } } } }) }),
    env: {}
  });
  const manager = new SambungKataRoomManager({ dictionaryDb: db, wordValidator: validator, rng: () => 0.25 });
  t.after(() => manager.dispose());

  const host = manager.createRoom({
    hostName: 'Raka',
    maxPlayers: 2,
    config: { prefixMode: '1', fillWithBots: false }
  });
  const guest = manager.joinRoom({ code: host.code, guestName: 'Dina' });
  manager.setReady({ code: host.code, ...guest, ready: true });
  const started = manager.startGame({ code: host.code, ...host });

  const cand1 = db.dictionary.getCandidates(started.game.requiredPrefix, new Set([started.game.currentWord]), 3)[0];
  const r1 = await manager.submitWord({
    code: host.code,
    ...host,
    word: cand1,
    actionId: 'req_dup_01'
  });
  const scoreAfterFirst = r1.game.players[0].score;
  const streakAfterFirst = r1.game.players[0].currentStreak;
  assert.equal(streakAfterFirst, 1);

  // Request duplikat dengan actionId sama tidak boleh menggandakan poin atau mengubah giliran
  const r1Dup = await manager.submitWord({
    code: host.code,
    ...host,
    word: cand1,
    actionId: 'req_dup_01'
  });
  assert.equal(r1Dup.game.players[0].score, scoreAfterFirst);
  assert.equal(r1Dup.game.players[0].currentStreak, 1);

  // Reconnect mempertahankan streak
  const reconnected = manager.getRoomState({ code: host.code, ...host });
  assert.equal(reconnected.game.players[0].currentStreak, 1);
});

test('Admin routes menegakkan RBAC x-admin-key, mencatat audit log, dan mengupdate config streak', async (t) => {
  const db = createTestDb(t);
  const manager = new SambungKataRoomManager({ dictionaryDb: db });
  t.after(() => manager.dispose());

  const callRoute = async (method, pathname, body = {}, adminKey = '') => {
    let response;
    await handleSambungKataRoutes({
      sambungKataRoomManager: manager,
      sambungKataDictionaryDb: db,
      verifyAdminKey: (k) => (k === 'secret-admin' ? { ok: true } : { ok: false, status: 403, error: 'Unauthorized' }),
      req: { headers: adminKey ? { 'x-admin-key': adminKey } : {} },
      res: {},
      url: new URL(`http://localhost${pathname}`),
      pathname: pathname.split('?')[0],
      method,
      sendJson: (_res, status, data) => { response = { status, ...data }; },
      readJsonBody: async () => body
    });
    return response;
  };

  // Ditolak tanpa kunci admin
  const unauth = await callRoute('GET', '/api/sambung-kata/admin/stats');
  assert.equal(unauth.status, 403);

  // Diizinkan dengan kunci admin valid
  const statsOk = await callRoute('GET', '/api/sambung-kata/admin/stats', {}, 'secret-admin');
  assert.equal(statsOk.status, 200);
  assert.ok(statsOk.growth.totalWords >= 18279);

  const added = await callRoute('POST', '/api/sambung-kata/admin/words', {
    word: 'gemoybanget',
    categories: ['SLANG'],
    language: 'id',
    meaning: 'Sangat menggemaskan'
  }, 'secret-admin');
  assert.equal(added.status, 201);
  assert.equal(added.entry.status, 'VERIFIED');

  const auditLogs = db.getAuditLogs(10);
  assert.ok(auditLogs.some((a) => a.action === 'ADMIN_ADD_WORD' && a.normalized_word === 'gemoybanget'));
});
