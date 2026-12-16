import { sound } from '../../js/core/sound.js?v=43';

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Render online lobby seats using the shared `.lobby-seat` design (matching UNO Klasik).
 */
export function renderBoardLobbySeats(container, {
  room,
  viewerPlayerId,
  maxSlots,
  emptyTitle = () => 'Kursi Kosong',
  emptySubtitle = () => 'Menunggu teman bergabung...',
  onKick
}) {
  if (!container || !room) return;
  const players = Array.isArray(room.players) ? room.players : [];
  sound.syncLobbyPresence(
    `board:${room.gameId || 'game'}:${room.code || 'room'}`,
    players,
    room.joinRequests,
    viewerPlayerId
  );
  const totalSlots = Math.max(1, Number(maxSlots) || room.maxPlayers || 2);
  const isHost = Boolean(room.isHost);

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < totalSlots; i += 1) {
    const p = players[i];
    const pClass = `is-p${(i % 6) + 1}`;
    const slot = document.createElement('div');

    if (p) {
      const isSeatHost = p.id === room.hostPlayerId;
      const isSeatReady = isSeatHost || p.isBot || Boolean(p.ready);
      const isConnected = p.connected !== false;
      const rawName = String(p.name || `Pemain ${i + 1}`);
      const selfTag =
        p.id === viewerPlayerId && rawName.trim().toLowerCase() !== 'anda'
          ? ' (Anda)'
          : '';

      const statusText = !isConnected
        ? 'Terputus'
        : isSeatHost
          ? 'Host · Siap'
          : p.isBot
            ? 'Bot AI'
            : isSeatReady
              ? 'Siap'
              : 'Belum Siap';
      const statusChipClass = !isConnected
        ? 'is-waiting'
        : isSeatHost
          ? 'is-host'
          : isSeatReady
            ? 'is-ready'
            : 'is-waiting';
      const dotClass = !isConnected ? '' : isSeatReady ? 'is-online' : 'is-ready';

      const winBadge =
        Number(p.wins || 0) > 0
          ? `<span class="uno-wins-chip" title="Total menang di room ini">&#9733; ${Number(p.wins)}x</span>`
          : '';

      slot.className = `lobby-seat is-filled ${pClass}`;
      slot.innerHTML = `
        <span class="seat-badge">P${i + 1}</span>
        <div class="seat-meta">
          <strong>${escapeHtml(rawName)}${selfTag}</strong>
          <span><i class="seat-dot ${dotClass}" aria-hidden="true"></i><span class="seat-ready-chip ${statusChipClass}">${statusText}</span>${winBadge}</span>
        </div>
      `;

      if (isHost && !isSeatHost && typeof onKick === 'function') {
        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'seat-kick-btn';
        kickBtn.title = `Keluarkan ${rawName} dari room`;
        kickBtn.textContent = 'Kick';
        kickBtn.addEventListener('click', () => onKick(p.id));
        slot.appendChild(kickBtn);
      }
    } else {
      slot.className = `lobby-seat is-empty ${pClass}`;
      slot.innerHTML = `
        <span class="seat-badge">P${i + 1}</span>
        <div class="seat-meta">
          <strong>${escapeHtml(emptyTitle(i, room))}</strong>
          <span>${escapeHtml(emptySubtitle(i, room))}</span>
        </div>
      `;
    }

    fragment.appendChild(slot);
  }

  container.replaceChildren(fragment);
}

/**
 * Render private-room join requests using the shared `.lobby-request-item` rows.
 */
export function renderBoardJoinRequests({
  wrapEl,
  listEl,
  countEl,
  isHost,
  requests,
  onRespond
}) {
  const reqs = Array.isArray(requests) ? requests : [];
  if (countEl) countEl.textContent = String(reqs.length);
  if (!wrapEl || !listEl) return;

  wrapEl.hidden = !isHost || reqs.length === 0;
  if (!isHost || reqs.length === 0) {
    listEl.replaceChildren();
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const req of reqs) {
    const row = document.createElement('div');
    row.className = 'lobby-request-item';

    const info = document.createElement('div');
    info.className = 'lobby-request-info';
    const nameEl = document.createElement('strong');
    nameEl.textContent = req.name || 'Pemain';
    const subEl = document.createElement('span');
    subEl.textContent = 'Ingin bergabung ke room';
    info.append(nameEl, subEl);

    const actions = document.createElement('div');
    actions.className = 'lobby-request-actions';

    const acc = document.createElement('button');
    acc.type = 'button';
    acc.className = 'btn btn-forest btn-compact';
    acc.textContent = 'Terima';
    acc.addEventListener('click', () => onRespond?.(req.id, true));

    const rej = document.createElement('button');
    rej.type = 'button';
    rej.className = 'btn btn-danger btn-compact';
    rej.textContent = 'Tolak';
    rej.addEventListener('click', () => onRespond?.(req.id, false));

    actions.append(acc, rej);
    row.append(info, actions);
    fragment.appendChild(row);
  }

  listEl.replaceChildren(fragment);
}
