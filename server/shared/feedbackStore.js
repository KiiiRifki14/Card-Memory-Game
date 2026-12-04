import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { containsDangerousCodePattern, sanitizeChatText } from './roomChat.js';

const MAX_FEEDBACK_ITEMS = 500;
const MAX_FEEDBACK_MSG_LEN = 600;
const MAX_FEEDBACK_NAME_LEN = 24;
const ALLOWED_CATEGORIES = new Set(['saran', 'bug', 'ui', 'lainnya']);

function sanitizeFeedbackMessage(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FEEDBACK_MSG_LEN);
}

export function createFeedbackStore({
  storePath = process.env.FEEDBACK_STORE_PATH || path.join(process.cwd(), 'data', 'feedback.jsonl'),
  adminKey = process.env.FEEDBACK_ADMIN_KEY || ''
} = {}) {
  const items = [];
  const normalizedKey = typeof adminKey === 'string' ? adminKey.trim() : '';

  try {
    if (fs.existsSync(storePath)) {
      const raw = fs.readFileSync(storePath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') {
            if (items.length >= MAX_FEEDBACK_ITEMS) items.shift();
            items.push(parsed);
          }
        } catch {
          // Ignore malformed line
        }
      }
    }
  } catch {
    // Non-fatal if initial read fails
  }

  function persistAll() {
    try {
      const dir = path.dirname(storePath);
      if (dir) fs.mkdirSync(dir, { recursive: true });
      const body = items.map((e) => JSON.stringify(e)).join('\n') + (items.length ? '\n' : '');
      fs.writeFileSync(storePath, body, 'utf8');
    } catch {
      // Non-fatal on read-only filesystem
    }
  }

  function appendOne(entry) {
    try {
      const dir = path.dirname(storePath);
      if (dir) fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(storePath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // Non-fatal on read-only filesystem
    }
  }

  function submit({ category, name, message, page } = {}) {
    if (typeof message !== 'string') {
      return { ok: false, status: 400, error: 'Isi masukan minimal 5 karakter.' };
    }
    if (containsDangerousCodePattern(message) || (typeof name === 'string' && containsDangerousCodePattern(name))) {
      return { ok: false, status: 400, error: 'Masukan mengandung pola kode atau skrip yang tidak diizinkan.' };
    }
    const cleanMsg = sanitizeFeedbackMessage(message);
    if (cleanMsg.length < 5) {
      return { ok: false, status: 400, error: 'Isi masukan minimal 5 karakter.' };
    }
    const rawCat = typeof category === 'string' ? category.trim().toLowerCase() : 'saran';
    const cleanCat = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : 'saran';
    const cleanName = sanitizeChatText(typeof name === 'string' ? name : '').slice(0, MAX_FEEDBACK_NAME_LEN) || 'Anonim';
    const cleanPage =
      typeof page === 'string'
        ? page.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'landing'
        : 'landing';

    const entry = {
      id: `fb_${crypto.randomBytes(6).toString('hex')}`,
      category: cleanCat,
      name: cleanName,
      message: cleanMsg,
      page: cleanPage,
      createdAt: Date.now()
    };

    if (items.length >= MAX_FEEDBACK_ITEMS) {
      items.shift();
      items.push(entry);
      persistAll();
    } else {
      items.push(entry);
      appendOne(entry);
    }

    return { ok: true, entry };
  }

  function verifyAdminKey(provided) {
    if (!normalizedKey) {
      return { ok: false, status: 503, error: 'FEEDBACK_ADMIN_KEY belum dikonfigurasi di server.' };
    }
    const candidate = typeof provided === 'string' ? provided.trim() : '';
    const a = Buffer.from(normalizedKey, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, status: 401, error: 'Kunci admin tidak valid.' };
    }
    return { ok: true };
  }

  function list() {
    return items.slice().reverse();
  }

  function remove(id) {
    const target = typeof id === 'string' ? id.trim() : '';
    if (!target) return false;
    const idx = items.findIndex((e) => e.id === target);
    if (idx === -1) return false;
    items.splice(idx, 1);
    persistAll();
    return true;
  }

  return { submit, verifyAdminKey, list, remove };
}
