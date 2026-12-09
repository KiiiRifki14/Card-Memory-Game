import { createPlayerChatTag, ensureRoomChatState } from './roomChat.js';

export const ALLOWED_VOICE_KINDS = new Set(['discover', 'join', 'hello', 'leave', 'offer', 'answer', 'ice']);
const MAX_VOICE_DATA_CHARS = 12_000;

export function dispatchRoomVoiceSignal({
  room,
  playerId,
  senderName,
  senderSeat = -1,
  kind,
  toPeer = null,
  data = null,
  createError = (msg, status) => Object.assign(new Error(msg), { statusCode: status })
} = {}) {
  ensureRoomChatState(room);

  const cleanKind = typeof kind === 'string' ? kind.trim().toLowerCase() : '';
  if (!ALLOWED_VOICE_KINDS.has(cleanKind)) {
    throw createError('Jenis sinyal voice tidak valid.', 400);
  }

  const cleanToPeer =
    typeof toPeer === 'string' ? toPeer.trim().slice(0, 32) : '';

  if ((cleanKind === 'offer' || cleanKind === 'answer' || cleanKind === 'ice' || cleanKind === 'hello') && !cleanToPeer) {
    throw createError('Target peer sinyal voice wajib diisi.', 400);
  }

  let safeData = null;
  if (data !== null && data !== undefined) {
    let serialized = '';
    try {
      serialized = JSON.stringify(data);
    } catch {
      throw createError('Payload sinyal voice tidak valid.', 400);
    }
    if (serialized.length > MAX_VOICE_DATA_CHARS) {
      throw createError('Payload sinyal voice terlalu besar.', 413);
    }
    safeData = data;
  }

  const fromPeer = createPlayerChatTag(room.chatSalt, playerId);
  const payload = {
    kind: cleanKind,
    fromPeer,
    fromName: typeof senderName === 'string' && senderName.trim() ? senderName.trim().slice(0, 24) : 'Pemain',
    fromSeat: Number.isInteger(senderSeat) ? senderSeat : -1,
    toPeer: cleanToPeer || null,
    data: safeData,
    at: Date.now()
  };

  if (room.listeners) {
    if (room.listeners instanceof Map) {
      for (const [listener, meta] of room.listeners.entries()) {
        const viewerId = meta?.playerId;
        if (!viewerId || viewerId === playerId) continue;
        if (cleanToPeer && createPlayerChatTag(room.chatSalt, viewerId) !== cleanToPeer) continue;
        try {
          listener('voice', payload);
        } catch {
          // Ignore broken SSE stream
        }
      }
    } else if (typeof room.listeners[Symbol.iterator] === 'function') {
      for (const entry of room.listeners) {
        const viewerId = entry?.viewerId;
        const fn = entry?.fn;
        if (typeof fn !== 'function' || !viewerId || viewerId === playerId) continue;
        if (cleanToPeer && createPlayerChatTag(room.chatSalt, viewerId) !== cleanToPeer) continue;
        try {
          fn('voice', payload);
        } catch {
          // Ignore broken SSE stream
        }
      }
    }
  }

  room.updatedAt = payload.at;
  return { ok: true, fromPeer };
}
