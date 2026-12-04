import crypto from 'node:crypto';

export const MAX_CHAT_MESSAGE_LENGTH = 200;
export const MAX_CHAT_HISTORY = 60;
export const CHAT_MIN_INTERVAL_MS = 600;
export const CHAT_BURST_LIMIT = 6;
export const CHAT_BURST_WINDOW_MS = 8000;

const DANGEROUS_CODE_PATTERNS = [
  '<script',
  '</script',
  '<iframe',
  '<svg',
  '<img',
  '<object',
  '<embed',
  '<style',
  '<link',
  '<form',
  'javascript:',
  'vbscript:',
  'data:text/html',
  'onerror=',
  'onload=',
  'onclick=',
  'onmouseover=',
  'onfocus=',
  'eval(',
  'function(',
  'document.cookie',
  'document.write',
  'window.location',
  'innerhtml',
  'outerhtml',
  '<?php',
  'drop table',
  'delete from',
  'union select',
  'insert into',
  ';--',
  'process.env',
  'require('
];

export function containsDangerousCodePattern(raw) {
  if (typeof raw !== 'string') return false;
  const lower = raw.toLowerCase();
  return DANGEROUS_CODE_PATTERNS.some((pat) => lower.includes(pat));
}

export function sanitizeChatText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHAT_MESSAGE_LENGTH);
}

export function createPlayerChatTag(roomSalt, playerId) {
  if (!playerId) return '';
  const salt = typeof roomSalt === 'string' && roomSalt ? roomSalt : 'meja-main-chat';
  return crypto.createHmac('sha256', salt).update(String(playerId)).digest('hex').slice(0, 12);
}

export function ensureRoomChatState(room) {
  if (!room.chatSalt) {
    room.chatSalt = crypto.randomBytes(16).toString('hex');
  }
  if (!Array.isArray(room.chatHistory)) {
    room.chatHistory = [];
  }
  if (!Number.isInteger(room.chatSeq)) {
    room.chatSeq = 0;
  }
  if (!(room.chatJoinedSeq instanceof Map)) {
    room.chatJoinedSeq = new Map();
  }
  if (!(room.chatCooldowns instanceof Map)) {
    room.chatCooldowns = new Map();
  }
}

export function markPlayerChatJoined(room, playerId) {
  ensureRoomChatState(room);
  if (typeof playerId === 'string' && playerId && !room.chatJoinedSeq.has(playerId)) {
    room.chatJoinedSeq.set(playerId, room.chatSeq);
  }
}

export function clearPlayerChatCursor(room, playerId) {
  ensureRoomChatState(room);
  if (typeof playerId === 'string' && playerId) {
    room.chatJoinedSeq.delete(playerId);
    room.chatCooldowns.delete(playerId);
  }
}

export function appendRoomChatMessage({
  room,
  playerId,
  senderName,
  senderSeat = -1,
  text,
  createError = (msg, status) => Object.assign(new Error(msg), { statusCode: status })
} = {}) {
  ensureRoomChatState(room);

  if (typeof text === 'string' && containsDangerousCodePattern(text)) {
    throw createError('Pesan mengandung pola kode atau skrip yang tidak diizinkan.', 400);
  }

  const cleanText = sanitizeChatText(text);
  if (!cleanText) {
    throw createError('Pesan chat tidak boleh kosong.', 400);
  }

  const now = Date.now();
  const timestamps = room.chatCooldowns.get(playerId) || [];
  const lastAt = timestamps.length > 0 ? timestamps[timestamps.length - 1] : 0;
  const recent = timestamps.filter((t) => now - t < CHAT_BURST_WINDOW_MS);

  if (now - lastAt < CHAT_MIN_INTERVAL_MS || recent.length >= CHAT_BURST_LIMIT) {
    room.chatCooldowns.set(playerId, recent);
    throw createError('Terlalu cepat mengirim pesan. Tunggu sebentar ya.', 429);
  }

  recent.push(now);
  room.chatCooldowns.set(playerId, recent);

  room.chatSeq += 1;
  const message = {
    id: `chat_${now}_${room.chatSeq}`,
    senderTag: createPlayerChatTag(room.chatSalt, playerId),
    senderSeat: Number.isInteger(senderSeat) ? senderSeat : -1,
    senderName: typeof senderName === 'string' && senderName.trim() ? senderName.trim() : 'Pemain',
    text: cleanText,
    at: now
  };

  room.chatHistory.push({ seq: room.chatSeq, message });
  if (room.chatHistory.length > MAX_CHAT_HISTORY) {
    room.chatHistory.splice(0, room.chatHistory.length - MAX_CHAT_HISTORY);
  }

  if (room.listeners && typeof room.listeners.entries === 'function') {
    for (const [listener] of room.listeners.entries()) {
      try {
        listener('chat', message);
      } catch {
        // Ignore broken listener; cleanup happens on stream close
      }
    }
  }

  room.updatedAt = now;
  return { ok: true, message };
}

export function serializeRoomChat(room, playerId) {
  ensureRoomChatState(room);
  const sinceSeq = playerId && room.chatJoinedSeq.has(playerId) ? room.chatJoinedSeq.get(playerId) : null;
  const chatMessages =
    sinceSeq === null
      ? []
      : room.chatHistory.filter((entry) => entry.seq > sinceSeq).map((entry) => entry.message);
  return {
    chatMessages,
    yourChatTag: playerId ? createPlayerChatTag(room.chatSalt, playerId) : ''
  };
}
