export const WORD_CSV_COLUMNS = ['word', 'categories', 'language', 'region', 'meaning', 'status', 'categoryLabels', 'source', 'isSlang', 'isProperNoun', 'isOffensive'];

export function writeCsv(columns, rows, { separator = ',', excel = false } = {}) {
  if (separator !== ',' && separator !== ';') throw new Error('Pemisah CSV tidak valid.');
  const cell = (value) => {
    let text = String(value ?? '');
    if (/^[\s]*[=+@\-]/.test(text)) text = `'${text}`;
    return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return '\uFEFF' + (excel ? `sep=${separator}\r\n` : '')
    + [columns, ...rows].map((row) => row.map(cell).join(separator)).join('\r\n') + '\r\n';
}

export function readCsv(text) {
  let input = String(text).replace(/^\uFEFF/, '');
  const excelSeparator = input.match(/^sep=([,;])\r?\n/i);
  if (excelSeparator) input = input.slice(excelSeparator[0].length);
  const firstLine = input.split(/\r?\n/, 1)[0];
  const separator = excelSeparator?.[1] || (firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',');
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  const finishField = () => { row.push(field); field = ''; closed = false; };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') { quoted = false; closed = true; }
      else field += ch;
    } else if (ch === '"') {
      if (field || closed) throw new Error('Tanda kutip CSV tidak valid.');
      quoted = true;
    } else if (ch === separator) finishField();
    else if (ch === '\n' || ch === '\r') {
      finishField();
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
    } else {
      if (closed && !/\s/.test(ch)) throw new Error('Ada teks setelah penutup kutip CSV.');
      if (!closed) field += ch;
    }
  }
  if (quoted) throw new Error('Tanda kutip CSV belum ditutup.');
  finishField();
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

export function parseWordCsv(text) {
  const rows = readCsv(text);
  if (rows.length < 2) throw new Error('CSV harus berisi header dan minimal satu kata.');
  const headers = rows.shift().map((x) => x.trim());
  if (!headers.includes('word') || !headers.includes('categories')) throw new Error('Kolom word dan categories wajib ada. Unduh template CSV untuk contoh.');
  if (new Set(headers).size !== headers.length) throw new Error('Header CSV tidak boleh duplikat.');
  if (rows.length > 50000) throw new Error('Maksimal 50.000 kata per berkas CSV.');
  const entries = [], errors = [], categories = new Map(), seen = new Set();
  rows.forEach((row, index) => {
    const number = index + 2;
    if (row.length !== headers.length) { errors.push(`Baris ${number}: jumlah kolom berbeda dari header.`); return; }
    const data = Object.fromEntries(headers.map((h, i) => [h, row[i].trim()]));
    const word = data.word.toLowerCase();
    const cats = data.categories.split(/[|;,]/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    const status = (data.status || 'VERIFIED').toUpperCase();
    const flags = ['isSlang', 'isProperNoun', 'isOffensive'];
    if (!/^[a-z]+(?:[ -][a-z]+)*$/.test(word) || word.replace(/[ -]/g, '').length < 3 || word.replace(/[ -]/g, '').length > 24) errors.push(`Baris ${number}: kata harus 3–24 huruf alfabet.`);
    else if (!cats.length || cats.length > 16 || cats.some((id) => !/^[A-Z][A-Z0-9_]{0,47}$/.test(id))) errors.push(`Baris ${number}: gunakan 1–16 ID kategori seperti FOOD atau KATEGORI_BARU.`);
    else if ((data.meaning || '').length > 1000 || (data.language || '').length > 12 || (data.region || '').length > 80 || (data.source || '').length > 160) errors.push(`Baris ${number}: arti, bahasa, wilayah, atau sumber terlalu panjang.`);
    else if (!['VERIFIED', 'PENDING', 'BLOCKED', 'REJECTED'].includes(status)) errors.push(`Baris ${number}: status tidak dikenal.`);
    else if (flags.some((key) => data[key] && !/^(true|false|1|0)$/i.test(data[key]))) errors.push(`Baris ${number}: kolom isSlang, isProperNoun, dan isOffensive harus true atau false.`);
    else if (seen.has(word)) errors.push(`Baris ${number}: kata "${word}" duplikat di berkas ini.`);
    else {
      seen.add(word);
      const labels = (data.categoryLabels || '').split('|');
      cats.forEach((id, i) => categories.set(id, { id, label: labels[i]?.trim().slice(0, 80) || id }));
      entries.push({ word, categories: [...new Set(cats)], language: data.language || 'id', region: data.region || null, meaning: data.meaning || null, status, source: data.source || 'admin-csv', ...Object.fromEntries(flags.map((key) => [key, /^(true|1)$/i.test(data[key] || '')])) });
    }
  });
  return { entries, categories: [...categories.values()], errors, total: rows.length };
}

export function csvImportBatches(parsed, { maxEntries = 40, maxBytes = 14000 } = {}) {
  const batches = [];
  const payload = (entries) => {
    const ids = new Set(entries.flatMap((e) => e.categories || []));
    return { entries, categories: (parsed.categories || []).filter((c) => ids.has(c.id)), source: 'admin-csv' };
  };
  let entries = [];
  for (const entry of parsed.entries) {
    const candidate = [...entries, entry];
    if (candidate.length > maxEntries || new TextEncoder().encode(JSON.stringify(payload(candidate))).length > maxBytes) {
      if (!entries.length) throw new Error(`Entri "${entry.word}" terlalu besar untuk diimpor.`);
      batches.push(payload(entries));
      entries = [];
    }
    entries.push(entry);
    if (new TextEncoder().encode(JSON.stringify(payload(entries))).length > maxBytes) throw new Error(`Entri "${entry.word}" terlalu besar untuk diimpor.`);
  }
  if (entries.length) batches.push(payload(entries));
  return batches;
}
