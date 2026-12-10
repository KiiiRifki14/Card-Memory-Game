import fs from 'node:fs';
import { createDictionaryFromText } from '../../../public/games/sambung-kata/dictionary.js';

let cachedDictionary = null;

/**
 * Memuat kamus kanonik Sambung Kata dari public/games/sambung-kata/words.txt (sekali per proses).
 */
export function getServerDictionary() {
  if (!cachedDictionary) {
    const wordsUrl = new URL('../../../public/games/sambung-kata/words.txt', import.meta.url);
    const rawText = fs.readFileSync(wordsUrl, 'utf8');
    cachedDictionary = createDictionaryFromText(rawText);
  }
  return cachedDictionary;
}
