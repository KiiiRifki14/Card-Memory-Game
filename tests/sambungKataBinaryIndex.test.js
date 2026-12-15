import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createDictionaryFromEntries, matchesModeConfig } from '../public/games/sambung-kata/dictionary.js';
import { decodeBinaryIndex, encodeBinaryIndex } from '../public/games/sambung-kata/binaryIndex.js';

const SAMPLE_ENTRIES = [
  { word: 'makan', normalizedWord: 'makan', categories: ['STANDARD_ID'], language: 'id', isSlang: false, isProperNoun: false, status: 'VERIFIED' },
  { word: 'masak', normalizedWord: 'masak', categories: ['STANDARD_ID', 'FOOD'], language: 'id', isSlang: false, isProperNoun: false, status: 'VERIFIED' },
  { word: 'ngabuburit', normalizedWord: 'ngabuburit', categories: ['DAILY_LANGUAGE', 'REGIONAL'], language: 'su', isSlang: false, isProperNoun: false, status: 'VERIFIED' },
  { word: 'gokil', normalizedWord: 'gokil', categories: ['SLANG'], language: 'id', isSlang: true, isProperNoun: false, status: 'VERIFIED' },
  { word: 'jakarta', normalizedWord: 'jakarta', categories: ['CITY', 'GEOGRAPHY'], language: 'id', isSlang: false, isProperNoun: true, status: 'VERIFIED' },
  { word: 'air mata', normalizedWord: 'air mata', categories: ['STANDARD_ID'], language: 'id', isSlang: false, isProperNoun: false, status: 'VERIFIED' },
  { word: 'abu-abu', normalizedWord: 'abu-abu', categories: ['STANDARD_ID', 'COLOR'], language: 'id', isSlang: false, isProperNoun: false, status: 'VERIFIED' },
  { word: 'pendingword', normalizedWord: 'pendingword', categories: ['STANDARD_ID'], language: 'id', isSlang: false, isProperNoun: false, status: 'PENDING' },
  { word: 'kasarword', normalizedWord: 'kasarword', categories: ['STANDARD_ID'], language: 'id', isSlang: false, isProperNoun: false, isOffensive: true, status: 'VERIFIED' }
];

test('SKBI v1 encode/decode menjaga paritas penuh terhadap createDictionaryFromEntries & matchesModeConfig', () => {
  const legacyDict = createDictionaryFromEntries(SAMPLE_ENTRIES);
  const rawBin = encodeBinaryIndex(SAMPLE_ENTRIES, {
    exportedAt: '2026-12-14T10:00:00.000Z',
    lastSeq: 42
  });
  const gz = gzipSync(Buffer.from(rawBin));
  const roundTrip = new Uint8Array(gunzipSync(gz));
  // Uji juga slice dengan byteOffset ganjil agar alignment handling teruji
  const unaligned = new Uint8Array(roundTrip.byteLength + 1);
  unaligned.set(roundTrip, 1);
  const idx = decodeBinaryIndex(unaligned.subarray(1));

  assert.equal(idx.size, legacyDict.size);
  assert.equal(idx.meta.lastSeq, 42);
  assert.equal(idx.has('pendingword'), false);
  assert.equal(idx.has('kasarword'), false);

  const configs = [
    null,
    { gameMode: 'klasik', allowMultiWord: false, allowHyphen: false },
    { gameMode: 'santai', allowMultiWord: true, allowHyphen: true },
    { gameMode: 'kategori', allowedCategories: ['COLOR', 'FOOD'], allowMultiWord: true, allowHyphen: true },
    { gameMode: 'bebas', allowSlang: false, allowRegional: false, allowGeography: false, allowProperNoun: false, allowMultiWord: true, allowHyphen: true },
    { gameMode: 'custom', allowedCategories: ['CITY', 'DAILY_LANGUAGE'], allowRegional: true, allowProperNoun: true }
  ];

  for (const rawWord of ['makan', 'masak', 'ngabuburit', 'gokil', 'jakarta', 'air mata', 'abu-abu', 'tidakada']) {
    const legacyEntry = legacyDict.getEntry(rawWord);
    assert.equal(idx.has(rawWord), legacyDict.has(rawWord));
    const wordIdx = idx.findIndex(rawWord);
    for (const cfg of configs) {
      const expected = legacyEntry ? matchesModeConfig(legacyEntry, cfg) : false;
      assert.equal(idx.hasWord(rawWord, cfg), expected, `Mismatch untuk "${rawWord}" dengan config ${JSON.stringify(cfg)}`);
      if (wordIdx !== -1) {
        assert.equal(idx.matchesMode(wordIdx, cfg), expected);
      }
    }
  }

  // Cek prefix 1 huruf dan 2 huruf termasuk kata berspasi/tanda hubung pada alphaOnly
  assert.deepEqual(
    new Set(idx.findByPrefix('a', { gameMode: 'bebas', allowMultiWord: true, allowHyphen: true })),
    new Set(['air mata', 'abu-abu'])
  );
  assert.deepEqual(
    new Set(idx.findByPrefix('ma', { gameMode: 'klasik' })),
    new Set(['makan', 'masak'])
  );
  assert.equal(idx.countByPrefix('ma', { gameMode: 'klasik' }), 2);
});
