import { createPlayerChatTag, ensureRoomChatState } from './roomChat.js';

const EMOTES = new Set(['mock', 'laugh', 'smug', 'sweat', 'angry', 'clap', 'cry', 'gloom', 'star']);

export function dispatchRoomEmote(room, player, seat, emoteId, createError, { includePlayerId = false } = {}) {
  emoteId = typeof emoteId === 'string' ? emoteId.trim().toLowerCase() : '';
  if (!EMOTES.has(emoteId)) throw createError('Emote tidak dikenal.', 400, 'INVALID_EMOTE');
  const at = Date.now();
  const lastAt = player.lastEmoteAt;
  if (lastAt !== undefined && at - lastAt < 1200) return { ok: true, throttled: true };
  player.lastEmoteAt = at;
  ensureRoomChatState(room);
  room.emoteSeq = (room.emoteSeq || 0) + 1;
  const emote = {
    id: `${at}_${room.emoteSeq}`,
    ...(includePlayerId ? { playerId: player.id } : {}),
    playerName: player.name,
    senderTag: createPlayerChatTag(room.chatSalt, player.id),
    senderSeat: seat,
    emoteId,
    at
  };
  const listeners = room.listeners instanceof Map ? room.listeners.keys() : [...room.listeners].map((entry) => entry.fn);
  for (const listener of listeners) {
    try { listener('emote', emote); } catch { /* Stream closed before delivery. */ }
  }
  room.updatedAt = at;
  return { ok: true, emote };
}
