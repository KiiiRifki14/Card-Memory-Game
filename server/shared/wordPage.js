import { setImmediate as yieldTurn } from 'node:timers/promises';

export async function sortWordExport(words) {
  let chunks = [], chunk = [];
  const compare = (a,b) => a.normalizedWord.localeCompare(b.normalizedWord);
  for (const word of words) {
    chunk.push(word);
    if (chunk.length === 250) { chunks.push(chunk.sort(compare)); chunk = []; await yieldTurn(); }
  }
  if (chunk.length) chunks.push(chunk.sort(compare));
  while (chunks.length > 1) {
    const next = [];
    for (let n = 0; n < chunks.length; n += 2) {
      const a = chunks[n], b = chunks[n + 1];
      if (!b) { next.push(a); continue; }
      const merged = []; let i = 0, j = 0;
      while (i < a.length || j < b.length) {
        merged.push(j >= b.length || (i < a.length && compare(a[i], b[j]) <= 0) ? a[i++] : b[j++]);
        if (merged.length % 500 === 0) await yieldTurn();
      }
      next.push(merged);
    }
    chunks = next;
  }
  return chunks[0] || [];
}

// Keep only the best offset + limit entries, yielding during scans and extraction.
export async function searchWordPage(words, { q = '', status = '', category = '', language = '', firstLetter = '', limit = 50, offset = 0 } = {}) {
  const start = Math.max(0, Math.floor(Number(offset) || 0));
  const size = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 50)));
  const capacity = start + size, heap = [];
  const query = String(q).toLowerCase();
  const compare = (a,b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING') || String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.normalizedWord.localeCompare(b.normalizedWord);
  const down = () => {
    let i = 0;
    while (i * 2 + 1 < heap.length) {
      let j = i * 2 + 1;
      if (j + 1 < heap.length && compare(heap[j + 1], heap[j]) > 0) j++;
      if (compare(heap[i], heap[j]) >= 0) break;
      [heap[i],heap[j]] = [heap[j],heap[i]]; i = j;
    }
  };
  let total = 0, scanned = 0;
  for (const e of words) {
    if (++scanned % 250 === 0) await yieldTurn();
    if ((query && !e.normalizedWord.includes(query) && !e.meaning?.toLowerCase().includes(query)) || (status && e.status !== status.toUpperCase()) || (category && !e.categories.includes(category.toUpperCase())) || (language && e.language !== language) || (firstLetter && e.firstLetter !== firstLetter)) continue;
    total++;
    if (heap.length < capacity) {
      heap.push(e); let i = heap.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (compare(heap[parent], heap[i]) >= 0) break;
        [heap[parent],heap[i]] = [heap[i],heap[parent]]; i = parent;
      }
    } else if (compare(e,heap[0]) < 0) { heap[0] = e; down(); }
  }
  const page = [];
  // Heap roots are worst-first. Only the last `size` entries belong to this page.
  while (heap.length > start) {
    page.push(heap[0]); const last = heap.pop();
    if (heap.length) { heap[0] = last; down(); }
    if (page.length % 250 === 0) await yieldTurn();
  }
  return { total, items: page.reverse() };
}
