import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFeedbackStore } from '../server/shared/feedbackStore.js';
import { createTournamentStore } from '../server/shared/tournamentStore.js';
import { attachDurableAppStores } from '../server/shared/durableAppStores.js';

function fakeAppPool() {
  const tournaments = new Map();
  const feedback = new Map();
  return {
    tournaments,
    feedback,
    async query(sql, params = []) {
      if (sql.includes('SELECT payload FROM public.meja_main_feedback')) {
        const rows = [...feedback.values()]
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          .map((payload) => ({ payload }));
        return { rows };
      }
      if (sql.includes('SELECT payload FROM public.meja_main_tournaments')) {
        const rows = [...tournaments.values()]
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          .map((payload) => ({ payload }));
        return { rows };
      }
      if (sql.includes('INSERT INTO public.meja_main_feedback')) {
        for (const item of JSON.parse(params[0] || '[]')) {
          feedback.set(item.id, item);
        }
        return { rows: [] };
      }
      if (sql.includes('DELETE FROM public.meja_main_feedback')) {
        feedback.delete(params[0]);
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO public.meja_main_tournaments')) {
        for (const item of JSON.parse(params[0] || '[]')) {
          tournaments.set(item.code, item);
        }
        return { rows: [] };
      }
      if (sql.includes('DELETE FROM public.meja_main_tournaments')) {
        tournaments.delete(params[0]);
        return { rows: [] };
      }
      return { rows: [] };
    }
  };
}

test('attachDurableAppStores menjadi no-op aman bila tidak ada connectionString', async () => {
  const handle = await attachDurableAppStores({});
  assert.equal(handle.enabled, false);
  await handle.flush();
  await handle.close();
});

test('attachDurableAppStores menghidrasi dan menyinkronkan feedback & turnamen ke PostgreSQL', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mejamain-appstores-'));
  const pool = fakeAppPool();
  pool.feedback.set('fb_seed', {
    id: 'fb_seed',
    category: 'saran',
    name: 'Lama',
    displayName: 'Lama',
    message: 'Masukan lama dari database',
    jawabanUtama: 'Masukan lama dari database',
    createdAt: 1700000000000
  });
  pool.tournaments.set('OLD999', {
    code: 'OLD999',
    title: 'Turnamen Lama',
    gameId: 'catur',
    visibility: 'public',
    status: 'registration',
    version: 3,
    hostToken: 'host_secret',
    participants: [],
    matches: [],
    createdAt: 1700000000000,
    updatedAt: 1700000005000
  });

  const feedbackStore = createFeedbackStore({
    storePath: path.join(dir, 'feedback.jsonl'),
    adminKey: 'admin123'
  });
  const tournamentStore = createTournamentStore({
    storePath: path.join(dir, 'tournaments.json'),
    adminKey: 'admin123'
  });

  const handle = await attachDurableAppStores({ pool, feedbackStore, tournamentStore });
  try {
    assert.equal(handle.enabled, true);
    assert.equal(feedbackStore.list().some((item) => item.id === 'fb_seed'), true);
    assert.equal(tournamentStore.listPublic().tournaments.some((item) => item.code === 'OLD999'), true);

    const fbRes = feedbackStore.submit({ category: 'saran', name: 'Rifki', message: 'Kamus makin ngebut!' });
    assert.equal(fbRes.ok, true);

    const tRes = tournamentStore.createTournament({
      title: 'Piala Uji Fase 2',
      game: 'catur',
      maxPlayers: 8
    });
    assert.equal(tRes.ok, true);
    const createdCode = tRes.code;

    await handle.flush();
    assert.equal(pool.feedback.has(fbRes.entry.id), true);
    assert.equal(pool.tournaments.has(createdCode), true);

    // Pastikan delete sinkron ke DB
    const delFb = feedbackStore.remove(fbRes.entry.id);
    assert.equal(delFb, true);
    const delT = tournamentStore.deleteTournament(createdCode, { hostToken: tRes.hostToken });
    assert.equal(delT.ok, true);
    await handle.flush();
    assert.equal(pool.feedback.has(fbRes.entry.id), false);
    assert.equal(pool.tournaments.has(createdCode), false);
  } finally {
    await handle.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
