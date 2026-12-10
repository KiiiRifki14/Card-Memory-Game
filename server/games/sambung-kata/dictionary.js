import { createSambungKataDictionaryDb } from './dictionaryDb.js';

let sharedDb = null;

/**
 * Mengembalikan instance singleton SQLite Dictionary DB Sambung Kata.
 */
export function getServerDictionaryDb() {
  if (!sharedDb) {
    sharedDb = createSambungKataDictionaryDb();
  }
  return sharedDb;
}

/**
 * Mengembalikan kamus aktif terindeks di memori (VERIFIED entries) yang tersinkron dengan SQLite.
 */
export function getServerDictionary() {
  return getServerDictionaryDb().dictionary;
}
