const GAMES = {
  'meja-memori': { name: 'Meja Memori', icon: '<rect x="7" y="8" width="19" height="27" rx="3" transform="rotate(-10 17 21)"/><rect x="23" y="7" width="19" height="27" rx="3" transform="rotate(10 32 20)"/><path d="m29 16 4 6-4 6-4-6Z"/>' },
  'urut-kilat': { name: 'Urut Kilat', icon: '<rect x="5" y="6" width="15" height="15" rx="3"/><rect x="25" y="6" width="15" height="15" rx="3"/><rect x="5" y="26" width="15" height="15" rx="3"/><rect x="25" y="26" width="15" height="15" rx="3"/><path d="m10 14 4 3 17-4"/>' },
  catur: { name: 'Catur Kayu', icon: '<path d="M23 4v10m-5-5h10M17 17h12l-3 7 4 10H16l4-10Zm-2 21h17v5H15Z"/>' },
  'ludo-kayu': { name: 'Ludo Kayu', icon: '<rect x="5" y="5" width="36" height="36" rx="7"/><circle cx="14" cy="14" r="2"/><circle cx="32" cy="14" r="2"/><circle cx="23" cy="23" r="2"/><circle cx="14" cy="32" r="2"/><circle cx="32" cy="32" r="2"/>' },
  'ular-tangga': { name: 'Ular Tangga Klasik', icon: '<path d="m8 39 21-32m-13 36L37 11M14 29l9 6m-3-16 9 6M26 9l9 6M36 39c-11 0 0-12-7-12"/>' },
  'sambung-kata': { name: 'Sambung Kata', icon: '<rect x="4" y="9" width="23" height="27" rx="4"/><rect x="25" y="16" width="17" height="20" rx="4"/><path d="m9 29 6-13 6 13m-9-5h6m12 0h6m-6 5h6"/>' },
  'meja-properti': { name: 'Meja Properti', icon: '<path d="m4 23 18-16 18 16M9 19v21h26V19M18 40V27h9v13M33 7v9"/>' }
};

export function renderOnlineLobbyBanner(root, room, { gameId = room?.gameId, titleElement = null, summaryElement = null } = {}) {
  const game = GAMES[gameId];
  if (!root || !room || !game) return;
  let banner = root.querySelector(':scope > .online-lobby-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.className = 'game-lobby-header online-lobby-banner';
    banner.innerHTML = `<div class="online-lobby-heading"><svg class="online-lobby-icon" viewBox="0 0 46 46" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${game.icon}</svg><div class="game-lobby-title"><span class="eyebrow"></span></div></div><div class="online-lobby-meta"><span class="uno-lobby-pill is-gold" data-lobby-player-count></span></div>`;
    const title = titleElement || document.createElement('h2');
    title.id ||= `${gameId}-online-lobby-heading`;
    title.textContent = 'Ruang Tunggu Pertandingan';
    banner.querySelector('.game-lobby-title').appendChild(title);
    banner.querySelector('.eyebrow').textContent = `Room Online ${game.name}`;
    root.setAttribute('aria-labelledby', title.id);
    const summary = summaryElement || document.createElement('span');
    summary.classList.add('uno-lobby-pill');
    summary.setAttribute('data-lobby-access', '');
    banner.querySelector('.online-lobby-meta').appendChild(summary);
    // Urut Kilat already has a heading and live rules node; move those nodes intact.
    const oldHeader = root.querySelector(':scope > .game-lobby-header');
    if (oldHeader) oldHeader.replaceWith(banner);
    else root.prepend(banner);
  }
  const count = Array.isArray(room.players) ? room.players.filter(Boolean).length : 0;
  const maxPlayers = Number(room.maxPlayers) || (gameId === 'catur' ? 2 : 4);
  banner.querySelector('[data-lobby-player-count]').textContent = `${count} / ${maxPlayers} Pemain`;
  if (!summaryElement) {
    banner.querySelector('[data-lobby-access]').textContent = room.visibility === 'private' ? 'Privat · Persetujuan Host' : 'Room Publik';
  }
}
